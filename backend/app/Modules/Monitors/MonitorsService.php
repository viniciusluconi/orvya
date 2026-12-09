<?php

namespace App\Modules\Monitors;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Jobs\JobHandle;
use App\Core\Jobs\JobsService;
use App\Core\Services\AuditService;
use App\Core\Shared\Permissions;
use App\Models\LawsuitMonitor;
use App\Models\Matter;
use App\Models\ProcessMonitoring;
use App\Modules\Activities\ActivityUtils;
use App\Modules\Alerts\AlertsService;
use App\Modules\Matters\CourtDataProvider;
use App\Modules\Matters\MattersService;
use App\Modules\Monitors\Monitoring\MonitoringCollector;
use App\Modules\Monitors\Monitoring\MonitoringScheduler;
use App\Modules\Monitors\Monitoring\MovementAlerts;
use App\Modules\Monitors\Search\AutoImport;
use App\Modules\Monitors\Search\OabRerun;
use App\Modules\Monitors\Search\ResultImports;
use App\Modules\Monitors\Search\SearchPlanner;
use App\Modules\Monitors\Search\SearchQueries;
use App\Modules\Monitors\Search\SearchRunner;
use App\Modules\SearchApi\SearchApiService;
use App\Modules\Tenants\PlanLimitsService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as Database;

/**
 * Busca automática de processos (monitors.service.ts): pesquisas não consomem vagas de monitoramento;
 * os resultados podem ser importados como processos monitorados.
 */
class MonitorsService
{
    public const IMPORT_JOB = ResultImports::IMPORT_JOB;

    /** `errorCode` da busca concluída cuja última releitura semanal por OAB falhou (a situação da busca não muda). */
    public const OAB_RERUN_FAILED = OabRerun::OAB_RERUN_FAILED;

    public function __construct(
        private AuditService $audit,
        private PlanLimitsService $limits,
        private AlertsService $alerts,
        private JobsService $jobs,
        private CourtDataProvider $court,
        private SearchApiService $searchApi,
        private MattersService $matters,
        private MonitorLocks $locks,
        private SearchAttempt $attempt,
        private MovementAlerts $movements,
        private SearchQueries $queries,
        private OabRerun $oabRerun,
        private SearchPlanner $planner,
        private MonitoringScheduler $scheduler,
        private MonitoringCollector $collector,
        private ResultImports $imports,
        private AutoImport $autoImport,
        private SearchRunner $runner,
    ) {}

    public function credits(): array
    {
        return $this->queries->credits();
    }

    public function list(array $q): array
    {
        return $this->queries->list($q);
    }

    public function detail(string $id, ?string $resultCursor = null, int|float|null $resultLimit = null): array
    {
        return $this->queries->detail($id, $resultCursor, $resultLimit);
    }

    public function welcomeOabStatus(): ?array
    {
        return $this->queries->welcomeOabStatus();
    }

    /** @param list<array<string, mixed>> $fresh @return list<array<string, mixed>> */
    public static function freshSinceKnown(array $fresh, Carbon $known): array
    {
        return MovementAlerts::freshSinceKnown($fresh, $known);
    }

    public function startWelcomeOab(array $input): array
    {
        return $this->autoImport->startWelcomeOab($input);
    }

    /** A pessoa não tem OAB (ou não quer informar agora nem depois): o lembrete das boas-vindas não volta. */
    public function declineWelcomeOab(): void
    {
        $this->autoImport->declineWelcomeOab();
    }

    public function recoverAutoImports(): mixed
    {
        return $this->autoImport->recoverAutoImports();
    }

    public function retryAutoImports(string $id): array
    {
        return $this->autoImport->retryAutoImports($id);
    }

    public function jobAutoImport(array $data, JobHandle $job): mixed
    {
        return $this->autoImport->jobAutoImport($data, $job);
    }

    public function create(array $b, ?string $key = null): array
    {
        return $this->planner->create($b, $key);
    }

    public function recoverSearches(): array
    {
        return $this->runner->recoverSearches();
    }

