<?php

namespace App\Modules\Monitors;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Jobs\JobHandle;
use App\Core\Jobs\JobsService;
use App\Core\Services\AuditService;
use App\Core\Services\FeatureAccess;
use App\Core\Shared\Permissions;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Models\Court;
use App\Models\LawsuitMonitor;
use App\Models\Matter;
use App\Models\Membership;
use App\Models\ProcessMonitoring;
use App\Models\Tenant;
use App\Models\User;
use App\Modules\Activities\ActivityUtils;
use App\Modules\Alerts\AlertsService;
use App\Modules\Matters\CourtDataProvider;
use App\Modules\Matters\CourtDataUtils;
use App\Modules\Matters\CourtLink;
use App\Modules\Matters\MattersService;
use App\Modules\Monitors\Monitoring\MonitoringCollector;
use App\Modules\Monitors\Monitoring\MonitoringScheduler;
use App\Modules\Monitors\Monitoring\MovementAlerts;
use App\Modules\Monitors\Search\AutoImport;
use App\Modules\Monitors\Search\OabRerun;
use App\Modules\Monitors\Search\ResultImports;
use App\Modules\Monitors\Search\SearchPlanner;
use App\Modules\Monitors\Search\SearchQueries;
use App\Modules\SearchApi\SearchApiService;
use App\Modules\Tenants\PlanLimitsService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as Database;
use Illuminate\Support\Facades\Log;
use Throwable;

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
        $tenantId = Ctx::tenantId();
        $userId = Ctx::userId();
        $row = Db::adminTx(function () use ($input, $tenantId, $userId) {
            Db::admin()->select('SELECT id FROM "User" WHERE id = ? FOR UPDATE', [$userId]);
            $user = User::admin()->findOrFail($userId);
            if (! $user->welcomeOabPending) {
                $previous = LawsuitMonitor::admin()->where('tenantId', $tenantId)->where('createdById', $userId)->where('autoImport', true)->orderByDesc('createdAt')->first();
                if ($previous) {
                    return $previous;
                }
                throw Errors::conflict('WELCOME_COMPLETED', 'A etapa de boas-vindas já foi concluída. Faça outra busca em Buscar processos.');
            }
            $row = LawsuitMonitor::admin()->create([
                'tenantId' => $tenantId, 'createdById' => $userId, 'mode' => 'OAB_BATCH', 'modalityId' => 'djen.oab',
                'parameters' => ['numero' => $input['oabNumber'], 'uf' => $input['oabUf']],
                'oabNumber' => $input['oabNumber'], 'oabUf' => $input['oabUf'], 'status' => 'QUEUED', 'result' => [],
                'autoImport' => true, 'autoImportPending' => true,
            ]);
            User::admin()->where('id', $userId)->update(['welcomeOabPending' => false]);
            $this->audit->log(['action' => 'lawsuitMonitor.welcome', 'entity' => 'LawsuitMonitor', 'entityId' => $row->id, 'after' => $input]);

            return $row;
        });
        $this->attempt->enqueueSearch($row->id, $row->searchAttempt);

        return ['id' => $row->id];
    }

    /** A pessoa não tem OAB (ou não quer informar agora nem depois): o lembrete das boas-vindas não volta. */
    public function declineWelcomeOab(): void
    {
        $userId = Ctx::userId();
        if (User::admin()->where('id', $userId)->where('welcomeOabPending', true)->update(['welcomeOabPending' => false]) > 0) {
            $this->audit->log(['action' => 'user.welcomeOab.decline', 'entity' => 'User', 'entityId' => $userId]);
        }
    }

    /** Mescla sob lock para preservar os IDs importados por outro worker e manter índices estáveis. */
    private function persistSearchResults(string $id, int $attempt, array $incoming, bool $finished = false): ?LawsuitMonitor
    {
        return Db::tx(function () use ($id, $attempt, $incoming, $finished) {
            $tenantId = Ctx::tenantId();
            $this->locks->lockRow('LawsuitMonitor', $id, $tenantId);
            $row = LawsuitMonitor::query()->where('id', $id)->where('tenantId', $tenantId)->where('searchAttempt', $attempt)->whereNull('pausedAt')->where('status', 'RUNNING')->first();
            if (! $row) {
                return null;
            }
            $results = CourtLink::monitorResults($row->result);
            $indexes = [];
            foreach ($results as $index => $item) {
                $indexes[$item['cnjNumber']] = $index;
            }
            foreach ($incoming as $item) {
                $index = $indexes[$item['cnjNumber']] ?? null;
                if ($index === null) {
                    $indexes[$item['cnjNumber']] = count($results);
                    $results[] = $item;
                } else {
                    $previous = $results[$index];
                    $merged = array_merge($previous, $item);
                    unset($merged['importedMatterId'], $merged['importError']);
                    foreach (['importedMatterId', 'importError'] as $kept) {
                        if (array_key_exists($kept, $previous)) {
                            $merged[$kept] = $previous[$kept];
                        }
                    }
                    $results[$index] = $merged;
                }
            }
            $remaining = false;
            $allImported = true;
            $anyImported = false;
            foreach ($results as $item) {
                $imported = Js::truthy($item['importedMatterId'] ?? null);
                $anyImported = $anyImported || $imported;
                // Processo parado há mais de dois anos (`stale`) não entra na importação automática.
                $allImported = $allImported && ($imported || Js::truthy($item['stale'] ?? null));
                $remaining = $remaining || AutoImport::awaitsImport($item);
            }
            $data = ['result' => $results];
            if ($finished) {
                $data += [
                    'status' => $results !== [] ? ($row->autoImport && $allImported && $anyImported ? 'LINKED' : 'FOUND') : 'NOT_FOUND',
                    'autoImportPending' => $row->autoImport && $remaining, 'lastSyncAt' => Carbon::now(), 'finishedAt' => Carbon::now(), 'errorCode' => null, 'errorMessage' => null,
                ];
            }
            $row->update($data);

            return $row;
        });
    }

    /** @param list<string>|null $candidates */
    private function enqueueAutoImports(LawsuitMonitor $row, ?array $candidates = null): void
    {
        if (! LawsuitMonitor::query()->where('id', $row->id)->where('searchAttempt', $row->searchAttempt)->whereNull('pausedAt')->exists()) {
            return;
        }
        foreach (CourtLink::monitorResults($row->result) as $index => $item) {
            if (! AutoImport::awaitsImport($item) || ($candidates !== null && ! in_array($item['cnjNumber'], $candidates, true))) {
                continue;
            }
            try {
                $jobId = "monitor-auto-{$row->id}-{$row->searchAttempt}-$index";
                $existing = $this->jobs->find($jobId);
                if ($existing && in_array($existing['state'] ?? null, ['failed', 'completed'], true)) {
                    $this->jobs->forget($jobId);
                }
                $this->jobs->enqueue('monitors.auto-import', ['id' => $row->id, 'index' => $index, 'attempt' => $row->searchAttempt], [
                    'jobId' => $jobId, 'attempts' => 5, 'backoff' => ['type' => 'exponential', 'delay' => 10000],
                ]);
            } catch (Throwable) {
                Log::warning("Importação da busca {$row->id} aguarda recuperação da fila.");
            }
        }
    }

    public function recoverAutoImports(): mixed
    {
        // Escritório suspenso ou com teste vencido fica fora, com a pendência guardada para a reativação.
        $pending = static fn ($q) => $q->where('autoImport', true)->where('autoImportPending', true)->whereNull('pausedAt');
        $offices = LawsuitMonitor::admin()->where($pending)->distinct()->pluck('tenantId')->all();
        if ($offices === []) {
            return null;
        }
        $now = Carbon::now();
        $usable = Tenant::admin()->whereIn('id', $offices)->whereNull('deletedAt')->where(static function ($w) use ($now) {
            $w->where('status', 'ACTIVE')->orWhere(static fn ($t) => $t->where('status', 'TRIAL')->where(static fn ($e) => $e->whereNull('trialEndsAt')->orWhere('trialEndsAt', '>', $now)));
        })->pluck('id')->all();
        // Sem a função no plano, o job só seria pulado e recriado a cada minuto: a pendência espera a função voltar.
        $usable = array_values(array_filter($usable, static fn (string $id) => FeatureAccess::enabled('lawsuitSearch', $id)));
        $rows = LawsuitMonitor::admin()->where($pending)->whereIn('tenantId', $usable)->orderBy('updatedAt')->limit(100)->get();
        foreach ($rows as $row) {
            try {
                $creator = Js::truthy($row->createdById) ? Membership::admin()->where('tenantId', $row->tenantId)->where('userId', $row->createdById)->where('status', 'ACTIVE')->where('isCustomerPortal', false)
                    ->whereHas('user', static fn ($u) => $u->where('isActive', true))->first(['userId']) : null;
                // Sem quem criou, `runAsJobUser` recusaria o job: o cron o recriaria a cada minuto.
                if (! $creator) {
                    $this->closeAutoImport($row->id, $row->tenantId);

                    continue;
                }
                Ctx::runAsTenant($row->tenantId, function () use ($row) {
                    $this->enqueueAutoImports($row);
                    $this->settleAutoImport($row->id);
                }, ['userId' => $row->createdById]);
            } catch (Throwable $e) {
                Log::error("monitors.auto-import.recover {$row->id}: ".$e->getMessage());
            }
        }

        return null;
    }

    private function closeAutoImport(string $id, string $tenantId): void
    {
        Ctx::runAsTenant($tenantId, fn () => Db::tx(function () use ($id, $tenantId) {
            $this->locks->lockRow('LawsuitMonitor', $id, $tenantId);
            $row = LawsuitMonitor::query()->where('id', $id)->where('tenantId', $tenantId)->where('autoImport', true)->where('autoImportPending', true)->whereNull('pausedAt')->first();
            if (! $row) {
                return;
            }
            $results = CourtLink::monitorResults($row->result);
            foreach ($results as &$item) {
                if (AutoImport::awaitsImport($item)) {
                    $item['importError'] = 'Quem criou esta busca não tem mais acesso ao escritório.';
                }
            }
            unset($item);
            $row->update(['result' => $results, 'autoImportPending' => false]);
        }));
    }

    public function retryAutoImports(string $id): array
    {
        $row = Db::tx(function () use ($id) {
            $tenantId = Ctx::tenantId();
            $this->locks->lockRow('LawsuitMonitor', $id, $tenantId);
            $current = LawsuitMonitor::query()->where('id', $id)->where('tenantId', $tenantId)->where('autoImport', true)->where('createdById', Ctx::userId())->first();
            if (! $current) {
                throw Errors::notFound('Busca não encontrada.');
            }
            if ($current->pausedAt) {
                throw Errors::conflict('SEARCH_PAUSED', 'Retome a busca antes de adicionar os processos pendentes.');
            }
            $results = CourtLink::monitorResults($current->result);
            $missing = false;
            foreach ($results as &$item) {
                if (! Js::truthy($item['importedMatterId'] ?? null)) {
                    unset($item['importError']);
                    $missing = $missing || ! Js::truthy($item['stale'] ?? null);
                }
            }
            unset($item);
            $current->update(['result' => $results, 'autoImportPending' => $missing]);
            $this->audit->log(['action' => 'lawsuitMonitor.autoImport.retry', 'entity' => 'LawsuitMonitor', 'entityId' => $id], 'pgsql');

            return $current;
        });
        $this->enqueueAutoImports($row);

        return ['queued' => true];
    }

    private function settleAutoImport(string $id): void
    {
        Db::tx(function () use ($id) {
            $tenantId = Ctx::tenantId();
            $this->locks->lockRow('LawsuitMonitor', $id, $tenantId);
            $row = LawsuitMonitor::query()->where('id', $id)->where('tenantId', $tenantId)->where('autoImport', true)->whereNull('pausedAt')->first();
            if (! $row) {
                return;
            }
            $results = CourtLink::monitorResults($row->result);
            $pending = SearchAttempt::isPending($row->status) || AutoImport::hasOpen($results);
            $row->update(['autoImportPending' => $pending]);
            AutoImport::importSettled($tenantId, $results, $pending);
        });
    }

    public function jobAutoImport(array $data, JobHandle $job): mixed
    {
        return $this->matters->runAsJobUser($data, $job, fn () => $this->runAutoImport($data, $job));
    }

    private function runAutoImport(array $data, JobHandle $job): array
    {
        if (! FeatureAccess::enabled('lawsuitSearch', Ctx::tenantId())) {
            return ['skipped' => true];
        }

        $attempt = $data['attempt'] ?? 0;
        $row = LawsuitMonitor::query()->where('id', $data['id'])->where('autoImport', true)->whereNull('pausedAt')->where('searchAttempt', $attempt)->first();
        if (! $row) {
            return ['skipped' => true];
        }
        $item = CourtLink::monitorResults($row->result)[$data['index']] ?? null;
        if (! $item || ! AutoImport::awaitsImport($item)) {
            return ['skipped' => true];
        }
        try {
            // Dentro do try: perda de permissão também precisa registrar `importError` e encerrar a pendência.
            if (! Permissions::can(Ctx::member(), 'records.create')) {
                throw Errors::forbidden();
            }

            return $this->imports->importResult($data['id'], $data['index'], false, true, $row->searchAttempt);
        } catch (Throwable $error) {
            if ($error instanceof AppError && $error->errorCode === 'MONITOR_ALREADY_IMPORTED') {
                return ['skipped' => true];
            }
            if (! $this->attempt->searchIsActive($row->id, $row->searchAttempt)) {
                return ['skipped' => true];
            }
            if ($job->attemptsMade + 1 < $job->maxAttempts) {
                throw $error;
            }
            Db::tx(function () use ($row, $data, $error) {
                $tenantId = Ctx::tenantId();
                $this->locks->lockRow('LawsuitMonitor', $row->id, $tenantId);
                $latest = LawsuitMonitor::query()->where('id', $row->id)->where('tenantId', $tenantId)->whereNull('pausedAt')->where('searchAttempt', $row->searchAttempt)->first();
                if (! $latest) {
                    return;
                }
                $results = CourtLink::monitorResults($latest->result);
                if (isset($results[$data['index']]) && ! Js::truthy($results[$data['index']]['importedMatterId'] ?? null)) {
                    $results[$data['index']]['importError'] = $error instanceof AppError ? $error->getMessage() : 'Não foi possível adicionar este processo.';
                }
                $latest->update(['result' => $results, 'autoImportPending' => SearchAttempt::isPending($latest->status) || AutoImport::hasOpen($results)]);
            });
            throw $error;
        }
    }

    public function create(array $b, ?string $key = null): array
    {
        return $this->planner->create($b, $key);
    }

    public function recoverSearches(): array
    {
        $rows = LawsuitMonitor::admin()->whereIn('status', SearchAttempt::PENDING)->whereNull('pausedAt')->where('updatedAt', '<', Carbon::now()->subMilliseconds(60000))
            ->orderBy('updatedAt')->limit(100)->get(['id', 'tenantId', 'searchAttempt', 'createdById']);
        foreach ($rows as $row) {
            Ctx::runAsTenant($row->tenantId, function () use ($row) {
                try {
                    $job = $this->jobs->status("monitor-search-{$row->id}-{$row->searchAttempt}");
                    if ($job && in_array($job['state'], ['failed', 'completed'], true)) {
                        LawsuitMonitor::query()->where('id', $row->id)->where('searchAttempt', $row->searchAttempt)->whereNull('pausedAt')->whereIn('status', SearchAttempt::PENDING)->update([
                            'status' => 'FAILED', 'creditsUsed' => 0, 'errorCode' => 'SEARCH_INTERRUPTED',
                            'errorMessage' => 'A consulta foi interrompida. Tente novamente para retomar o acompanhamento.', 'finishedAt' => Carbon::now(),
                        ]);
                    } else {
                        $this->attempt->enqueueSearch($row->id, $row->searchAttempt);
                    }
                } catch (Throwable) {
                    Log::warning("Recuperação da busca {$row->id} aguarda a fila.");
                }
            }, $row->createdById ? ['userId' => $row->createdById] : []);
        }

        return ['pending' => $rows->count()];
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
                $this->enqueueAutoImports($row);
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
        return $this->runSearch($data['id'], $data['attempt'] ?? 0, $job);
    }

    public function runSearch(string $id, int $attempt, ?JobHandle $job = null): array
    {
        if (! FeatureAccess::enabled('lawsuitSearch', Ctx::tenantId())) {
            return ['skipped' => true];
        }

        $active = static fn ($q) => $q->where('id', $id)->where('searchAttempt', $attempt)->whereNull('pausedAt');
        $row = LawsuitMonitor::query()->where($active)->whereIn('status', SearchAttempt::PENDING)->first();
        if (! $row) {
            return ['skipped' => true];
        }
        if (! LawsuitMonitor::query()->where($active)->whereIn('status', SearchAttempt::PENDING)->update(['status' => 'RUNNING', 'startedAt' => $row->startedAt ?? Carbon::now()])) {
            return ['skipped' => true];
        }
        $stopped = static fn () => Errors::conflict('SEARCH_STOPPED', 'A execução desta busca foi pausada ou removida.');
        $options = [
            'selectedSource' => $row->mode === 'COURT_SELECTION',
            'modalityId' => $row->modalityId,
            'parameters' => Js::obj($row->parameters ?? []),
            'idempotencyKey' => "orvya:monitor:$id:$attempt",
            'resumeSearchId' => $row->providerSearchId,
            'assertActive' => $this->attempt->activeCheck($id, $attempt),
            'onResults' => function (array $items) use ($id, $attempt, $row, $stopped) {
                $eligible = $row->autoImport ? array_values(array_filter($items, static fn ($item) => CourtDataUtils::hasRegistrablePoles($item['parties'] ?? []))) : $items;
                $saved = $this->persistSearchResults($id, $attempt, $eligible);
                if (! $saved) {
                    throw $stopped();
                }
                if ($row->autoImport) {
                    $this->enqueueAutoImports($saved, array_map(static fn ($item) => $item['cnjNumber'], $items));
                }
            },
            'onAccepted' => function (string $searchId) use ($active, $stopped) {
                if (! LawsuitMonitor::query()->where($active)->where('status', 'RUNNING')->update(['providerSearchId' => $searchId])) {
                    throw $stopped();
                }
            },
        ];
        try {
            $court = Js::truthy($row->courtId) ? Court::admin()->find($row->courtId) : null;
            if (Js::truthy($row->cnjNumber)) {
                $found = $this->court->searchByCnj($row->cnjNumber, $court?->code, $options);
                if ($found && preg_match('/^\d{20}$/D', $row->cnjNumber) && Validators::onlyDigits($found['cnjNumber']) !== $row->cnjNumber) {
                    throw Errors::upstream('A fonte devolveu outro processo. A consulta será retomada.');
                }
                $result = $found ? [$found] : [];
            } else {
                $result = $this->court->searchByOab($row->oabNumber, $row->oabUf, $court?->code, null, $options);
            }
        } catch (Throwable $error) {
            if (! $this->attempt->searchIsActive($id, $attempt)) {
                return ['skipped' => true];
            }
            $appError = $error instanceof AppError ? $error : null;
            $terminal = ! empty($appError?->details['terminal']);
            $transient = ! $appError || (! $terminal && in_array($appError->errorCode, ['UPSTREAM_ERROR', 'RATE_LIMITED'], true));
            if ($transient && ($job?->attemptsMade ?? 0) + 1 < ($job?->maxAttempts ?? 1)) {
                throw $error;
            }
            $failure = $appError ?? Errors::upstream('Não foi possível concluir a busca. Tente novamente.');
            $code = is_string($failure->details['code'] ?? null) ? $failure->details['code'] : $failure->errorCode;
            $failed = LawsuitMonitor::query()->where($active)->where('status', 'RUNNING')->update([
                'status' => 'FAILED', 'creditsUsed' => 0, 'errorCode' => $terminal ? "TERMINAL_$code" : $code, 'errorMessage' => $failure->getMessage(), 'finishedAt' => Carbon::now(),
            ]);
            if ($row->autoImport) {
                $this->settleAutoImport($id);
            }
            if ($failed) {
                $this->notifyFinished($row, 'Busca de processos não concluída', $failure->getMessage());
            }

            return $failed ? ['status' => 'FAILED'] : ['skipped' => true];
        }
        $eligible = $row->autoImport ? array_values(array_filter($result, static fn ($item) => CourtDataUtils::hasRegistrablePoles($item['parties'] ?? []))) : $result;
        $saved = $this->persistSearchResults($id, $attempt, $eligible, true);
        if ($saved?->autoImport) {
            $this->enqueueAutoImports($saved);
        }
        if ($saved) {
            $count = count(CourtLink::monitorResults($saved->result));
            $this->notifyFinished($row, 'Busca de processos concluída', $saved->autoImport ? 'Os processos elegíveis estão sendo adicionados ao escritório e monitorados até o limite do plano.' : ($count ? "$count processo(s) encontrado(s)." : 'Nenhum processo encontrado.'));

            return ['status' => $saved->status, 'count' => $count];
        }

        return ['skipped' => true];
    }

    private function notifyFinished(LawsuitMonitor $row, string $title, string $body): void
    {
        if (! Js::truthy($row->createdById)) {
            return;
        }
        try {
            $this->alerts->notify($row->createdById, ['tenantId' => $row->tenantId, 'category' => 'LAWSUIT', 'title' => $title, 'body' => $body, 'link' => Schemas::lawsuitSearchResultsPath($row->id, $row->mode)]);
        } catch (Throwable) {
            Log::warning("Não foi possível notificar a conclusão da busca {$row->id}.");
        }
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
