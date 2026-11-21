<?php

namespace App\Modules\Reviews\Ai;

use App\Core\Services\SettingsService;
use App\Core\Support\Crypto;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\PendingRequest;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use RuntimeException;
use stdClass;
use Throwable;

/**
 * Integrações › OpenAI: as duas conexões com a OpenAI, cada uma numa aba da mesma página.
 *
 * - Chave de API (cobrança por uso), pela Responses API com o cliente HTTP do Laravel. Serve ao assistente do
 *   Atendimento (chat e WhatsApp) e às revisões por IA ("ChatGPT"). OPENAI_API_KEY no servidor tem prioridade.
 * - Assinatura do ChatGPT pelo Codex CLI ({@see CodexCli}), conectada pelo código de dispositivo: o auth.json do Codex
 *   fica cifrado em GlobalSetting e é gravado na pasta do Codex no executor só na hora de rodar. Como a do Claude Code,
 *   a assinatura é de uso do próprio operador: serve às revisões e nunca ao assistente, que atende outras pessoas.
 *
 * Nasce desligada (GlobalSetting "ai.openai", enabled = false). Ligar e desligar não apaga a configuração.
 */
class OpenAiService
{
    public const SETTING = 'ai.openai';

    /** Último teste da chave de API (Models API, sem consumir tokens). */
    public const LAST_TEST = 'ai.openai.lastTest';

    /** Último teste do Codex CLI com a assinatura (uma resposta curta pelo executor). */
    public const CODEX_LAST_TEST = 'ai.openai.codex.lastTest';

    /** Login por código de dispositivo em andamento: tarefa, endereço, código e validade. */
    public const CODEX_LOGIN = 'ai.openai.codex.login';

    public const DEFAULT_BASE_URL = 'https://api.openai.com/v1';

    public const MODELS_CHECKED_AT = '2026-11-21';

    public const MODELS_SOURCE = 'https://developers.openai.com/api/docs/models';

    public const DEFAULT_MODEL = 'gpt-6.2-sol';

    public const DEFAULT_EFFORT = 'high';

    /**
     * Modelos oferecidos (conferidos em MODELS_CHECKED_AT na página de modelos da API e na de modelos do Codex), com os
     * níveis de raciocínio aceitos e onde cada um está disponível: na API (chave) e no Codex com a assinatura do ChatGPT.
     * O nível "none" (sem raciocínio) do Terra e do Luna fica de fora: as revisões e o assistente usam raciocínio.
     */
    public const MODELS = [
        'gpt-6.2-sol' => ['label' => 'GPT-6.2 Sol (recomendado)', 'efforts' => ['low', 'medium', 'high', 'xhigh', 'max'], 'api' => true, 'codex' => true],
        'gpt-6.2-astra' => ['label' => 'GPT-6.2 Astra (mais capaz, mais caro)', 'efforts' => ['low', 'medium', 'high', 'xhigh', 'max'], 'api' => true, 'codex' => true],
        'gpt-6.1-terra' => ['label' => 'GPT-6.1 Terra (mais rápido)', 'efforts' => ['low', 'medium', 'high', 'xhigh', 'max'], 'api' => true, 'codex' => true],
        'gpt-6-luna' => ['label' => 'GPT-6 Luna (mais econômico)', 'efforts' => ['low', 'medium', 'high', 'xhigh', 'max'], 'api' => true, 'codex' => true],
    ];

    /** Planos do ChatGPT pelo nome que vem no token (chatgpt_plan_type). */
    public const PLANS = ['free' => 'Free', 'go' => 'Go', 'plus' => 'Plus', 'pro' => 'Pro', 'team' => 'Team', 'business' => 'Business', 'enterprise' => 'Enterprise', 'edu' => 'Edu'];

    public function __construct(protected SettingsService $settings) {}

    /** @return array<string, mixed> */
    public function stored(): array
    {
        return (array) ($this->settings->get(self::SETTING, []) ?? []);
    }

