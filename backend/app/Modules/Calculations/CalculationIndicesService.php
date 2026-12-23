<?php

namespace App\Modules\Calculations;

use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Jobs\JobHandle;
use App\Core\Jobs\JobsService;
use App\Core\Services\AuditService;
use App\Core\Support\Js;
use App\Models\CalculationSyncState;
use App\Models\IndexSyncJob;
use App\Models\MonetaryIndex;
use Closure;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as Database;
use RuntimeException;

/** Rodadas de sincronização, agenda e cadastro manual (indices.service.ts). Jobs registrados em CalculationsModule. */
class CalculationIndicesService
{
    private const BACKFILL = [
        'SELIC_DIARIA',
        'SELIC_META',
        'CDI_DIARIO',
        'IPCA_E_SEED',
        'IPCA_15',
        'IPCA',
        'INPC',
        'IGP_M',
        'IGP_DI',
        'IPA_DI',
        'IPC_DI',
        'IPC_FIPE',
        'TAXA_LEGAL',
    ];

    /** Conexão só para a trava: como no original, a trava fica numa conexão e o trabalho, confirmado por partes, em outra. */
    private const LOCK_CONNECTION = 'admin_calculations_lock';

    private const LOCK_KEY = 734271098;

    private CalculationCancellation $cancellation;

    public function __construct(
        private JobsService $jobs,
        private AuditService $audit,
    ) {
        $this->cancellation = new CalculationCancellation;
    }

    /** Job `calculations.indices.sync`. @param array<string, mixed> $data */
    public function syncJob(array $data, ?JobHandle $job = null): array
    {
        return $this->whileWorkerRuns(fn () => $this->exclusive(fn () => $this->round(Js::truthy($data['code'] ?? null) ? [$data['code']] : Sync::SYNCABLE_CODES, 'MANUAL')));
    }

    /** Cron `calculations.indices.tick`, a cada minuto. @param array<string, mixed> $data */
    public function tickJob(array $data = [], ?JobHandle $job = null): array
    {
        try {
            return $this->whileWorkerRuns(fn () => $this->tick());
        } catch (AppError $e) {
            if ($e->errorCode !== 'INDEX_SYNC_BUSY') {
                throw $e;
            }

            // A rodada anterior ainda está em andamento: o próximo minuto confere de novo, sem contar como falha.
            return ['ok' => true, 'failed' => [], 'busy' => true];
        }
    }

    /** `jobs.onWorkerStopping`: repassa SIGTERM/SIGQUIT do worker à rotina e mantém o tratamento original do worker. */
    private function whileWorkerRuns(Closure $fn): mixed
    {
        if (! function_exists('pcntl_signal') || ! extension_loaded('pcntl')) {
            return $fn();
        }
        $signals = [SIGTERM, SIGQUIT];
        $previous = [];
        pcntl_async_signals(true);
        foreach ($signals as $signal) {
            $previous[$signal] = pcntl_signal_get_handler($signal);
            pcntl_signal($signal, function (int $number, mixed $info = null) use ($previous) {
                $this->cancellation->abort();
                $handler = $previous[$number];
                if (is_callable($handler)) {
                    $handler($number, $info);
                }
            });
        }
        try {
            return $fn();
        } finally {
            foreach ($signals as $signal) {
                pcntl_signal($signal, $previous[$signal] ?? SIG_DFL);
            }
        }
    }

    /** @return list<array<string, mixed>> */
    public function availability(): array
    {
        return MonetaryIndex::admin()->orderBy('label')->get(['label', 'coveredThrough', 'updatedAt'])->map->toArray()->values()->all();
    }

    /** A trava no banco também serializa pedidos manuais e processos diferentes do worker. @template T @param Closure(): T $fn @return T */
    public function exclusive(Closure $fn): mixed
    {
        if (config('database.connections.'.self::LOCK_CONNECTION) === null) {
            config(['database.connections.'.self::LOCK_CONNECTION => config('database.connections.admin')]);
        }
        $lock = Database::connection(self::LOCK_CONNECTION);
        try {
            return $lock->transaction(function () use ($lock, $fn) {
                $row = $lock->selectOne('SELECT pg_try_advisory_xact_lock(?) AS locked', [self::LOCK_KEY]);
                if (! $row->locked) {
                    throw Errors::conflict('INDEX_SYNC_BUSY', 'Há uma atualização de índices em andamento.');
                }

                return CalculationRuntime::withCalculationRuntime([
                    'signal' => $this->cancellation,
                    'assert' => static fn () => $lock->select('SELECT 1'),
                ], $fn);
            });
        } finally {
            Database::purge(self::LOCK_CONNECTION);
        }
    }

