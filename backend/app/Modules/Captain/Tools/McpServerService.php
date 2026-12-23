<?php

namespace App\Modules\Captain\Tools;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Support\Crypto;
use App\Models\CaptainMcpServer;
use App\Models\CaptainMcpTool;
use App\Modules\Captain\Knowledge\AssistantService;
use Illuminate\Support\Carbon;

/**
 * Servidores MCP ligados a um assistente: cadastro, leitura das ferramentas que o servidor oferece e o aval do
 * administrador em cada uma.
 *
 * Nenhuma ferramenta de servidor MCP vai ao modelo sem `approved`: o servidor é de fora, e o que ele oferece pode
 * mudar a qualquer momento. Ferramenta que o servidor não marca como `readOnlyHint` passa pela confirmação na tela,
 * como as ferramentas próprias que alteram dados.
 */
class McpServerService
{
    public const MAX_PER_ASSISTANT = 10;

    public const AUTH_TYPES = ['none', 'token'];

    public function __construct(
        private AssistantService $assistants,
        private McpClient $client,
        private AuditService $audit,
    ) {}

    /** @return array<string, mixed> */
    public static function view(CaptainMcpServer $server, ?int $toolCount = null, ?int $approvedCount = null): array
    {
        return [
            'id' => $server->id,
            'assistantId' => $server->assistantId,
            'name' => $server->name,
            'url' => $server->url,
            'authType' => $server->authType,
            'authHeader' => $server->authHeader,
            'hasToken' => $server->tokenEnc !== null,
            'status' => $server->status,
            'lastError' => $server->lastError,
            'lastCheckedAt' => $server->lastCheckedAt?->toIso8601String(),
            'enabled' => $server->enabled,
            'tools' => $toolCount,
            'approvedTools' => $approvedCount,
        ];
    }

    /** @return list<array<string, mixed>> */
    public function list(string $assistantId): array
    {
        $this->assistants->find($assistantId);
        $servers = CaptainMcpServer::query()->where('assistantId', $assistantId)->orderBy('name')->get();
        $ids = $servers->pluck('id')->all();
        $all = CaptainMcpTool::query()->whereIn('mcpServerId', $ids)
            ->selectRaw('"mcpServerId", count(*) as n')->groupBy('mcpServerId')->pluck('n', 'mcpServerId')->all();
        $approved = CaptainMcpTool::query()->whereIn('mcpServerId', $ids)->where('approved', true)
            ->selectRaw('"mcpServerId", count(*) as n')->groupBy('mcpServerId')->pluck('n', 'mcpServerId')->all();

        return $servers->map(static fn (CaptainMcpServer $s) => self::view($s, (int) ($all[$s->id] ?? 0), (int) ($approved[$s->id] ?? 0)))->all();
    }

    public function find(string $id): CaptainMcpServer
    {
        return CaptainMcpServer::query()->where('id', $id)->first()
            ?? throw Errors::notFound('Servidor não encontrado.');
    }

    /** @param array<string, mixed> $input */
    public function create(string $assistantId, array $input): array
    {
        $this->assistants->find($assistantId);
        if (CaptainMcpServer::query()->where('assistantId', $assistantId)->count() >= self::MAX_PER_ASSISTANT) {
            throw Errors::rule('CAPTAIN_MCP_LIMIT', 'Este assistente já tem '.self::MAX_PER_ASSISTANT.' servidores.');
        }
        $name = self::name($assistantId, $input['name']);
        $url = self::url($assistantId, $input['url']);
        $authType = (string) ($input['authType'] ?? 'none');
        if (! in_array($authType, self::AUTH_TYPES, true)) {
            throw Errors::field('authType', 'Forma de autenticação inválida.');
        }
        $token = trim((string) ($input['token'] ?? ''));
        if ($authType === 'token' && $token === '') {
            throw Errors::field('token', 'Informe o token do servidor.');
        }
        $server = CaptainMcpServer::query()->create([
            'tenantId' => Ctx::tenantId(),
            'assistantId' => $assistantId,
            'name' => $name,
            'url' => $url,
            'authType' => $authType,
            'authHeader' => self::authHeader($input),
            'tokenEnc' => $token !== '' ? Crypto::encrypt($token) : null,
            'enabled' => ($input['enabled'] ?? true) !== false,
            'createdById' => Ctx::userId(),
        ]);
        $this->audit->log(['action' => 'captain.mcp.create', 'entity' => 'CaptainMcpServer', 'entityId' => $server->id, 'after' => ['name' => $server->name]]);

        // Lê as ferramentas já na criação: sem isso o administrador não tem o que aprovar.
        return $this->refresh($server->id);
    }