    /** Ligada no painel (nasce desligada; desligar mantém a configuração). */
    public function enabled(): bool
    {
        return (bool) ($this->stored()['enabled'] ?? false);
    }

    /** @param  'api'|'codex'|null  $where */
    public static function isModel(string $model, ?string $where = null): bool
    {
        return isset(self::MODELS[$model]) && ($where === null || self::MODELS[$model][$where]);
    }

    /**
     * @param  'api'|'codex'  $where
     * @return array<string, array{label: string, efforts: list<string>}>
     */
    public static function models(string $where): array
    {
        $out = [];
        foreach (self::MODELS as $id => $m) {
            if ($m[$where]) {
                $out[$id] = ['label' => $m['label'], 'efforts' => $m['efforts']];
            }
        }

        return $out;
    }

    public static function accepts(string $model, string $effort, ?string $where = null): bool
    {
        return self::isModel($model, $where) && in_array($effort, self::MODELS[$model]['efforts'], true);
    }

    public static function modelLabel(string $model): string
    {
        return trim((string) preg_replace('/\s*\(.*\)$/', '', self::MODELS[$model]['label'] ?? $model));
    }

    // ------------------------------------------------------------------ chave de API

    public static function envApiKey(): ?string
    {
        return AnthropicService::compact((string) config('reviews.openai.api_key')) ?: null;
    }

    /** @return 'env'|'db'|null */
    public function apiKeySource(): ?string
    {
        return self::envApiKey() ? 'env' : (! empty($this->stored()['apiKeyEnc']) ? 'db' : null);
    }

    public function apiKey(): ?string
    {
        if ($key = self::envApiKey()) {
            return $key;
        }
        $enc = $this->stored()['apiKeyEnc'] ?? null;
        if (! is_string($enc) || $enc === '') {
            return null;
        }
        try {
            return AnthropicService::compact(Crypto::decrypt($enc));
        } catch (Throwable) {
            throw new RuntimeException('Não foi possível decifrar a chave da API da OpenAI salva no painel. Informe-a de novo em Integrações › OpenAI.');
        }
    }

    /** Ligada e com chave de API. */
    public function apiUsable(): bool
    {
        try {
            return $this->enabled() && (bool) $this->apiKey();
        } catch (RuntimeException) {
            return false;
        }
    }

    public function baseUrl(): string
    {
        return rtrim(trim((string) config('reviews.openai.base_url')) ?: self::DEFAULT_BASE_URL, '/');
    }

    protected function http(int $timeout): PendingRequest
    {
        $key = $this->apiKey();
        if (! $key) {
            throw new RuntimeException('Integração com a OpenAI sem chave de API. Informe-a em Integrações › OpenAI.');
        }

        return Http::baseUrl($this->baseUrl())->withToken($key)->acceptJson()->asJson()->timeout($timeout)->connectTimeout(20);
    }

