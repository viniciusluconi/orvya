<?php

namespace App\Modules\Captain\Tools;

use App\Core\Support\Crypto;
use App\Models\CaptainCustomTool;
use App\Modules\Captain\Knowledge\DocumentSource;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Executa uma ferramenta própria do escritório: monta o endereço e o corpo com os valores que o modelo preencheu,
 * chama o endereço e devolve ao modelo o que o template de resposta escolher.
 *
 * O endereço é conferido a cada chamada, não só ao salvar: o template pode mudá-lo, e o segredo só sai depois de o
 * endereço final ser aprovado. Só HTTPS, só IP público — a ferramenta é configurada pelo escritório e executada pelo
 * servidor, então sem essa conferência ela alcançaria a rede interna.
 */
class HttpToolRunner
{
    /** Resposta maior do que isto não cabe no contexto do modelo. */
    public const MAX_RESPONSE = 256 * 1024;

    public const TIMEOUT = 20;

    /** Cabeçalhos que o Orvya põe por último: a ferramenta não os sobrescreve. */
    public const RESERVED_HEADERS = ['host', 'content-length', 'content-type', 'authorization'];

    public const MAX_HEADERS = 16;

    /**
     * @param  array<string, mixed>  $input  o que o modelo preencheu
     * @return array<string, mixed> o que volta ao modelo
     */
    public function run(CaptainCustomTool $tool, array $input): array
    {
        $values = self::coerce($tool, $input);
        $url = Template::render($tool->endpointUrl, $values, Template::URL);
        try {
            DocumentSource::assertPublicHttpUrl($url);
        } catch (Throwable) {
            return ['erro' => 'O endereço desta ferramenta não é um endereço público válido. Avise um administrador do escritório.'];
        }
        if (! str_starts_with(strtolower($url), 'https://')) {
            return ['erro' => 'Esta ferramenta precisa de um endereço https. Avise um administrador do escritório.'];
        }

        try {
            $response = $this->send($tool, $url, $values);
        } catch (Throwable $e) {
            Log::warning('Assistente: ferramenta do escritório falhou', ['ferramenta' => $tool->slug, 'mensagem' => $e->getMessage()]);

            return ['erro' => 'Não foi possível concluir esta ação agora.'];
        }

        return $response;
    }

    /**
     * @param  array<string, mixed>  $values
     * @return array<string, mixed>
     */
    private function send(CaptainCustomTool $tool, string $url, array $values): array
    {
        $method = strtolower($tool->httpMethod);
        $request = Http::timeout(self::TIMEOUT)->withHeaders($this->headers($tool))
            ->withOptions(['allow_redirects' => false]);
        $body = $this->body($tool, $values);
        $r = $method === 'get' ? $request->get($url) : $request->send(strtoupper($method), $url, $body === null ? [] : ['body' => $body]);

        $raw = $r->body();
        if (strlen($raw) > self::MAX_RESPONSE) {
            $raw = substr($raw, 0, self::MAX_RESPONSE);
        }
        if (! $r->successful()) {
            Log::warning('Assistente: o sistema do escritório respondeu com erro à ferramenta', ['ferramenta' => $tool->slug, 'status' => $r->status()]);
            $message = match (true) {
                in_array($r->status(), [401, 403], true) => 'O sistema do escritório recusou o acesso. Confira a autenticação da ferramenta.',
                in_array($r->status(), [404, 410], true) => 'O sistema do escritório não encontrou o que foi pedido. Confira os valores e o endereço da ferramenta.',
                $r->serverError() => 'O sistema do escritório está com problema agora. Tente de novo mais tarde.',
                default => 'O sistema do escritório não aceitou o pedido. Confira os valores e o endereço da ferramenta.',
            };

            return ['erro' => $message, 'resposta' => mb_substr($raw, 0, 500)];
        }

        return ['ok' => true, 'resposta' => $this->format($tool, $raw)];
    }

    /** O corpo da chamada: o template, ou o JSON dos parâmetros quando não há template. @param array<string, mixed> $values */
    private function body(CaptainCustomTool $tool, array $values): ?string
    {
        if ($tool->httpMethod === 'GET') {
            return null;
        }
        $template = (string) ($tool->requestTemplate ?? '');
        if (trim($template) === '') {
            return (string) json_encode($values['parametros'] ?? [], JSON_UNESCAPED_UNICODE);
        }

        return Template::render($template, $values, Template::JSON);
    }

    /** O que volta ao modelo: o template aplicado à resposta, ou a resposta como veio. */
    private function format(CaptainCustomTool $tool, string $raw): mixed
    {
        $template = (string) ($tool->responseTemplate ?? '');
        $decoded = json_decode($raw, true);
        if (trim($template) === '') {
            return is_array($decoded) ? $decoded : mb_substr($raw, 0, 20_000);
        }

        return Template::render($template, ['resposta' => is_array($decoded) ? $decoded : $raw], Template::TEXT);
    }

    /** @return array<string, string> */
    private function headers(CaptainCustomTool $tool): array
    {
        $headers = [];
        foreach (is_array($tool->headers) ? $tool->headers : [] as $name => $value) {
            if (! is_string($name) || ! is_string($value) || self::reserved($name)) {
                continue;
            }
            $headers[$name] = $value;
        }
        $secret = $tool->authSecretEnc !== null ? Crypto::decrypt($tool->authSecretEnc) : '';
        if ($secret !== '') {
            $headers += match ($tool->authType) {
                'bearer' => ['Authorization' => 'Bearer '.$secret],
                'basic' => ['Authorization' => 'Basic '.base64_encode($secret)],
                'header' => [(string) ($tool->authHeader ?? 'X-Api-Key') => $secret],
                default => [],
            };
        }
        $headers['Accept'] = 'application/json';
        if ($tool->httpMethod !== 'GET') {
            $headers['Content-Type'] = 'application/json';
        }

        return $headers;
    }

    public static function reserved(string $name): bool
    {
        return in_array(strtolower(trim($name)), self::RESERVED_HEADERS, true);
    }

    /**
     * Os valores do template: cada parâmetro declarado pelo nome, e todos juntos em `parametros`. Parâmetro que não
     * foi declarado é descartado, para o modelo não conseguir inventar campo no corpo da chamada.
     *
     * @param  array<string, mixed>  $input
     * @return array<string, mixed>
     */
    public static function coerce(CaptainCustomTool $tool, array $input): array
    {
        $declared = [];
        foreach (is_array($tool->params) ? $tool->params : [] as $param) {
            if (! is_array($param) || ! is_string($param['name'] ?? null)) {
                continue;
            }
            $name = $param['name'];
            if (array_key_exists($name, $input)) {
                $declared[$name] = $input[$name];
            }
        }

        return [...$declared, 'parametros' => $declared];
    }

    /**
     * O esquema que o modelo recebe, a partir dos parâmetros declarados.
     *
     * @return array<string, mixed>
     */
    public static function schema(CaptainCustomTool $tool): array
    {
        $properties = [];
        $required = [];
        foreach (is_array($tool->params) ? $tool->params : [] as $param) {
            if (! is_array($param) || ! is_string($param['name'] ?? null)) {
                continue;
            }
            $type = is_string($param['type'] ?? null) ? $param['type'] : 'string';
            $properties[$param['name']] = ['type' => $type, 'description' => (string) ($param['description'] ?? '')];
            if (($param['required'] ?? false) === true) {
                $required[] = $param['name'];
            }
        }

        return ['type' => 'object', 'properties' => (object) $properties, 'required' => $required];
    }
}
