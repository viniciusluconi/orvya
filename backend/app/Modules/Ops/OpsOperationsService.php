<?php

namespace App\Modules\Ops;

use App\Core\Context\Ctx;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Jobs\JobsService;
use App\Core\Services\AuditService;
use App\Core\Support\Js;
use App\Core\Support\Pagination;
use App\Models\OpsOperation;
use App\Models\Server;
use App\Models\User;
use Closure;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use stdClass;
use Throwable;

/** OpsOperation: registro, execução (síncrona ou job do agente), auditoria e acompanhamento (operations.service.ts). */
class OpsOperationsService
{
    private const MAX_OUTPUT = 65536;

    private const TERMINAL = ['SUCCEEDED', 'FAILED', 'REJECTED'];

    private const REJECT_STATUSES = [403, 404, 409, 413, 422, 423, 428, 429];

    /** Sem `agentJobId` depois disso, o processo morreu antes de a chamada ao agente (até 70 s) terminar. */
    private const LOST_CALL_MS = 600000;

    /** @var array<string, Closure> */
    private array $hooks = [];

    public function __construct(private OpsServersService $servers, private AuditService $audit, private JobsService $jobs) {}

    /** Registra hook nomeado (sobrevive à recarga via `params.__hook`). */
    public function registerHook(string $name, Closure $fn): void
    {
        $this->hooks[$name] = $fn;
    }

    private static function trimOut(?string $s): ?string
    {
        if ($s === null || $s === '') {
            return $s === '' ? '' : null;
        }

        return mb_strlen($s) > self::MAX_OUTPUT ? mb_substr($s, mb_strlen($s) - self::MAX_OUTPUT) : $s;
    }

    private static function auditAction(string $kind): string
    {
        return str_starts_with($kind, 'docker.') ? $kind : "ops.$kind";
    }

    private static function auditParams(?array $p): ?array
    {
        if ($p === null) {
            return null;
        }
        foreach ($p as $k => $v) {
            if (is_string($v) && mb_strlen($v) > 500) {
                $p[$k] = mb_substr($v, 0, 500).'… ('.mb_strlen($v).' caracteres)';
            }
        }

        return $p;
    }

    private static function paramsOf(OpsOperation $op): array
    {
        return is_array($op->params) ? $op->params : [];
    }

    /**
     * @param array{server: Server, kind: string, target: string, params?: array, confirmLevel?: string, idempotencyKey?: ?string,
     *   call: array{method: string, path: string, body?: mixed, query?: array}, onSuccess?: Closure, before?: mixed, hook?: string} $input
     * @return array{operation: OpsOperation, replay: bool, result: mixed}
     */
    public function execute(array $input): array
    {
        $actorId = Ctx::userId();
        $key = $input['idempotencyKey'] ?? null;
        $idem = Js::truthy($key) ? mb_substr("$actorId:$key", 0, 190) : null;
        if ($idem) {
            $prev = OpsOperation::admin()->where('idempotencyKey', $idem)->first();
            if ($prev) {
                return ['operation' => $prev, 'replay' => true, 'result' => self::paramsOf($prev)['__result'] ?? null];
            }
        }
        $params = ($input['params'] ?? []) + (Js::truthy($input['hook'] ?? null) ? ['__hook' => $input['hook']] : []);
        $server = $input['server'];
        $op = OpsOperation::admin()->create([
            'serverId' => $server->id,
            'actorId' => $actorId,
            'kind' => $input['kind'],
            'target' => mb_substr($input['target'], 0, 300),
            'params' => $params === [] ? new stdClass : $params,
            'status' => 'QUEUED',
            'idempotencyKey' => $idem,
            'confirmLevel' => $input['confirmLevel'] ?? 'NONE',
        ]);
        $this->audit->log(['action' => self::auditAction($input['kind']), 'entity' => 'OpsOperation', 'entityId' => $op->id, 'before' => $input['before'] ?? null, 'after' => ['serverId' => $server->id, 'target' => $input['target'], 'params' => self::auditParams($input['params'] ?? null), 'confirmLevel' => $op->confirmLevel], 'tenantId' => null]);
        $op->update(['status' => 'RUNNING', 'startedAt' => Carbon::now()]);
        $call = $input['call'];
        try {
            $res = $this->servers->call($server, $call['method'], $call['path'], array_filter(['body' => $call['body'] ?? null, 'query' => $call['query'] ?? null], static fn ($v) => $v !== null) + ['operationId' => $op->id, 'timeoutMs' => 70000]);
            if (is_array($res) && is_string($res['jobId'] ?? null)) {
                $warnings = $res['warnings'] ?? [];
                $op->update(['agentJobId' => $res['jobId'], 'output' => is_array($warnings) && $warnings !== [] ? 'Avisos: '.implode('; ', array_map(static fn ($w) => (string) ($w['message'] ?? ''), $warnings))."\n" : null]);
                if (isset($input['onSuccess'])) {
                    $this->hooks["op:{$op->id}"] = $input['onSuccess'];
                }
                $this->startPolling($op->id);

                return ['operation' => $op, 'replay' => false, 'result' => $res];
            }
            $op = $this->finish($op, 'SUCCEEDED', ['output' => self::summarize($res), 'result' => $res]);
            if (isset($input['onSuccess'])) {
                ($input['onSuccess'])($op, $res);
            }

            return ['operation' => $op, 'replay' => false, 'result' => $res];
        } catch (Throwable $e) {
            $err = $e instanceof AppError ? $e : new AppError(500, 'INTERNAL', $e->getMessage());
            $this->finish($op, in_array($err->status, self::REJECT_STATUSES, true) ? 'REJECTED' : 'FAILED', ['error' => "{$err->errorCode}: {$err->getMessage()}"]);
            throw $e;
        }
    }