    /**
     * Uma resposta da Responses API. Com $onProgress, vai por streaming (respostas longas levam minutos): a função roda a
     * cada trecho recebido (o sinal de vida da revisão) e o resultado é a resposta final do evento response.completed.
     *
     * @param  array<string, mixed>  $params
     * @param  (callable(): void)|null  $onProgress
     * @return array<string, mixed>
     */
    public function responses(array $params, int $timeout = 120, ?callable $onProgress = null): array
    {
        if (! $this->enabled()) {
            throw new RuntimeException('A integração com a OpenAI está desligada em Integrações › OpenAI.');
        }
        if ($onProgress === null) {
            $res = $this->http($timeout)->post('/responses', $params);
            if ($res->failed()) {
                throw OpenAiException::fromResponse($res);
            }
            $data = $res->json();

            return is_array($data) ? self::checked($data) : throw new OpenAiException('Resposta da OpenAI em formato inesperado.');
        }

        $res = $this->http($timeout)->withOptions(['stream' => true])->post('/responses', ['stream' => true] + $params);
        if ($res->failed()) {
            throw OpenAiException::fromResponse($res);
        }
        $body = $res->toPsrResponse()->getBody();
        if ($body->isSeekable()) {
            $body->rewind();
        }
        $buffer = '';
        $final = null;
        $parse = function (bool $end) use (&$buffer, &$final): void {
            $buffer = str_replace("\r\n", "\n", $buffer);
            while (($pos = strpos($buffer, "\n\n")) !== false || ($end && trim($buffer) !== '')) {
                $chunk = $pos !== false ? substr($buffer, 0, $pos) : $buffer;
                $buffer = $pos !== false ? substr($buffer, $pos + 2) : '';
                $data = '';
                foreach (explode("\n", $chunk) as $line) {
                    if (str_starts_with($line, 'data:')) {
                        $data .= ltrim(substr($line, 5));
                    }
                }
                $event = $data !== '' && $data !== '[DONE]' ? json_decode($data, true) : null;
                if (! is_array($event)) {
                    continue;
                }
                $type = (string) ($event['type'] ?? '');
                if ($type === 'error') {
                    throw OpenAiException::fromError((array) ($event['error'] ?? $event));
                }
                if (in_array($type, ['response.completed', 'response.incomplete', 'response.failed'], true) && is_array($event['response'] ?? null)) {
                    $final = $event['response'];
                }
            }
        };
        while (! $body->eof()) {
            $buffer .= $body->read(8192);
            $parse(false);
            $onProgress();
        }
        $parse(true);
        if (! is_array($final)) {
            throw new OpenAiException('A resposta da OpenAI terminou antes de concluir (conexão interrompida).');
        }

        return self::checked($final);
    }

    /**
     * @param  array<string, mixed>  $response
     * @return array<string, mixed>
     */
    protected static function checked(array $response): array
    {
        if (($response['status'] ?? null) === 'failed') {
            throw OpenAiException::fromError(is_array($response['error'] ?? null) ? $response['error'] : ['message' => 'A resposta falhou na OpenAI.']);
        }

        return $response;
    }

    /**
     * Resposta da Responses API no formato dos laços (assistente e revisões): os itens de saída (reenviados sem
     * alteração na próxima chamada, com o raciocínio cifrado), as chamadas de função, o texto, o motivo da parada e o
     * uso (a entrada sem o que veio do cache; o cache da OpenAI não cobra escrita).
     *
     * @param  array<string, mixed>  $response
     * @return array{content: list<array<string, mixed>>, stop: string, tools: list<array{id: string, name: string, input: mixed}>, text: string, usage: array{input: int, output: int, cacheRead: int, cacheWrite: int}}
     */
    public static function parse(array $response): array
    {
        $items = array_values(array_filter((array) ($response['output'] ?? []), 'is_array'));
        $tools = [];
        $text = '';
        $refused = false;
        foreach ($items as $item) {
            $type = $item['type'] ?? null;
            if ($type === 'function_call') {
                $args = json_decode((string) ($item['arguments'] ?? ''), true);
                $tools[] = ['id' => (string) ($item['call_id'] ?? $item['id'] ?? ''), 'name' => (string) ($item['name'] ?? ''), 'input' => is_array($args) ? self::withoutNulls($args) : null];
            } elseif ($type === 'message') {
                foreach ((array) ($item['content'] ?? []) as $part) {
                    if (($part['type'] ?? null) === 'output_text') {
                        $text .= (string) ($part['text'] ?? '');
                    } elseif (($part['type'] ?? null) === 'refusal') {
                        $refused = true;
                    }
                }
            }
        }
        $incomplete = ($response['status'] ?? null) === 'incomplete' ? (string) ($response['incomplete_details']['reason'] ?? '') : '';
        $stop = match (true) {
            $incomplete === 'max_output_tokens' => 'max_tokens',
            $refused || $incomplete === 'content_filter' => 'refusal',
            $tools !== [] => 'tool_use',
            default => 'end_turn',
        };
        $u = (array) ($response['usage'] ?? []);
        $cached = (int) ($u['input_tokens_details']['cached_tokens'] ?? 0);

        return [
            'content' => $items,
            'stop' => $stop,
            'tools' => $tools,
            'text' => trim($text),
            'usage' => ['input' => max(0, (int) ($u['input_tokens'] ?? 0) - $cached), 'output' => (int) ($u['output_tokens'] ?? 0), 'cacheRead' => $cached, 'cacheWrite' => 0],
        ];
    }