    /** @param list<string> $codes @return array{ok: bool, failed: list<string>} */
    protected function round(array $codes, string $trigger): array
    {
        $queue = array_values(array_unique(array_map(static fn ($c) => Sync::DERIVED_SOURCE[$c] ?? $c, $codes)));
        $failed = [];
        for ($n = 0; $n < count($queue); $n++) {
            $code = $queue[$n];
            if ($this->cancellation->aborted) {
                throw new RuntimeException('Worker interrompido');
            }
            $ok = $code === 'IPCA_E_SEED' ? Seed::seedIpcaE() : Sync::syncSeries($code, $trigger);
            if (! $ok) {
                $failed[] = $code;
            }
            if ($ok && $code !== 'IPCA_E_SEED') {
                foreach (Sync::syncableDependents($code) as $dependent) {
                    if (! in_array($dependent, $queue, true)) {
                        $queue[] = $dependent;
                    }
                }
            }
        }
        if ($this->cancellation->aborted) {
            throw new RuntimeException('Worker interrompido');
        }

        return ['ok' => $failed === [], 'failed' => $failed];
    }

    /** Um processo anterior pode ter parado entre criar o job e confirmar a série. */
    protected function markInterrupted(Carbon $now): void
    {
        IndexSyncJob::admin()->where('status', 'RUNNING')->update([
            'status' => 'FAILED',
            'finishedAt' => Dates::dbTimestamp($now),
            'error' => Sync::INTERRUPTED_MESSAGE,
        ]);
    }

    /** @return array<string, mixed>|null */
    protected function loadSchedule(): ?array
    {
        $saved = CalculationSyncState::admin()->find('schedule');
        $value = $saved?->value;

        return is_array($value) ? $value : null;
    }

    /** @param array<string, mixed> $state */
    protected function saveSchedule(array $state): void
    {
        $state['backfillRetry'] = Js::obj((array) ($state['backfillRetry'] ?? []));
        CalculationSyncState::upsertOne(['key' => 'schedule'], ['value' => $state], ['value' => $state], 'admin');
    }

    /** @return list<array{code: string, coveredThrough: mixed}> */
    protected function automaticIndexes(): array
    {
        return MonetaryIndex::admin()->where('autoSync', true)->get(['code', 'coveredThrough'])
            ->map(static fn ($r) => ['code' => $r->code, 'coveredThrough' => $r->coveredThrough])->values()->all();
    }

    protected function isSeedPending(): bool
    {
        return Seed::isIpcaESeedPending();
    }

    /** @return array{ok: bool, failed: list<string>} */
    public function tick(?Carbon $now = null): array
    {
        $now ??= Carbon::now();

        return $this->exclusive(function () use ($now) {
            $this->markInterrupted($now);
            $zoned = $now->copy()->setTimezone(Dates::APP_TIMEZONE);
            $day = $zoned->format('Y-m-d');
            $time = $zoned->format('H:i');
            $nowMs = (int) $now->getTimestampMs();
            $state = $this->loadSchedule();
            if ($state === null || ($state['day'] ?? null) !== $day) {
                $state = ['day' => $day, 'slots' => [], 'backfillRetry' => []];
            }
            $state['backfillRetry'] = (array) ($state['backfillRetry'] ?? []);
            $rows = $this->automaticIndexes();
            $pending = [];
            foreach ($rows as $r) {
                if (! $r['coveredThrough']) {
                    $pending[] = $r['code'];
                }
            }
            foreach (self::BACKFILL as $code) {
                if (($state['backfillRetry'][$code] ?? 0) > $nowMs) {
                    continue;
                }
                if ($code === 'IPCA_E_SEED' ? $this->isSeedPending() : in_array($code, $pending, true)) {
                    $result = $this->round([$code], 'BACKFILL');
                    if (! $result['ok']) {
                        $state['backfillRetry'][$code] = $nowMs + 600_000;
                    }
                    $this->saveSchedule($state);

                    return $result;
                }
            }
            $slots = $state['slots'] ?? [];
            $due = array_values(array_filter(['06:00', '09:30', '18:00'], static fn ($s) => strcmp($s, $time) <= 0 && ! in_array($s, $slots, true)));
            $automatic = array_values(array_filter(array_column($rows, 'code'), static fn ($c) => in_array($c, Sync::SYNCABLE_CODES, true)));
            if ($due !== []) {
                $result = $this->round(
                    in_array('06:00', $due, true) ? $automatic : array_values(array_filter($automatic, static fn ($c) => in_array($c, ['CDI_DIARIO', 'SELIC_DIARIA'], true))),
                    'SCHEDULE',
                );
                $state['slots'] = array_merge($slots, $due);
                $state['failed'] = array_values(array_unique(array_merge($state['failed'] ?? [], $result['failed'])));
                $state['retryAt'] = $nowMs + 1800000;
                $state['retryCount'] = 0;
                $this->saveSchedule($state);

                return $result;
            }
            if (($state['failed'] ?? []) !== [] && ($state['retryCount'] ?? 0) < 3 && $nowMs >= ($state['retryAt'] ?? INF)) {
                $result = $this->round($state['failed'], 'SCHEDULE');
                $state['failed'] = $result['failed'];
                $state['retryCount'] = ($state['retryCount'] ?? 0) + 1;
                $state['retryAt'] = $nowMs + 1800000 * 2 ** $state['retryCount'];
                $this->saveSchedule($state);

                return $result;
            }

            return ['ok' => true, 'failed' => []];
        });
    }

