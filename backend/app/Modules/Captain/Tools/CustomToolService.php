<?php

namespace App\Modules\Captain\Tools;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Support\Crypto;
use App\Models\CaptainCustomTool;
use App\Modules\Captain\Knowledge\AssistantService;
use App\Modules\Captain\Knowledge\DocumentSource;
use Illuminate\Support\Str;

/**
 * Ferramentas próprias do escritório: cadastro, teste e o que vai ao modelo.
 *
 * O segredo de autenticação entra cifrado e nunca volta para a tela: a tela mostra só se há segredo guardado.
 */
class CustomToolService
{
    public const MAX_PER_ASSISTANT = 30;

    public const MAX_PARAMS = 20;

    public const AUTH_TYPES = ['none', 'bearer', 'basic', 'header'];

    public const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

    /** Métodos que não alteram nada do outro lado. */
    public const READ_ONLY_METHODS = ['GET'];

    public function __construct(
        private AssistantService $assistants,
        private HttpToolRunner $runner,
        private AuditService $audit,
    ) {}

    public static function readOnly(CaptainCustomTool $tool): bool
    {
        return in_array($tool->httpMethod, self::READ_ONLY_METHODS, true);
    }

    /** @return array<string, mixed> */
    public static function view(CaptainCustomTool $tool): array
    {
        return [
            'id' => $tool->id,
            'assistantId' => $tool->assistantId,
            'slug' => $tool->slug,
            'title' => $tool->title,
            'description' => $tool->description,
            'endpointUrl' => $tool->endpointUrl,
            'httpMethod' => $tool->httpMethod,
            'headers' => is_array($tool->headers) ? $tool->headers : [],
            'authType' => $tool->authType,
            'authHeader' => $tool->authHeader,
            'hasSecret' => $tool->authSecretEnc !== null,
            'params' => is_array($tool->params) ? array_values($tool->params) : [],
            'requestTemplate' => $tool->requestTemplate,
            'responseTemplate' => $tool->responseTemplate,
            'enabled' => $tool->enabled,
            'readOnly' => self::readOnly($tool),
            'createdAt' => $tool->createdAt?->toIso8601String(),
        ];
    }

    /** @return list<array<string, mixed>> */
    public function list(string $assistantId): array
    {
        $this->assistants->find($assistantId);

        return CaptainCustomTool::query()->where('assistantId', $assistantId)->orderBy('title')->get()
            ->map(static fn (CaptainCustomTool $t) => self::view($t))->all();
    }

    public function find(string $id): CaptainCustomTool
    {
        return CaptainCustomTool::query()->where('id', $id)->first()
            ?? throw Errors::notFound('Ferramenta não encontrada.');
    }

    /** @param array<string, mixed> $input */
    public function create(string $assistantId, array $input): array
    {
        $this->assistants->find($assistantId);
        if (CaptainCustomTool::query()->where('assistantId', $assistantId)->count() >= self::MAX_PER_ASSISTANT) {
            throw Errors::rule('CAPTAIN_TOOL_LIMIT', 'Este assistente já tem '.self::MAX_PER_ASSISTANT.' ferramentas.');
        }
        $title = trim((string) $input['title']);
        $params = self::params($input['params'] ?? []);
        $data = [
            'tenantId' => Ctx::tenantId(),
            'assistantId' => $assistantId,
            'slug' => $this->freeSlug($assistantId, $title),
            'title' => $title,
            'description' => trim((string) ($input['description'] ?? '')),
            'endpointUrl' => trim((string) $input['endpointUrl']),
            'httpMethod' => strtoupper((string) ($input['httpMethod'] ?? 'GET')),
            'headers' => self::headers($input['headers'] ?? []),
            'authType' => (string) ($input['authType'] ?? 'none'),
            'authHeader' => self::authHeader($input),
            'params' => $params,
            'requestTemplate' => self::template($input['requestTemplate'] ?? null),
            'responseTemplate' => self::template($input['responseTemplate'] ?? null),
            'enabled' => ($input['enabled'] ?? true) !== false,
            'createdById' => Ctx::userId(),
        ];
        $this->assertEndpoint($data['endpointUrl'], $data['authType']);
        self::assertTemplates($data, $params);
        $secret = trim((string) ($input['secret'] ?? ''));
        if ($secret === '' && $data['authType'] !== 'none') {
            throw Errors::field('secret', 'Informe o segredo de autenticação.');
        }
        if ($secret !== '') {
            $data['authSecretEnc'] = Crypto::encrypt($secret);
        }
        $tool = CaptainCustomTool::query()->create($data);
        $this->audit->log(['action' => 'captain.tool.create', 'entity' => 'CaptainCustomTool', 'entityId' => $tool->id, 'after' => ['slug' => $tool->slug, 'method' => $tool->httpMethod]]);

        return self::view($tool);
    }

