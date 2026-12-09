<?php

namespace App\Modules\Monitors;

use App\Core\Jobs\JobHandle;
use App\Core\Jobs\JobsService;
use App\Core\Services\AuditService;
use App\Modules\Alerts\AlertsService;
use App\Modules\Matters\CourtDataProvider;
use App\Modules\Matters\MattersService;
use App\Modules\Monitors\Monitoring\MonitoringCollector;
use App\Modules\Monitors\Monitoring\MonitoringScheduler;
use App\Modules\Monitors\Monitoring\MovementAlerts;
use App\Modules\Monitors\Search\AutoImport;
use App\Modules\Monitors\Search\OabRerun;
use App\Modules\Monitors\Search\ResultImports;
use App\Modules\Monitors\Search\SearchLifecycle;
use App\Modules\Monitors\Search\SearchPlanner;
use App\Modules\Monitors\Search\SearchQueries;
use App\Modules\Monitors\Search\SearchRunner;
use App\Modules\SearchApi\SearchApiService;
use App\Modules\Tenants\PlanLimitsService;
use Illuminate\Support\Carbon;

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
        private SearchLifecycle $lifecycle,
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
        return $this->lifecycle->retry($id);
    }

    public function pause(string $id): array
    {
        return $this->lifecycle->pause($id);
    }

    public function resume(string $id): array
    {
        return $this->lifecycle->resume($id);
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
        $this->lifecycle->remove($id);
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
