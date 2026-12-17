<?php

namespace App\Modules\Matters;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Jobs\JobsService;
use App\Core\Services\FeatureAccess;
use App\Core\Services\AuditService;
use App\Core\Support\Js;
use App\Models\Matter;
use App\Models\MatterInstance;
use App\Models\MonitoringTarget;
use App\Models\Movement;
use App\Models\ProcessMonitoring;
use App\Modules\Tenants\PlanLimitsService;
use Illuminate\Support\Carbon;

/** Vínculo do processo com o tribunal: liga e desliga o monitoramento e sincroniza os andamentos. */
class MatterMonitoring
{
    public function __construct(
        private AuditService $audit,
        private PlanLimitsService $limits,
        private CourtDataProvider $court,
        private MatterAccess $access,
        private MatterDetail $details,
        private JobsService $jobs,
    ) {}

    public function monitorInstance(string $id, string $instanceId, bool $enabled): array
    {
        $matter = $this->access->getEditable($id);
        $instance = MatterInstance::query()->where('id', $instanceId)->where('matterId', $id)->first();
        if (! $instance) {
            throw Errors::notFound('Instância não encontrada.');
        }
        if ($enabled && $matter->status !== 'ACTIVE') {
            throw Errors::rule('MONITORING_INELIGIBLE', 'Reabra o processo antes de ativar o monitoramento.');
        }
        if ($enabled && ! Js::truthy($instance->cnjNumber)) {
            throw Errors::field('cnjNumber', 'Informe o número CNJ para monitorar.');
        }
        Db::tx(function () use ($id, $instanceId, $enabled, $instance) {
            if ($enabled) {
                $this->limits->activateMonitoring(['matterId' => $id, 'instanceId' => $instanceId, 'cnjNumber' => $instance->cnjNumber]);
            } else {
                $this->limits->deactivateMonitoring($id, $instanceId);
            }
            $this->limits->reconcileMonitoring(Ctx::tenantId());
            $this->audit->log(['action' => $enabled ? 'matter.instance.monitor' : 'matter.instance.unmonitor', 'entity' => 'Matter', 'entityId' => $id, 'after' => ['instanceId' => $instanceId]], 'pgsql');
        });

        return MatterInstance::query()->where('id', $instanceId)->where('matterId', $id)->firstOrFail()->toArray() + ['quota' => $this->limits->monitoringQuota()];
    }

    /** Ativa o acompanhamento; a primeira coleta é feita pelo worker, sem alerta da carga inicial. */
    public function linkCourt(string $id): array
    {
        $matter = $this->access->getEditable($id);
        if ($matter->status !== 'ACTIVE') {
            throw Errors::rule('MONITORING_INELIGIBLE', 'Reabra o processo antes de ativar o monitoramento.');
        }
        if ($matter->type !== 'LAWSUIT' || ! Js::truthy($matter->cnjNumber)) {
            throw Errors::rule('MATTER_WITHOUT_CNJ', 'Informe o número CNJ para monitorar.');
        }
        Db::tx(function () use ($id, $matter) {
            $this->limits->activateMonitoring(['matterId' => $id, 'cnjNumber' => $matter->cnjNumber]);
            $this->limits->reconcileMonitoring(Ctx::tenantId());
            $this->audit->log(['action' => 'matter.link_court', 'entity' => 'Matter', 'entityId' => $id], 'pgsql');
        });

        return $this->details->get($id) + ['quota' => $this->limits->monitoringQuota()];
    }

    /**
     * Sincroniza agora com o tribunal: antecipa a coleta do monitoramento (andamentos, partes com CPF/CNPJ e
     * valor da causa) do processo e das instâncias monitoradas. A coleta roda no worker, com os mesmos limites
     * diários de tribunal e processo da rodada normal.
     */
    public function syncCourt(string $id): array
    {
        $matter = $this->access->getEditable($id);
        if ($matter->type !== 'LAWSUIT' || ! Js::truthy($matter->cnjNumber)) {
            throw Errors::rule('MATTER_WITHOUT_CNJ', 'Informe o número CNJ para sincronizar com o tribunal.');
        }
        if ($matter->status !== 'ACTIVE') {
            throw Errors::rule('MONITORING_INELIGIBLE', 'Reabra o processo antes de sincronizar com o tribunal.');
        }
        $tenantId = Ctx::tenantId();
        if (! FeatureAccess::enabled('lawsuitSearch', $tenantId)) {
            throw Errors::rule('MONITORING_INELIGIBLE', 'O monitoramento de processos não está disponível neste escritório.');
        }
        $ids = MonitoringTarget::query()->where('tenantId', $tenantId)->where('matterId', $id)->distinct()->pluck('monitoringId')->all();
        $rows = $ids === [] ? collect() : ProcessMonitoring::query()->whereIn('id', $ids)->where('requested', true)->where('suspended', false)->get(['id']);
        if ($rows->isEmpty()) {
            throw Errors::rule('MONITORING_REQUIRED', 'Ative o monitoramento do processo para sincronizar com o tribunal.');
        }
        $active = [];
        foreach ($this->jobs->records('active') as $job) {
            if (($job['name'] ?? null) === 'monitors.collect') {
                $active[$job['data']['id'] ?? ''] = true;
            }
        }
        $queued = 0;
        $running = 0;
        foreach ($rows as $row) {
            if (isset($active[$row->id])) {
                // Coleta em andamento: ela mesma traz o que houver de novo; antecipar aqui só seria descartado.
                $running++;

                continue;
            }
            $now = Carbon::now();
            ProcessMonitoring::query()->where('id', $row->id)->where('tenantId', $tenantId)->where('requested', true)->where('suspended', false)
                ->update(['signalAt' => $now, 'nextAttemptAt' => $now]);
            $this->jobs->enqueue('monitors.collect', ['id' => $row->id], ['jobId' => "monitor-collect-{$row->id}", 'attempts' => 1, 'removeOnComplete' => true, 'removeOnFail' => true]);
            $queued++;
        }
        $this->audit->log(['action' => 'matter.sync_court', 'entity' => 'Matter', 'entityId' => $id, 'after' => ['queued' => $queued, 'running' => $running]], 'pgsql');

        return ['queued' => $queued, 'running' => $running];
    }

    public function unlinkCourt(string $id): array
    {
        $this->access->getEditable($id);
        Db::tx(function () use ($id) {
            $tenantId = Ctx::tenantId();
            $this->limits->deactivateMonitoring($id);
            MatterInstance::query()->where('tenantId', $tenantId)->where('matterId', $id)->update(['isMonitored' => false]);
            Matter::query()->where('id', $id)->where('tenantId', $tenantId)->update(['isMonitored' => false, 'monitorStatus' => null, 'version' => MatterRows::bumpVersion()]);
            $this->audit->log(['action' => 'matter.unlink_court', 'entity' => 'Matter', 'entityId' => $id], 'pgsql');
        });

        return $this->details->get($id);
    }

    /** Importa andamentos do provedor (fonte AUTOMATIC), sem duplicar, e atualiza a última movimentação. */
    public function importMovements(string $matterId, string $cnj, ?string $courtCode, ?string $instanceId): int
    {
        $moves = $this->court->fetchMovements($cnj, $courtCode);
        $fresh = Db::tx(static fn () => AutomaticMovements::persistCourtMovements(Ctx::tenantId(), $matterId, $moves, $instanceId));

        return count($fresh);
    }

    public function refreshLastMovement(string $matterId): void
    {
        $last = Movement::query()->where('matterId', $matterId)->max('occurredAt');
        MatterRows::updateMatter($matterId, ['lastMovementAt' => $last]);
    }
}