    /**
     * Mudou o endereço ou a credencial: a conexão é conferida na hora, como na criação.
     *
     * @param  array<string, mixed>  $input
     */
    public function update(string $id, array $input): array
    {
        $server = $this->find($id);
        $patch = [];
        if (isset($input['name'])) {
            $patch['name'] = self::name($server->assistantId, $input['name'], $server->id);
        }
        if (isset($input['url']) && trim((string) $input['url']) !== $server->url) {
            $patch['url'] = self::url($server->assistantId, $input['url'], $server->id);
        }
        if (isset($input['authType'])) {
            $authType = (string) $input['authType'];
            if (! in_array($authType, self::AUTH_TYPES, true)) {
                throw Errors::field('authType', 'Forma de autenticação inválida.');
            }
            $patch['authType'] = $authType;
            $patch['authHeader'] = self::authHeader($input);
            if ($authType === 'none') {
                $patch['tokenEnc'] = null;
            }
        }
        $token = trim((string) ($input['token'] ?? ''));
        if ($token !== '') {
            $patch['tokenEnc'] = Crypto::encrypt($token);
        }
        if (isset($input['enabled'])) {
            $patch['enabled'] = $input['enabled'] !== false;
        }
        if ($patch !== []) {
            $server->fill($patch);
            $reconnect = $server->isDirty(['url', 'authType', 'authHeader', 'tokenEnc']);
            $server->save();
            $this->audit->log(['action' => 'captain.mcp.update', 'entity' => 'CaptainMcpServer', 'entityId' => $server->id, 'after' => array_keys($patch)]);
            if (isset($patch['url'])) {
                // Endereço novo é outro servidor: o aval dado às ferramentas do anterior não vale para ele.
                CaptainMcpTool::query()->where('mcpServerId', $server->id)->update(['approved' => false]);
            }
            if ($reconnect) {
                return $this->refresh($server->id);
            }
        }

        return self::view($server->refresh(), ...$this->counts($server->id));
    }

    private static function name(string $assistantId, mixed $value, ?string $exceptId = null): string
    {
        $name = mb_substr(trim((string) $value), 0, 120);
        if (CaptainMcpServer::query()->where('assistantId', $assistantId)->where('name', $name)->when($exceptId !== null, static fn ($q) => $q->where('id', '!=', $exceptId))->exists()) {
            throw Errors::field('name', 'Já existe um servidor com este nome neste assistente.');
        }

        return $name;
    }

    private static function url(string $assistantId, mixed $value, ?string $exceptId = null): string
    {
        $url = trim((string) $value);
        try {
            McpClient::assertUrl($url);
        } catch (McpException $e) {
            throw Errors::field('url', $e->getMessage());
        }
        if (CaptainMcpServer::query()->where('assistantId', $assistantId)->whereRaw('md5("url") = md5(?)', [$url])->when($exceptId !== null, static fn ($q) => $q->where('id', '!=', $exceptId))->exists()) {
            throw Errors::field('url', 'Este servidor já está ligado a este assistente.');
        }

        return $url;
    }

    public function delete(string $id): void
    {
        $server = $this->find($id);
        $server->delete();
        $this->audit->log(['action' => 'captain.mcp.delete', 'entity' => 'CaptainMcpServer', 'entityId' => $id, 'before' => ['name' => $server->name]]);
    }

    /**
     * Lê de novo a lista de ferramentas do servidor. Ferramenta que sumiu do servidor sai da lista; ferramenta nova
     * entra esperando aprovação; a que continua igual mantém o aval.
     *
     * @return array<string, mixed>
     */
    public function refresh(string $id): array
    {
        $server = $this->find($id);
        try {
            $live = $this->client->tools($server);
        } catch (McpException $e) {
            $server->update([
                'status' => $e->credentials ? 'NEEDS_CREDENTIALS' : 'FAILED',
                'lastError' => mb_substr($e->getMessage(), 0, 500),
                'lastCheckedAt' => Carbon::now(),
            ]);

            return [...self::view($server->refresh(), ...$this->counts($server->id)), 'items' => $this->tools($server->id)];
        }
        $names = [];
        foreach ($live as $tool) {
            $names[] = $tool['name'];
            $existing = CaptainMcpTool::query()->where('mcpServerId', $server->id)->where('name', $tool['name'])->first();
            $data = [
                'description' => $tool['description'],
                'inputSchema' => $tool['inputSchema'],
                'readOnly' => $tool['readOnly'],
            ];
            if ($existing === null) {
                CaptainMcpTool::query()->create([...$data, 'tenantId' => $server->tenantId, 'mcpServerId' => $server->id, 'name' => $tool['name']]);

                continue;
            }
            // Mudou o que a ferramenta faz ou recebe: o aval anterior não vale para a nova versão.
            $changed = $existing->description !== $data['description']
                || json_encode($existing->inputSchema) !== json_encode($data['inputSchema'])
                || $existing->readOnly !== $data['readOnly'];
            $existing->update($changed ? [...$data, 'approved' => false] : $data);
        }
        CaptainMcpTool::query()->where('mcpServerId', $server->id)->whereNotIn('name', $names === [] ? [''] : $names)->delete();
        $server->update(['status' => 'ACTIVE', 'lastError' => null, 'lastCheckedAt' => Carbon::now()]);

        return [...self::view($server->refresh(), ...$this->counts($server->id)), 'items' => $this->tools($server->id)];
    }

