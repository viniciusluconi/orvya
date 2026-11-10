<?php

namespace App\Modules\Ops;

use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Support\Crypto;
use App\Core\Support\Js;
use App\Models\Server;
use Illuminate\Support\Carbon;

/** Servidores monitorados e chamadas assinadas ao agente de cada um (servers.service.ts). */
class OpsServersService
{
    public const PRIMARY_ID = 'primary';

    /** Memória de execução: em PHP-FPM dura a requisição; no worker, evita o upsert a cada coleta. */
    private ?Server $primaryReady = null;

    public function __construct(private AgentClient $agent, private AuditService $audit) {}

    public static function serverView(Server $s): array
    {
        return [
            'id' => $s->id,
            'name' => $s->name,
            'hostname' => $s->hostname,
            'agentUrl' => $s->agentUrl,
            'agentKeyId' => $s->agentKeyId,
            'hasSecret' => $s->isPrimary || Js::truthy($s->agentSecretEnc),
            'isPrimary' => $s->isPrimary,
            'isActive' => $s->isActive,
            'status' => $s->status,
            'lastSeenAt' => $s->lastSeenAt,
            'agentVersion' => $s->agentVersion,
            'os' => $s->os,
            'kernel' => $s->kernel,
            'cpuCount' => $s->cpuCount,
            'createdAt' => $s->createdAt,
        ];
    }

    /** O servidor `primary` é criado a partir de OPS_AGENT_URL/OPS_AGENT_HMAC_SECRET e não pode ser removido. */
    public function ensurePrimary(): Server
    {
        $url = (string) config('orvya.ops_agent.url');

        return $this->primaryReady ??= Server::upsertOne(
            ['id' => self::PRIMARY_ID],
            ['id' => self::PRIMARY_ID, 'name' => 'Servidor principal', 'hostname' => (string) gethostname(), 'agentUrl' => $url, 'agentKeyId' => 'primary', 'isPrimary' => true],
            ['agentUrl' => $url, 'isPrimary' => true],
            'admin',
        );
    }

    public function list(): array
    {
        $this->ensurePrimary();

        return Server::admin()->orderByDesc('isPrimary')->orderBy('createdAt')->get()->map(self::serverView(...))->all();
    }

    public function get(string $id): Server
    {
        if ($id === self::PRIMARY_ID) {
            $this->ensurePrimary();
        }
        $s = Server::admin()->find($id);
        if (! $s) {
            throw Errors::notFound('Servidor não encontrado.');
        }

        return $s;
    }

    private function resolve(string|Server $serverOrId): Server
    {
        return is_string($serverOrId) ? $this->get($serverOrId) : $serverOrId;
    }

    public function call(string|Server $serverOrId, string $method, string $path, array $o = []): mixed
    {
        return $this->agent->call($this->agent->creds($this->resolve($serverOrId)), $method, $path, $o);
    }

    public function raw(string|Server $serverOrId, string $method, string $path, array $o = []): \Illuminate\Http\Client\Response
    {
        return $this->agent->raw($this->agent->creds($this->resolve($serverOrId)), $method, $path, $o);
    }

    public function text(string|Server $serverOrId, string $path, array $o = []): string
    {
        return $this->agent->text($this->agent->creds($this->resolve($serverOrId)), $path, $o);
    }

    /** Marca o servidor como visto (ONLINE) e atualiza dados de /v1/info quando necessário. */
    public function markSeen(Server $s, mixed $info = null): void
    {
        $data = ['lastSeenAt' => Carbon::now(), 'status' => 'ONLINE'];
        if ($info) {
            $data += ['agentVersion' => $info['agentVersion'] ?? null, 'os' => $info['os'] ?? null, 'kernel' => $info['kernel'] ?? null, 'cpuCount' => $info['cpuCount'] ?? null];
            if ($s->isPrimary && Js::truthy($info['hostname'] ?? null)) {
                $data['hostname'] = $info['hostname'];
            }
        } elseif (! $s->agentVersion) {
            try {
                $i = $this->call($s, 'GET', '/v1/info', ['actor' => 'system:worker', 'timeoutMs' => 5000]);
                $data += ['agentVersion' => $i['agentVersion'] ?? null, 'os' => $i['os'] ?? null, 'kernel' => $i['kernel'] ?? null, 'cpuCount' => $i['cpuCount'] ?? null];
                if ($s->isPrimary) {
                    $data['hostname'] = $i['hostname'] ?? $s->hostname;
                }
            } catch (\Throwable) {
                // ignora, como no original
            }
        }
        $s->update($data);
    }