    public function retry(string $id): array
    {
        if (str_starts_with($id, 'monitoring:')) {
            return $this->retryMonitoring(substr($id, strlen('monitoring:')));
        }
        $row = LawsuitMonitor::query()->where('id', $id)->first();
        if (! $row) {
            throw Errors::notFound('Busca não encontrada.');
        }
        if (! Permissions::canDeleteRecord(Ctx::member(), ['createdById' => $row->createdById ?? ''])) {
            throw Errors::forbidden();
        }
        if ($row->pausedAt) {
            return $this->resume($id);
        }
        if (SearchAttempt::isPending($row->status)) {
            return $this->queries->detail($id);
        }
        if ($row->status !== 'FAILED') {
            throw Errors::conflict('SEARCH_ALREADY_FINISHED', 'Esta busca já foi concluída.');
        }
        $next = Db::tx(function () use ($id, $row) {
            $changed = LawsuitMonitor::query()->where('id', $id)->where('tenantId', $row->tenantId)->where('status', 'FAILED')->where('searchAttempt', $row->searchAttempt)->whereNull('pausedAt')->update([
                'status' => 'QUEUED', 'creditsUsed' => 0, 'searchAttempt' => Database::raw('"searchAttempt" + 1'),
                'providerSearchId' => in_array($row->errorCode ?? '', ['UPSTREAM_ERROR', 'TIMEOUT', 'NETWORK_ERROR', 'RATE_LIMITED', 'SEARCH_INTERRUPTED'], true) ? $row->providerSearchId : null,
                'startedAt' => null, 'finishedAt' => null, 'errorCode' => null, 'errorMessage' => null,
            ]);
            if (! $changed) {
                throw Errors::conflict('SEARCH_ALREADY_RETRIED', 'Esta busca já está sendo repetida.');
            }

            return LawsuitMonitor::query()->where('id', $id)->where('tenantId', $row->tenantId)->firstOrFail();
        });
        $this->attempt->enqueueSearch($next->id, $next->searchAttempt);

        return $this->queries->detail($id);
    }

    private function lockSearch(string $id): LawsuitMonitor
    {
        $tenantId = Ctx::tenantId();
        $this->locks->lockRow('LawsuitMonitor', $id, $tenantId);
        $row = LawsuitMonitor::query()->where('id', $id)->where('tenantId', $tenantId)->first();
        if (! $row) {
            throw Errors::notFound('Busca não encontrada.');
        }
        if (! Permissions::canDeleteRecord(Ctx::member(), ['createdById' => $row->createdById ?? ''])) {
            throw Errors::forbidden();
        }

        return $row;
    }

    public function pause(string $id): array
    {
        Db::tx(function () use ($id) {
            $row = $this->lockSearch($id);
            if ($row->pausedAt) {
                return;
            }
            if (! SearchAttempt::isPending($row->status) && ! $row->autoImportPending) {
                throw Errors::conflict('SEARCH_ALREADY_FINISHED', 'Esta busca já foi concluída.');
            }
            LawsuitMonitor::query()->where('id', $id)->update(['pausedAt' => Carbon::now(), 'searchAttempt' => Database::raw('"searchAttempt" + 1')]);
            $this->audit->log(['action' => 'lawsuitMonitor.pause', 'entity' => 'LawsuitMonitor', 'entityId' => $id], 'pgsql');
        });

        return $this->queries->detail($id);
    }

    public function resume(string $id): array
    {
        $row = Db::tx(function () use ($id) {
            $current = $this->lockSearch($id);
            if (! $current->pausedAt) {
                return null;
            }
            $data = ['pausedAt' => null];
            if (SearchAttempt::isPending($current->status)) {
                $data += ['status' => 'QUEUED', 'startedAt' => null, 'finishedAt' => null];
            }
            $current->update($data);
            $this->audit->log(['action' => 'lawsuitMonitor.resume', 'entity' => 'LawsuitMonitor', 'entityId' => $id], 'pgsql');

            return $current;
        });
        if ($row) {
            if (SearchAttempt::isPending($row->status)) {
                $this->attempt->enqueueSearch($row->id, $row->searchAttempt);
            }
            if ($row->autoImportPending) {
                $this->autoImport->enqueueAutoImports($row);
            }
        }

        return $this->queries->detail($id);
    }