    private function finish(OpsOperation $op, string $status, array $o): OpsOperation
    {
        return $this->conclude($op, $status, $o)['done'];
    }

    /** Acompanhamento, `get()` e `reconcile()` disputam a conclusão: só uma transição vale (auditoria e hook). */
    private function conclude(OpsOperation $op, string $status, array $o): array
    {
        $finishedAt = Carbon::now();
        $started = $op->startedAt ?? $op->createdAt;
        $durationMs = $finishedAt->getTimestampMs() - $started->getTimestampMs();
        $output = self::trimOut(implode('', array_filter([$op->output, $o['output'] ?? null], static fn ($v) => $v !== null && $v !== '')));
        $data = [
            'status' => $status,
            'error' => $o['error'] ?? null,
            'finishedAt' => $finishedAt,
            'durationMs' => $durationMs,
        ];
        if ($output !== null) {
            $data['output'] = $output;
        }
        if (array_key_exists('result', $o)) {
            $data['params'] = json_encode(['__result' => self::compact($o['result'])] + self::paramsOf($op), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        }
        $count = OpsOperation::admin()->where('id', $op->id)->whereNotIn('status', self::TERMINAL)->update($data);
        $done = OpsOperation::admin()->findOrFail($op->id);
        if ($count) {
            try {
                $this->audit->log(['action' => self::auditAction($op->kind).'.result', 'entity' => 'OpsOperation', 'entityId' => $op->id, 'after' => ['status' => $status, 'error' => $o['error'] ?? null, 'durationMs' => $durationMs], 'tenantId' => null]);
            } catch (Throwable) {
                // Falha na auditoria do resultado não altera a conclusão, como no original.
            }
        }

        return ['done' => $done, 'won' => $count > 0];
    }

    /** Acompanhamento em segundo plano: o job reagenda a si mesmo a cada ~2 s, por até ~1 h, e o cron `reconcile` cobre o resto. */
    private function startPolling(string $id): void
    {
        $this->schedule($id, 0, 1000);
    }

    private function schedule(string $id, int $tick, int $delayMs): void
    {
        try {
            $this->jobs->enqueue('ops.operation.execute', ['operationId' => $id, 'follow' => true, 'tick' => $tick], ['delay' => $delayMs, 'attempts' => 1]);
        } catch (Throwable $e) {
            Log::warning("acompanhamento de $id: {$e->getMessage()}");
        }
    }

    /** Handler de `ops.operation.execute`. Sem `follow`, equivale a uma consulta avulsa, como o handler original. */
    public function handleExecute(array $d): ?string
    {
        $id = (string) $d['operationId'];
        $tick = (int) ($d['tick'] ?? 0);
        try {
            $op = $this->poll($id);
            if ($op && in_array($op->status, self::TERMINAL, true)) {
                return $op->status;
            }
        } catch (Throwable $e) {
            if (! ($d['follow'] ?? false)) {
                throw $e;
            }
            Log::warning("acompanhamento de $id: {$e->getMessage()}");
        }
        if (($d['follow'] ?? false) && $tick <= 1800) {
            $this->schedule($id, $tick + 1, 2000);
        }

        return null;
    }

    /** Consulta o job no agente e atualiza a operação (idempotente). */
    public function poll(string $id): ?OpsOperation
    {
        $op = OpsOperation::admin()->find($id);
        if (! $op || in_array($op->status, self::TERMINAL, true) || ! $op->agentJobId) {
            return $op;
        }
        $server = Server::admin()->find($op->serverId);
        if (! $server) {
            return $this->finish($op, 'FAILED', ['error' => 'Servidor removido.']);
        }
        try {
            $job = $this->servers->call($server, 'GET', "/v1/jobs/{$op->agentJobId}", ['actor' => $op->actorId, 'operationId' => $op->id, 'timeoutMs' => 10000]);
        } catch (AppError $e) {
            if ($e->errorCode === 'NOT_FOUND') {
                return $this->finish($op, 'FAILED', ['error' => 'O agente não encontrou o job (reiniciado?).']);
            }
            throw $e;
        }
        $output = self::trimOut((string) ($job['output'] ?? ''));
        if (($job['status'] ?? null) === 'RUNNING') {
            if ($output !== $op->output) {
                $op->update(['output' => $output]);
            }

            return $op;
        }
        $base = clone $op;
        $base->output = null;
        $error = $job['error'] ?? null;
        ['done' => $done, 'won' => $won] = $this->conclude($base, ($job['status'] ?? null) === 'SUCCEEDED' ? 'SUCCEEDED' : 'FAILED', ['output' => $output, 'error' => Js::truthy($error) ? "{$error['code']}: {$error['message']}" : null, 'result' => $job['result'] ?? null]);
        if ($won && $done->status === 'SUCCEEDED') {
            $hook = $this->hooks["op:$id"] ?? $this->hooks[(string) (self::paramsOf($op)['__hook'] ?? '')] ?? null;
            unset($this->hooks["op:$id"]);
            if ($hook) {
                try {
                    $hook($done, $job['result'] ?? null);
                } catch (Throwable $e) {
                    Log::error("hook de $id: {$e->getMessage()}");
                }
            }
        }

        return $done;
    }

    /** Conclui operações cujo acompanhamento morreu com o processo (ex.: atualização da própria API). */
    public function reconcile(): array
    {
        $limit = Carbon::createFromTimestampMs(Js::now() - self::LOST_CALL_MS);
        $open = OpsOperation::admin()->whereIn('status', ['QUEUED', 'RUNNING'])
            ->where(static fn ($q) => $q->whereNotNull('agentJobId')->orWhere('createdAt', '<', $limit))
            ->orderBy('createdAt')->orderBy('id')->limit(100)->get();
        $finished = 0;
        $failed = 0;
        foreach ($open as $op) {
            try {
                $done = $op->agentJobId ? $this->poll($op->id) : $this->finish($op, 'FAILED', ['error' => 'Operação interrompida antes da resposta do agente.']);
                if ($done && in_array($done->status, self::TERMINAL, true)) {
                    $finished++;
                }
            } catch (Throwable $e) {
                $failed++;
                Log::warning("acompanhamento de {$op->id}: {$e->getMessage()}");
            }
        }

        return ['finished' => $finished, 'failed' => $failed];
    }

    public function get(string $id): array
    {
        $op = OpsOperation::admin()->find($id);
        if (! $op) {
            throw Errors::notFound('Operação não encontrada.');
        }
        if (! in_array($op->status, self::TERMINAL, true) && $op->agentJobId) {
            try {
                $op = $this->poll($id) ?? $op;
            } catch (Throwable) {
                // mantém a última visão, como no original
            }
        }

        return $this->view($op);
    }

    public function view(OpsOperation $op): array
    {
        $actor = User::admin()->where('id', $op->actorId)->first(['id', 'name', 'email']);
        $params = self::paramsOf($op);
        $result = $params['__result'] ?? null;
        unset($params['__result'], $params['__hook']);

        return array_merge($op->toArray(), ['params' => Js::obj($params), 'result' => $result, 'actor' => $actor]);
    }

    public function list(array $q): array
    {
        $p = Pagination::adminPaging($q);
        $query = static function () use ($q) {
            $b = OpsOperation::admin();
            if (Js::truthy($q['serverId'] ?? null)) {
                $b->where('serverId', $q['serverId']);
            }
            if (Js::truthy($q['kind'] ?? null)) {
                str_ends_with($q['kind'], '*') ? $b->where('kind', 'like', str_replace(['\\', '%', '_'], ['\\\\', '\\%', '\\_'], substr($q['kind'], 0, -1)).'%') : $b->where('kind', $q['kind']);
            }
            if (Js::truthy($q['status'] ?? null)) {
                $b->where('status', $q['status']);
            }
            if (Js::truthy($q['actorId'] ?? null)) {
                $b->where('actorId', $q['actorId']);
            }
            if (Js::truthy($q['from'] ?? null)) {
                $b->where('createdAt', '>=', Carbon::parse($q['from'])->utc());
            }
            if (Js::truthy($q['to'] ?? null)) {
                $b->where('createdAt', '<=', Carbon::parse($q['to'])->utc());
            }

            return $b;
        };
        $rows = $query()->orderByDesc('createdAt')->offset($p['skip'])->limit($p['take'])->get();
        $total = $query()->count();
        $names = User::admin()->whereIn('id', $rows->pluck('actorId')->unique()->values()->all())->pluck('name', 'id');

        return [
            'data' => $rows->map(static function (OpsOperation $r) use ($names) {
                $hasOutput = Js::truthy($r->output);
                $data = $r->toArray();
                unset($data['output']);

                return array_merge($data, ['params' => self::stripInternal($r->params), 'actorName' => $names[$r->actorId] ?? null, 'hasOutput' => $hasOutput]);
            })->all(),
            'page' => $p['page'],
            'pageSize' => $p['pageSize'],
            'total' => $total,
        ];
    }

    public function running(string $serverId, string $kind): ?OpsOperation
    {
        return OpsOperation::admin()->where('serverId', $serverId)->where('kind', $kind)->whereIn('status', ['QUEUED', 'RUNNING'])
            ->where('createdAt', '>=', Carbon::createFromTimestampMs(Js::now() - 3 * 3600000))->first();
    }

    private static function stripInternal(mixed $p): mixed
    {
        if (! is_array($p)) {
            return $p;
        }
        $yaml = $p['yaml'] ?? null;
        unset($p['__result'], $p['__hook'], $p['yaml']);
        if (Js::truthy($yaml)) {
            $p['yaml'] = '('.mb_strlen((string) $yaml).' caracteres)';
        }

        return Js::obj($p);
    }

    private static function compact(mixed $v): mixed
    {
        $s = json_encode($v, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);

        return strlen((string) $s) > 8000 ? ['truncated' => true] : $v;
    }

    private static function summarize(mixed $res): string
    {
        if (! is_array($res)) {
            return "OK\n";
        }
        $parts = [];
        foreach (['ok', 'name', 'id', 'state'] as $k) {
            if (array_key_exists($k, $res)) {
                $v = $res[$k];
                $parts[] = "$k: ".(is_bool($v) ? ($v ? 'true' : 'false') : (is_scalar($v) ? $v : 'null'));
            }
        }

        return ($parts !== [] ? implode(' · ', $parts) : 'OK')."\n";
    }
}
