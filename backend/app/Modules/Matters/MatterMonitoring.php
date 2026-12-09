<?php

namespace App\Modules\Matters;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Support\Js;
use App\Models\Matter;
use App\Models\MatterInstance;
use App\Models\Movement;
use App\Modules\Tenants\PlanLimitsService;

/** Vínculo do processo com o tribunal: liga e desliga o monitoramento e sincroniza os andamentos. */
class MatterMonitoring
{
    public function __construct(
        private AuditService $audit,
        private PlanLimitsService $limits,
        private CourtDataProvider $court,
        private MatterAccess $access,
        private MatterDetail $details,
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
