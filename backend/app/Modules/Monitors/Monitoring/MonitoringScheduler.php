<?php

namespace App\Modules\Monitors\Monitoring;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Jobs\JobsService;
use App\Core\Services\AuditService;
use App\Core\Services\FeatureAccess;
use App\Core\Support\Js;
use App\Models\ProcessMonitoring;
use App\Models\Tenant;
use App\Modules\Monitors\MonitoringSchedule;
use App\Modules\Monitors\MonitorLocks;
use App\Modules\Tenants\PlanLimitsService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as Database;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Agendamento da coleta de andamentos: a rodada operacional que marca os vínculos prontos (e adia os que esbarraram na
 * cota do dia) e o cron que enfileira uma coleta por vínculo, intercalando escritórios para dividir a fila.
 */
class MonitoringScheduler
{
    public function __construct(
        private AuditService $audit,
        private PlanLimitsService $limits,
        private JobsService $jobs,
        private MonitorLocks $locks,
    ) {}

    /** Rodada operacional durável. Não reativa suspensos nem invalida uma coleta em andamento. */
    public function requestMonitoringRound(?string $tenantId = null, bool $apply = false): array
    {
        $now = Carbon::now();
        $resetAt = MonitoringSchedule::nextDayStart($now);
        $activeIds = [];
        foreach ($this->jobs->records('active') as $job) {
            if (($job['name'] ?? null) === 'monitors.collect') {
                $activeIds[$job['data']['id']] = true;
            }
        }
        $tenants = Tenant::admin()->when($tenantId, static fn ($q) => $q->where('id', $tenantId))->whereNull('deletedAt')->whereIn('status', ['ACTIVE', 'TRIAL'])->get(['id', 'status', 'trialEndsAt']);
        $result = ['offices' => 0, 'candidates' => 0, 'scheduled' => 0, 'quotaDeferred' => 0, 'alreadyPending' => 0, 'inFlight' => 0, 'queued' => 0, 'quotaResetsAt' => $resetAt->format('Y-m-d\TH:i:s.v\Z')];
        foreach ($tenants as $tenant) {
            if ($tenant->status === 'TRIAL' && $tenant->trialEndsAt && $tenant->trialEndsAt->lte($now)) {
                continue;
            }
            Ctx::runAsTenant($tenant->id, function () use ($tenant, $apply, $now, $resetAt, $activeIds, &$result) {
                if ($apply) {
                    if (! FeatureAccess::enabled('lawsuitSearch', $tenant->id)) {
                        return;
                    }
                    $this->limits->monitoringQuota($tenant->id);
                }
                $rows = ProcessMonitoring::query()->where('requested', true)->where('suspended', false)->get();
                if ($rows->isEmpty()) {
                    return;
                }
                $result['offices']++;
                $ready = [];
                $deferred = [];
                foreach ($rows as $row) {
                    if (isset($activeIds[$row->id])) {
                        $result['inFlight']++;

                        continue;
                    }
                    if (Js::truthy($row->lastError) && in_array($row->lastError, MonitoringSchedule::MONITORING_DAILY_DEFERRAL_MESSAGES, true) && $row->lastAttemptAt && MonitoringSchedule::dateKeyInTimezone($row->lastAttemptAt) === MonitoringSchedule::dateKeyInTimezone($now)) {
                        $deferred[] = $row->id;

                        continue;
                    }
                    if ($row->signalAt && (! $row->lastCompleteAt || $row->signalAt->gt($row->lastCompleteAt)) && $row->nextAttemptAt->lte($now)) {
                        $result['alreadyPending']++;

                        continue;
                    }
                    $ready[] = $row->id;
                }
                $result['candidates'] += count($ready);
                $result['quotaDeferred'] += count($deferred);
                if (! $apply) {
                    return;
                }
                Db::tx(function () use ($tenant, $ready, $deferred, $now, $resetAt, &$result) {
                    $this->locks->advisoryLock($tenant->id.':monitoring-quota');
                    // Não incrementa a geração: um worker que ganhou a corrida continua autorizado a finalizar.
                    $scheduled = $ready !== [] ? ProcessMonitoring::query()->where('tenantId', $tenant->id)->whereIn('id', $ready)->where('requested', true)->where('suspended', false)->update(['signalAt' => $now, 'nextAttemptAt' => $now]) : 0;
                    if ($deferred !== []) {
                        ProcessMonitoring::query()->where('tenantId', $tenant->id)->whereIn('id', $deferred)->where('requested', true)->where('suspended', false)->whereIn('lastError', MonitoringSchedule::MONITORING_DAILY_DEFERRAL_MESSAGES)->where('nextAttemptAt', '<', $resetAt)
                            ->update(['signalAt' => $now, 'nextAttemptAt' => $resetAt]);
                    }
                    $result['scheduled'] += $scheduled;
                    $this->audit->log(['action' => 'monitoring.round.request', 'entity' => 'Tenant', 'entityId' => $tenant->id, 'after' => ['scheduled' => $scheduled, 'quotaDeferred' => count($deferred), 'quotaResetsAt' => $resetAt->format('Y-m-d\TH:i:s.v\Z')]], 'pgsql');
                });
                $result['queued'] += $this->syncAll($tenant->id)['monitors'];
            });
        }

        return $result;
    }