    /**
     * Argumentos sem os campos nulos: no modo estrito todo campo é obrigatório e o opcional vem como null; as
     * ferramentas tratam o ausente.
     */
    public static function withoutNulls(mixed $value): mixed
    {
        if (! is_array($value)) {
            return $value;
        }
        if (array_is_list($value)) {
            return array_map(self::withoutNulls(...), $value);
        }
        $out = [];
        foreach ($value as $k => $v) {
            if ($v !== null) {
                $out[$k] = self::withoutNulls($v);
            }
        }

        return $out;
    }

    /**
     * Esquema de uma ferramenta no modo estrito das funções da OpenAI: todos os campos obrigatórios, os opcionais
     * aceitando null, e nenhum campo extra (em todos os níveis).
     *
     * @param  array<string, mixed>  $schema
     * @return array<string, mixed>
     */
    public static function strictSchema(array $schema): array
    {
        if (($schema['type'] ?? null) === 'object' || array_key_exists('properties', $schema)) {
            $required = array_values((array) ($schema['required'] ?? []));
            $props = [];
            foreach ((array) ($schema['properties'] ?? []) as $name => $prop) {
                $p = self::strictSchema((array) $prop);
                $props[(string) $name] = in_array($name, $required, true) ? $p : self::nullable($p);
            }
            $schema['properties'] = $props ?: new stdClass;
            $schema['required'] = array_keys($props);
            $schema['additionalProperties'] = false;

            return $schema;
        }
        if (($schema['type'] ?? null) === 'array' && is_array($schema['items'] ?? null)) {
            $schema['items'] = self::strictSchema($schema['items']);
        }

        return $schema;
    }

    /**
     * @param  array<string, mixed>  $p
     * @return array<string, mixed>
     */
    private static function nullable(array $p): array
    {
        $type = $p['type'] ?? null;
        if (is_string($type)) {
            $p['type'] = [$type, 'null'];
        } elseif (is_array($type) && ! in_array('null', $type, true)) {
            $p['type'] = [...$type, 'null'];
        }
        if (isset($p['enum']) && is_array($p['enum']) && ! in_array(null, $p['enum'], true)) {
            $p['enum'][] = null;
        }

        return $p;
    }

    /**
     * Teste da chave: o modelo existe para ela (Models API, sem consumir tokens).
     *
     * @return array{ok: bool, detail?: string, error?: string}
     */
    public function testApi(?string $model = null): array
    {
        $model ??= self::DEFAULT_MODEL;
        try {
            $res = $this->http(30)->get('/models/'.rawurlencode($model));
            if ($res->failed()) {
                throw OpenAiException::fromResponse($res);
            }
        } catch (Throwable $e) {
            return ['ok' => false, 'error' => $this->explainApiError($e)];
        }

        return ['ok' => true, 'detail' => self::modelLabel($model).' disponível pela API da OpenAI.'];
    }