    /** @return array{jobId: string} */
    public function request(?string $code = null): array
    {
        if (Js::truthy($code) && ! in_array(Sync::DERIVED_SOURCE[$code] ?? $code, Sync::SYNCABLE_CODES, true)) {
            throw Errors::field('code', 'Esta série não possui sincronização automática.');
        }
        $job = $this->jobs->enqueue('calculations.indices.sync', $code === null ? [] : ['code' => $code], ['attempts' => 2880, 'backoff' => ['type' => 'fixed', 'delay' => 30000]]);
        $this->audit->log(['action' => 'calculation.indices.request', 'after' => ['code' => $code ?? 'ALL', 'jobId' => $job['id']], 'tenantId' => null]);

        return ['jobId' => $job['id']];
    }

    /** @return array{items: list<array<string, mixed>>} */
    public function list(): array
    {
        $rows = MonetaryIndex::admin()->where('code', '!=', 'NONE')->with('source')->orderBy('label')->get();

        return ['items' => $rows->map(static function (MonetaryIndex $r) {
            $derived = Sync::DERIVED_SOURCE[$r->code] ?? null;

            return $r->toArray() + [
                'derivedFrom' => $derived,
                'lastJob' => IndexSyncJob::admin()->where('indexCode', $derived ?? $r->code)->orderByDesc('startedAt')->first(),
            ];
        })->values()->all()];
    }

    /** @return array<string, mixed> */
    public function history(?string $code = null, int $offset = 0): array
    {
        $where = IndexSyncJob::admin();
        if (Js::truthy($code)) {
            // A série derivada é atualizada dentro do job da série de origem, como em `list`.
            $where->whereIn('indexCode', array_filter([$code, Sync::DERIVED_SOURCE[$code] ?? null]));
        }
        $total = (clone $where)->count();
        $items = $where->orderByDesc('startedAt')->orderByDesc('id')->offset($offset)->limit(25)->get();

        return ['items' => $items->values()->all(), 'total' => $total, 'offset' => $offset, 'limit' => 25];
    }

    /** @return array{ok: bool} */
    public function manual(mixed $body): array
    {
        $parsed = Schemas::manualIndex()->safeParse($body ?? []);
        if (! $parsed['success']) {
            throw Errors::field('value', 'Informe competência e variação válidas (até quatro casas, entre -30 e 30).');
        }
        $competence = $parsed['data']['competence'];
        $value = $parsed['data']['value'];
        if (strcmp($competence, Carbon::now()->setTimezone(Dates::APP_TIMEZONE)->format('Y-m')) > 0) {
            throw Errors::field('competence', 'Não é permitido cadastrar índices futuros.');
        }

        return $this->exclusive(function () use ($competence, $value, $parsed) {
            $result = Sync::addManualIpcFipe($competence.'-01', $value);
            if (! $result['ok']) {
                throw Errors::field('competence', $result['lastCompetence'] === null
                    ? 'Aguarde a carga inicial do IPC-FIPE antes de cadastrar uma competência manual.'
                    : 'Cadastre o mês seguinte a '.substr($result['lastCompetence'], 0, 7).'.');
            }
            $this->audit->log(['action' => 'calculation.indices.manual', 'after' => $parsed['data'], 'tenantId' => null]);

            return $result;
        });
    }
}