    /** @return list<array<string, mixed>> */
    public function tools(string $serverId): array
    {
        return CaptainMcpTool::query()->where('mcpServerId', $serverId)->orderBy('name')->get()
            ->map(static fn (CaptainMcpTool $t) => [
                'id' => $t->id,
                'name' => $t->name,
                'description' => $t->description,
                'readOnly' => $t->readOnly,
                'approved' => $t->approved,
                'enabled' => $t->enabled,
            ])->all();
    }

    /** @param array<string, mixed> $input */
    public function setToolApproval(string $toolId, array $input): array
    {
        $tool = CaptainMcpTool::query()->where('id', $toolId)->first() ?? throw Errors::notFound('Ferramenta não encontrada.');
        $patch = [];
        if (isset($input['approved'])) {
            $patch['approved'] = $input['approved'] === true;
        }
        if (isset($input['enabled'])) {
            $patch['enabled'] = $input['enabled'] !== false;
        }
        if ($patch !== []) {
            $tool->update($patch);
            $this->audit->log(['action' => 'captain.mcp.tool.approval', 'entity' => 'CaptainMcpTool', 'entityId' => $tool->id, 'after' => $patch]);
        }

        return [
            'id' => $tool->id,
            'name' => $tool->name,
            'description' => $tool->description,
            'readOnly' => $tool->readOnly,
            'approved' => $tool->refresh()->approved,
            'enabled' => $tool->enabled,
        ];
    }

    /**
     * As ferramentas MCP que vão ao modelo: só de servidor ligado e ativo, e só as aprovadas.
     *
     * @return list<array{name: string, description: string, schema: array<string, mixed>, server: CaptainMcpServer, tool: CaptainMcpTool}>
     */
    public function forModel(string $assistantId): array
    {
        $servers = CaptainMcpServer::query()->where('assistantId', $assistantId)->where('enabled', true)
            ->where('status', 'ACTIVE')->get()->keyBy('id');
        if ($servers->isEmpty()) {
            return [];
        }
        $tools = CaptainMcpTool::query()->whereIn('mcpServerId', $servers->keys()->all())
            ->where('approved', true)->where('enabled', true)->orderBy('name')->get();
        $out = [];
        foreach ($tools as $tool) {
            $server = $servers[$tool->mcpServerId];
            $schema = is_array($tool->inputSchema) ? $tool->inputSchema : ['type' => 'object', 'properties' => new \stdClass];
            $out[] = [
                'name' => self::modelName($server, $tool),
                'description' => $tool->readOnly
                    ? $tool->description
                    : $tool->description.' Esta ferramenta altera dados: a pessoa confirma na tela antes de ela rodar.',
                'schema' => $schema,
                'server' => $server,
                'tool' => $tool,
            ];
        }

        return $out;
    }

    /** O nome que o modelo vê: `mcp_<servidor>_<ferramenta>`, para duas fontes não colidirem. */
    public static function modelName(CaptainMcpServer $server, CaptainMcpTool $tool): string
    {
        $prefix = 'mcp_'.substr(preg_replace('/[^a-z0-9]+/', '', strtolower($server->name)) ?: 'servidor', 0, 20);

        return mb_substr($prefix.'_'.preg_replace('/[^a-zA-Z0-9_-]+/', '_', $tool->name), 0, 64);
    }

    /** @return array{0: int, 1: int} */
    private function counts(string $serverId): array
    {
        $all = (int) CaptainMcpTool::query()->where('mcpServerId', $serverId)->count();
        $approved = (int) CaptainMcpTool::query()->where('mcpServerId', $serverId)->where('approved', true)->count();

        return [$all, $approved];
    }

    /** @param array<string, mixed> $input */
    private static function authHeader(array $input): ?string
    {
        if (($input['authType'] ?? 'none') !== 'token') {
            return null;
        }
        $name = trim((string) ($input['authHeader'] ?? ''));
        if ($name === '') {
            return null;
        }
        if (McpClient::reservedHeader($name) || preg_match('/^[!#$%&\'*+.^_`|~0-9A-Za-z-]+$/', $name) !== 1) {
            throw Errors::field('authHeader', 'Este nome de cabeçalho não pode ser usado.');
        }

        return $name;
    }
}