    private function retryMonitoring(string $id): array
    {
        $tenantId = Ctx::tenantId();
        $this->limits->monitoringQuota();
        $row = ProcessMonitoring::query()->where('id', $id)->where('requested', true)->with('targets')->first();
        if (! $row) {
            throw Errors::notFound('Vínculo de monitoramento não encontrado.');
        }
        $visible = Matter::query()->whereIn('id', $row->targets->pluck('matterId')->all())->whereNull('deletedAt')->where(ActivityUtils::visibleMatterWhere(Ctx::member()))->get(['id', 'createdById', 'responsibleId']);
        if ($visible->isEmpty()) {
            throw Errors::notFound('Vínculo de monitoramento não encontrado.');
        }
        if (! $visible->contains(static fn ($matter) => Permissions::canEditRecord(Ctx::member(), $matter))) {
            throw Errors::forbidden();
        }
        if ($row->suspended) {
            throw Errors::planLimit('O monitoramento está suspenso pela cota. Libere uma vaga antes de tentar novamente.');
        }
        if ($row->signalAt && (! $row->lastCompleteAt || $row->signalAt->gt($row->lastCompleteAt))) {
            return $this->queries->detail('monitoring:'.$id);
        }
        $now = Carbon::now();
        Db::tx(function () use ($id, $tenantId, $row, $now) {
            $this->locks->advisoryLock($tenantId.':monitoring-quota');
            $changed = ProcessMonitoring::query()->where('id', $id)->where('tenantId', $tenantId)->where('requested', true)->where('suspended', false)->where('generation', $row->generation)->where('signalAt', $row->signalAt)
                ->update(['generation' => Database::raw('"generation" + 1'), 'signalAt' => $now, 'nextAttemptAt' => $now]);
            if (! $changed) {
                throw Errors::conflict('MONITORING_CHANGED', 'O monitoramento foi alterado. Atualize a lista e tente novamente.');
            }
            $this->audit->log(['action' => 'monitoring.retry', 'entity' => 'ProcessMonitoring', 'entityId' => $id], 'pgsql');
        });

        return $this->queries->detail('monitoring:'.$id);
    }

    public function jobSearch(array $data, JobHandle $job): array
    {
        return $this->runner->jobSearch($data, $job);
    }

    public function runSearch(string $id, int $attempt, ?JobHandle $job = null): array
    {
        return $this->runner->runSearch($id, $attempt, $job);
    }

    public function importResult(string $id, int $resultIndex, bool $monitor = false, bool $automatic = false, ?int $expectedAttempt = null): array
    {
        return $this->imports->importResult($id, $resultIndex, $monitor, $automatic, $expectedAttempt);
    }

    public function enqueueImportBatch(string $id, array $b): array
    {
        return $this->imports->enqueueImportBatch($id, $b);
    }

    public function jobImportBatch(array $data, JobHandle $job): mixed
    {
        return $this->imports->jobImportBatch($data, $job);
    }

    public function remove(string $id): void
    {
        if (str_starts_with($id, 'monitoring:')) {
            throw Errors::rule('MONITORING_SEPARATE', 'Desative o monitoramento no cadastro do processo.');
        }
        Db::tx(function () use ($id) {
            $mon = $this->lockSearch($id);
            LawsuitMonitor::query()->where('id', $id)->where('tenantId', Ctx::tenantId())->delete();
            $this->audit->log(['action' => 'lawsuitMonitor.delete', 'entity' => 'LawsuitMonitor', 'entityId' => $id, 'before' => $mon->toArray()], 'pgsql');
        });
    }

    /** Rodada operacional durável. Não reativa suspensos nem invalida uma coleta em andamento. */
    public function requestMonitoringRound(?string $tenantId = null, bool $apply = false): array
    {
        return $this->scheduler->requestMonitoringRound($tenantId, $apply);
    }

    public function cronSync(): array
    {
        return $this->scheduler->cronSync();
    }

    /** Uma coleta por CNJ e escritório, independente do histórico de pesquisas. */
    public function syncAll(?string $tenantFilter = null): array
    {
        return $this->scheduler->syncAll($tenantFilter);
    }

    public function jobCollect(array $data): array
    {
        return $this->collector->jobCollect($data);
    }

    /** Recuperação (CLI monitoring:recover-alerts): avisa andamentos automáticos que ficaram sem alerta. Repetir não duplica. */
    public function recoverMovementAlerts(Carbon $createdFrom, Carbon $createdTo, Carbon $occurredSince, bool $apply): array
    {
        return $this->movements->recoverMovementAlerts($createdFrom, $createdTo, $occurredSince, $apply);
    }

    public function rerunOab(): array
    {
        return $this->oabRerun->rerunOab();
    }
}