    public function markFailure(Server $s): void
    {
        $stale = ! $s->lastSeenAt || Js::now() - $s->lastSeenAt->getTimestampMs() > 170000; // ~3 coletas
        if ($stale && $s->status !== 'UNREACHABLE') {
            $s->update(['status' => 'UNREACHABLE']);
        }
    }

    public function info(string $id): mixed
    {
        $s = $this->get($id);
        try {
            $info = $this->call($s, 'GET', '/v1/info');
            $this->markSeen($s, $info);

            return $info;
        } catch (AppError $e) {
            if ($e->errorCode === 'AGENT_UNREACHABLE') {
                $this->markFailure($s);
            }
            throw $e;
        }
    }

    /** Testa credenciais antes de salvar (TESTAR). */
    public function test(array $input): array
    {
        try {
            $info = $this->agent->call(['url' => $input['agentUrl'], 'keyId' => $input['agentKeyId'], 'secret' => $input['agentSecret']], 'GET', '/v1/info', ['timeoutMs' => 8000]);

            return ['ok' => true, 'info' => $info];
        } catch (AppError $e) {
            throw new AppError(502, 'AGENT_TEST_FAILED', "Não foi possível conectar ao agente: {$e->getMessage()}", ['agentCode' => $e->errorCode]);
        }
    }

    public function create(array $input): array
    {
        $t = $this->test($input);
        $info = is_array($t['info']) ? $t['info'] : [];
        $s = Server::admin()->create([
            'name' => $input['name'],
            'hostname' => $input['hostname'],
            'agentUrl' => $input['agentUrl'],
            'agentKeyId' => $input['agentKeyId'],
            'agentSecretEnc' => Crypto::encrypt($input['agentSecret']),
            'status' => 'ONLINE',
            'lastSeenAt' => Carbon::now(),
            'agentVersion' => $info['agentVersion'] ?? null,
            'os' => $info['os'] ?? null,
            'kernel' => $info['kernel'] ?? null,
            'cpuCount' => $info['cpuCount'] ?? null,
        ]);
        $this->audit->log(['action' => 'ops.server.create', 'entity' => 'Server', 'entityId' => $s->id, 'after' => self::serverView($s), 'tenantId' => null]);

        return self::serverView($s);
    }

    public function update(string $id, array $input): array
    {
        $s = $this->get($id);
        $before = self::serverView($s);
        $credentials = Js::truthy($input['agentUrl'] ?? null) || Js::truthy($input['agentKeyId'] ?? null) || Js::truthy($input['agentSecret'] ?? null);
        if ($s->isPrimary && $credentials) {
            throw Errors::conflict('PRIMARY_SERVER', 'O servidor principal usa as credenciais do ambiente (OPS_AGENT_URL/OPS_AGENT_HMAC_SECRET).');
        }
        if ($credentials) {
            $this->test([
                'agentUrl' => $input['agentUrl'] ?? $s->agentUrl,
                'agentKeyId' => $input['agentKeyId'] ?? $s->agentKeyId,
                'agentSecret' => $input['agentSecret'] ?? ($s->agentSecretEnc ? Crypto::decrypt($s->agentSecretEnc) : ''),
            ]);
        }
        $data = array_intersect_key($input, array_flip(['name', 'hostname', 'agentUrl', 'agentKeyId', 'isActive']));
        if (Js::truthy($input['agentSecret'] ?? null)) {
            $data['agentSecretEnc'] = Crypto::encrypt($input['agentSecret']);
        }
        $s->update($data);
        $this->audit->log(['action' => 'ops.server.update', 'entity' => 'Server', 'entityId' => $id, 'before' => $before, 'after' => self::serverView($s), 'tenantId' => null]);

        return self::serverView($s);
    }

    public function remove(string $id): void
    {
        $s = $this->get($id);
        if ($s->isPrimary) {
            throw Errors::conflict('PRIMARY_SERVER', 'O servidor principal não pode ser removido.');
        }
        Server::admin()->where('id', $id)->delete();
        $this->audit->log(['action' => 'ops.server.delete', 'entity' => 'Server', 'entityId' => $id, 'before' => self::serverView($s), 'tenantId' => null]);
    }
}