    /** @param array<string, mixed> $input */
    public function update(string $id, array $input): array
    {
        $tool = $this->find($id);
        $patch = [];
        foreach (['title', 'description'] as $field) {
            if (isset($input[$field])) {
                $patch[$field] = trim((string) $input[$field]);
            }
        }
        if (isset($input['endpointUrl'])) {
            $patch['endpointUrl'] = trim((string) $input['endpointUrl']);
        }
        if (isset($input['httpMethod'])) {
            $patch['httpMethod'] = strtoupper((string) $input['httpMethod']);
        }
        if (isset($input['headers'])) {
            $patch['headers'] = self::headers($input['headers']);
        }
        if (isset($input['params'])) {
            $patch['params'] = self::params($input['params']);
        }
        foreach (['requestTemplate', 'responseTemplate'] as $field) {
            if (array_key_exists($field, $input)) {
                $patch[$field] = self::template($input[$field]);
            }
        }
        if (isset($input['authType'])) {
            $patch['authType'] = (string) $input['authType'];
            $patch['authHeader'] = self::authHeader($input);
            if ($patch['authType'] === 'none') {
                $patch['authSecretEnc'] = null;
            }
        }
        if (isset($input['enabled'])) {
            $patch['enabled'] = $input['enabled'] !== false;
        }
        $secret = trim((string) ($input['secret'] ?? ''));
        if ($secret !== '') {
            $patch['authSecretEnc'] = Crypto::encrypt($secret);
        }
        $merged = [...self::view($tool), ...$patch];
        $this->assertEndpoint((string) $merged['endpointUrl'], (string) $merged['authType']);
        self::assertTemplates($merged, is_array($merged['params']) ? $merged['params'] : []);
        if (($merged['authType'] ?? 'none') !== 'none' && $tool->authSecretEnc === null && $secret === '') {
            throw Errors::field('secret', 'Informe o segredo de autenticação.');
        }
        if ($patch !== []) {
            $tool->update($patch);
            $this->audit->log(['action' => 'captain.tool.update', 'entity' => 'CaptainCustomTool', 'entityId' => $tool->id, 'after' => array_keys($patch)]);
        }

        return self::view($tool->refresh());
    }

    public function delete(string $id): void
    {
        $tool = $this->find($id);
        $tool->delete();
        $this->audit->log(['action' => 'captain.tool.delete', 'entity' => 'CaptainCustomTool', 'entityId' => $id, 'before' => ['slug' => $tool->slug]]);
    }

    /**
     * Chama a ferramenta com valores de exemplo, para o administrador conferir antes de liberá-la ao Assistente.
     *
     * @param  array<string, mixed>  $input
     * @return array<string, mixed>
     */
    public function test(string $id, array $input): array
    {
        $tool = $this->find($id);
        $result = $this->runner->run($tool, is_array($input['input'] ?? null) ? $input['input'] : []);
        $this->audit->log(['action' => 'captain.tool.test', 'entity' => 'CaptainCustomTool', 'entityId' => $tool->id]);

        return ['ok' => ! isset($result['erro']), 'error' => $result['erro'] ?? null, 'result' => $result];
    }

    /**
     * As ferramentas que vão ao modelo, com o nome, a descrição e o esquema.
     *
     * @return list<array{name: string, description: string, schema: array<string, mixed>, tool: CaptainCustomTool}>
     */
    public function forModel(string $assistantId): array
    {
        return CaptainCustomTool::query()->where('assistantId', $assistantId)->where('enabled', true)
            ->orderBy('slug')->get()
            ->map(static fn (CaptainCustomTool $t) => [
                'name' => $t->slug,
                'description' => self::readOnly($t)
                    ? $t->description
                    : $t->description.' Esta ferramenta altera dados: a pessoa confirma na tela antes de ela rodar.',
                'schema' => HttpToolRunner::schema($t),
                'tool' => $t,
            ])->all();
    }

    private function assertEndpoint(string $url, string $authType): void
    {
        if (! str_starts_with(strtolower($url), 'https://')) {
            throw Errors::field('endpointUrl', 'O endereço precisa começar com https://.');
        }
        // O endereço pode ter {{ parametro }}: a parte fixa é que se confere agora, e o endereço final é conferido
        // de novo a cada chamada, antes de o segredo sair.
        $fixed = Template::render($url, [], Template::URL);
        if (! Template::hasPlaceholders($url)) {
            try {
                DocumentSource::assertPublicHttpUrl($fixed);
            } catch (\Throwable) {
                throw Errors::field('endpointUrl', 'Informe o endereço público de um sistema na internet.');
            }
        }
        if (! in_array($authType, self::AUTH_TYPES, true)) {
            throw Errors::field('authType', 'Forma de autenticação inválida.');
        }
    }