    /** Mensagem legível de uma falha da API, sem a chave. */
    public function explainApiError(Throwable $e): string
    {
        if ($e instanceof ConnectionException) {
            return 'Não foi possível falar com a OpenAI (rede indisponível ou tempo esgotado). Tente de novo em instantes.';
        }
        $status = $e instanceof OpenAiException ? $e->status : null;
        $code = $e instanceof OpenAiException ? (string) $e->errorCode : '';
        $message = $e->getMessage();
        if ($code === 'insufficient_quota' || preg_match('/insufficient[_ ]quota|exceeded your current quota|billing/i', $message)) {
            return 'A conta da OpenAI está sem créditos (cota da API esgotada).';
        }
        if ($status === 401 || preg_match('/invalid api key|incorrect api key/i', $message)) {
            return 'A chave da API foi recusada pela OpenAI (inválida ou revogada).';
        }
        if ($status === 403) {
            return 'A chave da API não tem acesso a este modelo (confira o projeto e a verificação da organização na OpenAI).';
        }
        if ($status === 404 || $code === 'model_not_found') {
            return 'O modelo escolhido não está disponível para esta chave da OpenAI.';
        }
        if ($status === 429) {
            return 'Limite de uso da API da OpenAI atingido. Tente de novo em instantes.';
        }
        if ($status !== null && $status >= 500) {
            return "A OpenAI está instável agora (erro {$status}). Tente de novo em instantes.";
        }
        if ($status === 400 && preg_match('/reasoning|effort/i', $message)) {
            return 'O modelo escolhido não aceita esta força de raciocínio. Escolha outro nível.';
        }

        return 'Falha ao falar com a OpenAI: '.mb_strimwidth(trim($this->redact($message)), 0, 300, '…');
    }

    /** Falha passageira (rede, sobrecarga, limite de requisições): vale tentar de novo. */
    public static function transient(Throwable $e): bool
    {
        if ($e instanceof ConnectionException) {
            return true;
        }
        if ($e instanceof OpenAiException) {
            if ($e->errorCode === 'insufficient_quota') {
                return false;
            }

            return $e->status === null || in_array($e->status, [408, 409, 429], true) || $e->status >= 500;
        }

        return false;
    }

    private function redact(string $text): string
    {
        try {
            $key = $this->apiKey();
        } catch (RuntimeException) {
            $key = null;
        }

        return $key ? str_replace($key, '••••', $text) : $text;
    }

    // ------------------------------------------------------------------ assinatura do ChatGPT (Codex CLI)

    /** O auth.json do Codex (decifrado) ou null sem conexão. */
    public function codexAuth(): ?string
    {
        $enc = $this->stored()['codexAuthEnc'] ?? null;
        if (! is_string($enc) || $enc === '') {
            return null;
        }
        try {
            return Crypto::decrypt($enc);
        } catch (Throwable) {
            throw new RuntimeException('Não foi possível decifrar a conexão com o ChatGPT salva no painel. Conecte de novo em Integrações › OpenAI.');
        }
    }

    public function codexConnected(): bool
    {
        return ! empty($this->stored()['codexAuthEnc']);
    }

    /** @return array{email: ?string, plan: ?string, accountId: ?string}|null */
    public function codexAccount(): ?array
    {
        $a = $this->stored()['codexAccount'] ?? null;

        return is_array($a) ? ['email' => $a['email'] ?? null, 'plan' => $a['plan'] ?? null, 'accountId' => $a['accountId'] ?? null] : null;
    }

    /** O auth.json traz os tokens da assinatura (login pelo ChatGPT). */
    public static function validAuth(string $json): bool
    {
        $data = json_decode($json, true);
        $tokens = is_array($data) ? ($data['tokens'] ?? null) : null;

        if (! is_array($tokens)) {
            return false;
        }
        $filled = static fn (string $k) => is_string($tokens[$k] ?? null) && $tokens[$k] !== '';

        return $filled('refresh_token') || $filled('access_token');
    }

    /** Quando os tokens foram renovados pela última vez (last_refresh do auth.json). */
    public static function refreshedAt(string $json): ?Carbon
    {
        $data = json_decode($json, true);
        try {
            return is_array($data) && is_string($data['last_refresh'] ?? null) ? Carbon::parse($data['last_refresh']) : null;
        } catch (Throwable) {
            return null;
        }
    }