    public function cronSync(): array
    {
        return $this->syncAll();
    }

    /** Uma coleta por CNJ e escritório, independente do histórico de pesquisas. */
    public function syncAll(?string $tenantFilter = null): array
    {
        $offices = ProcessMonitoring::admin()->where('requested', true)->when($tenantFilter, static fn ($q) => $q->where('tenantId', $tenantFilter))->distinct()->pluck('tenantId')->all();
        $tenants = Tenant::admin()->whereIn('id', $offices)->whereNull('deletedAt')->whereIn('status', ['ACTIVE', 'TRIAL'])->get(['id', 'status', 'trialEndsAt']);
        $batches = [];
        $monitors = 0;
        foreach ($tenants as $tenant) {
            if ($tenant->status === 'TRIAL' && $tenant->trialEndsAt && $tenant->trialEndsAt->lt(Carbon::now())) {
                continue;
            }
            try {
                Ctx::runAsTenant($tenant->id, function () use ($tenant, &$batches) {
                    if (! FeatureAccess::enabled('lawsuitSearch', $tenant->id)) {
                        return;
                    }
                    $this->limits->monitoringQuota($tenant->id);
                    // Fila justa: quem vem falhando (erro que não é adiamento, ou ativo há mais de um dia sem nunca
                    // concluir) entra depois dos saudáveis, para não gastar primeiro a cota do dia da carteira.
                    $deferrals = implode(',', array_map(static fn ($m) => Database::getPdo()->quote($m), MonitoringSchedule::MONITORING_DEFERRAL_MESSAGES));
                    $rows = ProcessMonitoring::query()->where('requested', true)->where('suspended', false)->where('nextAttemptAt', '<=', Carbon::now())
                        ->orderByRaw("CASE WHEN (\"lastError\" IS NOT NULL AND \"lastError\" NOT IN ($deferrals)) OR (\"lastCompleteAt\" IS NULL AND \"enabledAt\" < now() - interval '1 day') THEN 1 ELSE 0 END")
                        ->orderBy('nextAttemptAt')->orderBy('id')->limit(100)->pluck('id')->all();
                    $batches[] = ['tenantId' => $tenant->id, 'ids' => $rows];
                });
            } catch (Throwable) {
                Log::warning("Agendamento do escritório {$tenant->id} falhou; será retomado na próxima rodada.");
            }
        }
        // Intercala escritórios para uma carteira grande não ocupar sozinha toda a fila.
        for ($index = 0; $index < 100; $index++) {
            foreach ($batches as $batch) {
                $id = $batch['ids'][$index] ?? null;
                if ($id === null) {
                    continue;
                }
                Ctx::runAsTenant($batch['tenantId'], function () use ($id, &$monitors) {
                    // Identidade por vínculo: sinais e crons concorrentes não criam outra coleta ativa.
                    $this->jobs->enqueue('monitors.collect', ['id' => $id], ['jobId' => "monitor-collect-$id", 'attempts' => 1, 'removeOnComplete' => true, 'removeOnFail' => true]);
                    $monitors++;
                });
            }
        }

        return ['monitors' => $monitors, 'movementsAdded' => 0];
    }
}
