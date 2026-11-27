<?php

namespace App\Core\Database;

use App\Core\Context\Ctx;
use App\Core\Context\RequestCtx;
use App\Core\Jobs\JobsService;
use App\Core\Services\AuditService;
use Illuminate\Support\Facades\Redis;
use Illuminate\Support\Str;
use Throwable;

/**
 * Presença dos processos e conclusão da troca de banco (core/database-runtime.service.ts).
 * Sem processo residente na API (PHP-FPM): o worker marca presença e conclui a troca a cada volta do laço;
 * a API marca presença em cada requisição e sempre carrega a seleção atual ao iniciar.
 */
class DatabaseRuntime
{
    private const INFLIGHT = ':database:inflight';

    private static ?string $processId = null;

    private float $lastTick = 0;

    public function __construct(private JobsService $jobs, private AuditService $audit) {}

    public function id(): string
    {
        return self::$processId ??= (string) Str::uuid();
    }

    private static function key(): string
    {
        return JobsService::QUEUE.':database:members';
    }

    public function markManaged(): void
    {
        Redis::connection()->set(JobsService::QUEUE.':database:initialized', '1');
    }

    /** @return list<array<string, mixed>> */
    public function members(): array
    {
        $redis = Redis::connection();
        $now = (int) (microtime(true) * 1000);
        $current = [];
        foreach ($redis->hgetall(self::key()) as $id => $json) {
            $value = json_decode($json, true);
            if ($now - (int) ($value['at'] ?? 0) < 15_000) {
                $current[] = $value;
            } else {
                $redis->hdel(self::key(), $id);
            }
        }

        return $current;
    }

    public function heartbeat(string $role, int $requests = 0): void
    {
        $state = DatabaseControl::read();
        $maintenance = ! empty($state['operation']['maintenance']);
        // Cada worker tem um id; todas as instâncias PHP-FPM da API formam um membro, com contador compartilhado.
        $id = $role === 'api' ? 'api:'.gethostname() : $this->id();
        Redis::connection()->hset(self::key(), $id, json_encode([
            'id' => $id, 'role' => $role, 'revision' => DatabaseControl::revision(), 'requests' => $requests,
            'operationId' => $maintenance ? $state['operation']['id'] : null, 'at' => (int) (microtime(true) * 1000),
        ]));
    }

    public function enter(): int
    {
        $redis = Redis::connection();
        $count = (int) $redis->incr(JobsService::QUEUE.self::INFLIGHT);
        // Um processo morto no meio da requisição não prende a drenagem para sempre.
        $redis->expire(JobsService::QUEUE.self::INFLIGHT, 300);

        return $count;
    }

    public function leave(): int
    {
        $redis = Redis::connection();
        $count = (int) $redis->decr(JobsService::QUEUE.self::INFLIGHT);
        if ($count < 0) {
            $redis->set(JobsService::QUEUE.self::INFLIGHT, 0);
            $count = 0;
        }

        return $count;
    }

    /** Chamado a cada volta do worker (evento Looping); false impede que ele reserve o próximo job. */
    public function workerLoop(): ?bool
    {
        try {
            $state = DatabaseControl::read();
        } catch (Throwable) {
            return false;
        }
        if (($state['selection']['revision'] ?? 'environment') !== DatabaseControl::revision()) {
            // O supervisor sobe outro processo, que carrega as conexões da nova seleção.
            exit(0);
        }
        $now = microtime(true);
        if ($now - $this->lastTick >= 1) {
            $this->lastTick = $now;
            try {
                $this->heartbeat('worker');
                $this->tick($state);
            } catch (Throwable) {
                // Sem Redis ou com arquivo em troca: a próxima volta repete.
            }
        }

        return null;
    }

    /** @param array<string, mixed> $state */
    public function tick(array $state): void
    {
        $operation = $state['operation'] ?? null;
        if (! $operation) {
            return;
        }
        $revision = DatabaseControl::revision();
        if (! empty($operation['rollback'])) {
            // A fila só volta quando nenhum processo segue ligado ao destino abandonado.
            if (($state['selection']['revision'] ?? 'environment') !== $revision || $this->outdatedMember($revision)) {
                return;
            }
            DatabaseControl::update(function (array &$s) use ($operation) {
                if (($s['operation']['id'] ?? null) !== $operation['id'] || empty($s['operation']['rollback'])) {
                    return;
                }
                $this->auditAs($s['operation']['rollback']['actorId'] ?? null, $s['operation']['id'], 'database.transfer.rollback', $s['operation']['targetId']);
                unset($s['operation']['rollback']);
            });

            return;
        }
        if (in_array($operation['status'], ['DONE', 'FAILED'], true) && ! empty($operation['resumeQueue'])) {
            $this->jobs->resume();
            DatabaseControl::update(function (array &$s) use ($operation) {
                if (($s['operation']['id'] ?? null) === $operation['id']) {
                    $s['operation']['resumeQueue'] = false;
                }
            });

            return;
        }
        if ($operation['status'] !== 'SWITCHING' || ($state['selection']['revision'] ?? null) !== $revision) {
            return;
        }
        $members = $this->members();
        // PHP-FPM carrega a seleção a cada requisição: basta confirmar os processos residentes.
        $roles = array_values(array_diff($operation['requiredRoles'] ?? ['worker'], ['api']));
        foreach ($roles as $role) {
            if (! array_filter($members, static fn ($m) => $m['role'] === $role)) {
                return;
            }
        }
        if ($this->outdatedMember($revision, $members) || $this->jobs->counts()['active'] > 0) {
            return;
        }
        DatabaseControl::update(function (array &$s) use ($operation) {
            if (($s['operation']['id'] ?? null) !== $operation['id'] || $s['operation']['status'] !== 'SWITCHING') {
                return;
            }
            $this->auditAs($s['operation']['actorId'] ?? null, $s['operation']['id'], 'database.transfer.complete', $s['operation']['targetId']);
            unset($s['operation']['previousSelection']);
            $s['operation'] = array_merge($s['operation'], [
                'status' => 'DONE', 'maintenance' => false, 'finishedAt' => gmdate('Y-m-d\TH:i:s.v\Z'),
                'resumeQueue' => empty($s['operation']['queueWasPaused']),
                'message' => 'Banco alterado. A API e os serviços em segundo plano estão usando a nova conexão.',
            ]);
        });
        if (empty($operation['queueWasPaused'])) {
            $this->jobs->resume();
            DatabaseControl::update(function (array &$s) use ($operation) {
                if (($s['operation']['id'] ?? null) === $operation['id']) {
                    $s['operation']['resumeQueue'] = false;
                }
            });
        }
    }

    /** @param list<array<string, mixed>>|null $members */
    private function outdatedMember(string $revision, ?array $members = null): bool
    {
        foreach ($members ?? $this->members() as $member) {
            if ($member['revision'] !== $revision) {
                return true;
            }
        }

        return false;
    }

    private function auditAs(?string $actorId, string $operationId, string $action, string $targetId): void
    {
        $ctx = new RequestCtx("database_$operationId");
        $ctx->userId = $actorId;
        Ctx::run($ctx, fn () => $this->audit->log(['action' => $action, 'entity' => 'DatabaseConnection', 'entityId' => $targetId, 'after' => ['operationId' => $operationId], 'tenantId' => null]));
    }
}