    /**
     * Conta do ChatGPT pelo id_token (e-mail e plano), sem validar a assinatura do token: é só para a tela.
     *
     * @return array{email: ?string, plan: ?string, accountId: ?string}
     */
    public static function accountFromAuth(string $json): array
    {
        $data = json_decode($json, true);
        $tokens = is_array($data) ? (array) ($data['tokens'] ?? []) : [];
        $claims = [];
        $parts = explode('.', (string) ($tokens['id_token'] ?? ''));
        if (count($parts) === 3) {
            $decoded = json_decode((string) base64_decode(strtr($parts[1], '-_', '+/'), true), true);
            $claims = is_array($decoded) ? $decoded : [];
        }
        $auth = is_array($claims['https://api.openai.com/auth'] ?? null) ? $claims['https://api.openai.com/auth'] : [];
        $plan = is_string($auth['chatgpt_plan_type'] ?? null) ? strtolower($auth['chatgpt_plan_type']) : null;
        $email = is_string($claims['email'] ?? null) ? mb_substr($claims['email'], 0, 200) : null;
        $account = is_string($tokens['account_id'] ?? null) ? $tokens['account_id'] : (is_string($auth['chatgpt_account_id'] ?? null) ? $auth['chatgpt_account_id'] : null);

        return ['email' => $email, 'plan' => $plan ? (self::PLANS[$plan] ?? ucfirst($plan)) : null, 'accountId' => $account ? mb_substr($account, 0, 100) : null];
    }

    /**
     * Guarda a conexão nova (login pelo código de dispositivo): o auth.json cifrado e a conta para a tela.
     *
     * @return array{email: ?string, plan: ?string, accountId: ?string}
     */
    public function saveCodexAuth(string $json, ?string $by): array
    {
        if (! self::validAuth($json)) {
            throw new RuntimeException('O Codex CLI não devolveu os tokens da assinatura do ChatGPT. Tente conectar de novo.');
        }
        $account = self::accountFromAuth($json);
        $this->settings->set(self::SETTING, array_merge($this->stored(), [
            'codexAuthEnc' => Crypto::encrypt($json),
            'codexAccount' => $account,
            'codexConnectedAt' => now()->utc()->format('Y-m-d\TH:i:s.v\Z'),
            'codexRefreshedAt' => self::refreshedAt($json)?->utc()->format('Y-m-d\TH:i:s.v\Z'),
        ]), $by);
        $this->settings->remove(self::CODEX_LAST_TEST);

        return $account;
    }

    /** O Codex renovou os tokens (o auth.json mudou depois de uma execução): a versão nova substitui a guardada. */
    public function refreshCodexAuth(string $json): void
    {
        $cur = $this->stored();
        if (empty($cur['codexAuthEnc']) || ! self::validAuth($json)) {
            return;
        }
        $this->settings->set(self::SETTING, array_merge($cur, [
            'codexAuthEnc' => Crypto::encrypt($json),
            'codexRefreshedAt' => self::refreshedAt($json)?->utc()->format('Y-m-d\TH:i:s.v\Z'),
        ]));
    }

    public function removeCodexAuth(?string $by): void
    {
        $value = array_diff_key($this->stored(), ['codexAuthEnc' => 1, 'codexAccount' => 1, 'codexConnectedAt' => 1, 'codexRefreshedAt' => 1]);
        $this->settings->set(self::SETTING, $value ?: new stdClass, $by);
        $this->settings->remove(self::CODEX_LAST_TEST);
    }

    /** Codex CLI com a conexão salva; os tokens renovados pelo CLI voltam cifrados para o painel. */
    public function cli(): CodexCli
    {
        $auth = $this->codexAuth();
        if (! $auth) {
            throw new RuntimeException(CodexCli::NOT_CONNECTED);
        }

        return new CodexCli($auth, fn (string $json) => $this->refreshCodexAuth($json));
    }
}