    /**
     * @param  array<string, mixed>  $data
     * @param  list<array<string, mixed>>  $params
     */
    private static function assertTemplates(array $data, array $params): void
    {
        $known = ['parametros', 'resposta'];
        foreach ($params as $param) {
            if (is_array($param) && is_string($param['name'] ?? null)) {
                $known[] = $param['name'];
            }
        }
        foreach (['endpointUrl' => 'endpointUrl', 'requestTemplate' => 'requestTemplate'] as $field => $path) {
            foreach (Template::placeholders((string) ($data[$field] ?? '')) as $used) {
                $root = explode('.', $used)[0];
                if ($root === 'resposta') {
                    throw Errors::field($path, '«resposta» só pode ser usada no template de resposta.');
                }
                if (! in_array($root, $known, true)) {
                    throw Errors::field($path, "«{$used}» não é um parâmetro declarado desta ferramenta.");
                }
            }
        }
    }

    /** @return array<string, string> */
    private static function headers(mixed $value): array
    {
        if (! is_array($value)) {
            return [];
        }
        $out = [];
        foreach ($value as $name => $content) {
            if (! is_string($name) || ! is_string($content)) {
                continue;
            }
            $name = trim($name);
            if ($name === '' || HttpToolRunner::reserved($name)) {
                throw Errors::field('headers', $name === '' ? 'Cabeçalho sem nome.' : "O cabeçalho «{$name}» é definido pelo Orvya: use a autenticação da ferramenta.");
            }
            if (preg_match('/^[!#$%&\'*+.^_`|~0-9A-Za-z-]+$/', $name) !== 1) {
                throw Errors::field('headers', "«{$name}» não é um nome de cabeçalho válido.");
            }
            if (preg_match('/[[:cntrl:]]/', $content) === 1) {
                throw Errors::field('headers', "O valor do cabeçalho «{$name}» tem caractere inválido.");
            }
            $out[$name] = $content;
            if (count($out) > HttpToolRunner::MAX_HEADERS) {
                throw Errors::field('headers', 'São no máximo '.HttpToolRunner::MAX_HEADERS.' cabeçalhos.');
            }
        }

        return $out;
    }

    /** @return list<array<string, mixed>> */
    private static function params(mixed $value): array
    {
        if (! is_array($value)) {
            return [];
        }
        $out = [];
        foreach ($value as $param) {
            if (! is_array($param)) {
                continue;
            }
            $name = trim((string) ($param['name'] ?? ''));
            if (preg_match('/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/', $name) !== 1) {
                throw Errors::field('params', "«{$name}» não serve como nome de parâmetro: use letras, números e _, começando por letra.");
            }
            $type = (string) ($param['type'] ?? 'string');
            if (! in_array($type, ['string', 'number', 'integer', 'boolean'], true)) {
                throw Errors::field('params', "O tipo do parâmetro «{$name}» é inválido.");
            }
            $out[] = [
                'name' => $name,
                'type' => $type,
                'description' => mb_substr(trim((string) ($param['description'] ?? '')), 0, 500),
                'required' => ($param['required'] ?? false) === true,
            ];
            if (count($out) > self::MAX_PARAMS) {
                throw Errors::field('params', 'São no máximo '.self::MAX_PARAMS.' parâmetros.');
            }
        }

        return $out;
    }

    private static function template(mixed $value): ?string
    {
        $text = is_string($value) ? trim($value) : '';

        return $text === '' ? null : mb_substr($text, 0, 10_000);
    }

    /** @param array<string, mixed> $input */
    private static function authHeader(array $input): ?string
    {
        if (($input['authType'] ?? 'none') !== 'header') {
            return null;
        }
        $name = trim((string) ($input['authHeader'] ?? ''));
        if ($name === '' || HttpToolRunner::reserved($name) || preg_match('/^[!#$%&\'*+.^_`|~0-9A-Za-z-]+$/', $name) !== 1) {
            throw Errors::field('authHeader', 'Informe o nome do cabeçalho que leva a chave.');
        }

        return $name;
    }

    /** O nome que o modelo usa: `custom_` mais o título, sem repetir no mesmo assistente. */
    private function freeSlug(string $assistantId, string $title): string
    {
        $base = 'custom_'.Str::of($title)->ascii()->lower()->replaceMatches('/[^a-z0-9]+/', '_')->trim('_')->toString();
        $base = mb_substr($base === 'custom_' ? 'custom_ferramenta' : $base, 0, 52);
        $slug = $base;
        for ($i = 2; CaptainCustomTool::query()->where('assistantId', $assistantId)->where('slug', $slug)->exists(); $i++) {
            $slug = $base.'_'.$i;
            if ($i > 50) {
                throw Errors::field('title', 'Já existem ferramentas demais com este nome.');
            }
        }

        return $slug;
    }
}
