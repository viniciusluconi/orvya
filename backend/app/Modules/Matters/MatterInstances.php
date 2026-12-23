<?php

namespace App\Modules\Matters;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Models\Court;
use App\Models\MatterInstance;
use App\Models\MonitoringTarget;
use App\Modules\Tenants\PlanLimitsService;

/** Instâncias do processo: recursos e desdobramentos, consulta de origem no tribunal e instância corrente. */
class MatterInstances
{
    public function __construct(
        private AuditService $audit,
        private PlanLimitsService $limits,
        private CourtDataProvider $court,
        private MatterAccess $access,
        private MatterDetail $details,
        private MatterHistory $history,
    ) {}

    public function listInstances(string $id): array
    {
        $m = $this->access->getVisible($id);
        $rows = MatterInstance::query()->where('matterId', $id)->orderBy('createdAt')->get();
        $courts = $this->courtsByIds($rows->pluck('courtId')->all());

        return [
            'root' => ['id' => null, 'kind' => 'ROOT', 'instance' => $m->instance, 'status' => $m->status, 'isMonitored' => $m->isMonitored, 'monitorStatus' => $m->monitorStatus, 'cnjNumber' => $m->cnjNumber],
            'items' => $rows->map(static fn (MatterInstance $r) => $r->toArray() + ['court' => Js::truthy($r->courtId) ? ($courts[$r->courtId] ?? null) : null])->all(),
        ];
    }

    /** @param iterable<string|null> $ids @return array<string, array{id: string, code: string, name: string}> */
    public function courtsByIds(iterable $ids): array
    {
        $uniq = array_values(array_unique(array_filter([...$ids], Js::truthy(...))));
        $out = [];
        if ($uniq !== []) {
            foreach (Court::admin()->whereIn('id', $uniq)->get() as $court) {
                $out[$court->id] = ['id' => $court->id, 'code' => $court->code, 'name' => $court->name];
            }
        }

        return $out;
    }

    public function addInstance(string $id, array $b): array
    {
        $m = $this->access->getEditable($id);
        if ($m->type !== 'LAWSUIT') {
            throw Errors::rule('MATTER_NOT_LAWSUIT', 'Recursos e desdobramentos só podem ser adicionados a processos judiciais.');
        }
        if ($b['kind'] === 'APPEAL' && $b['instance'] === 'FIRST') {
            throw Errors::field('instance', 'Recursos devem ser de 2º Grau, Superior ou Supremo');
        }
        $court = Court::admin()->find($b['courtId']);
        if (! $court) {
            throw Errors::field('courtId', 'Tribunal inválido');
        }
        if (Js::truthy($b['parentId'] ?? null) && ! MatterInstance::query()->where('id', $b['parentId'])->where('matterId', $id)->exists()) {
            throw Errors::field('parentId', 'Instância de origem inválida');
        }
        $tenantId = Ctx::tenantId();
        $courtView = ['id' => $court->id, 'code' => $court->code, 'name' => $court->name];
        if ($b['mode'] === 'MANUAL') {
            $row = Db::tx(function () use ($id, $b, $tenantId) {
                $instance = MatterInstance::query()->create(['tenantId' => $tenantId, 'matterId' => $id, 'kind' => $b['kind'], 'parentId' => $b['parentId'], 'instance' => $b['instance'], 'courtId' => $b['courtId'], 'cnjNumber' => $b['cnjNumber'], 'status' => 'ACTIVE']);
                if ($b['monitor']) {
                    if (! Js::truthy($b['cnjNumber'])) {
                        throw Errors::field('cnjNumber', 'Informe o número CNJ para monitorar.');
                    }
                    $instance->isMonitored = $this->limits->activateMonitoring(['matterId' => $id, 'instanceId' => $instance->id, 'cnjNumber' => $b['cnjNumber']], true);
                    $this->limits->reconcileMonitoring($tenantId);
                }

                return $instance;
            });
            $this->audit->log(['action' => 'matter.instance.manual', 'entity' => 'Matter', 'entityId' => $id, 'after' => ['kind' => $b['kind'], 'instance' => $b['instance'], 'court' => $court->code]]);

            return $row->toArray() + ['court' => $courtView];
        }
        // Consultar o recurso não consome vaga; monitorar exige escolha explícita.
        $cnj = $b['searchType'] === 'CNJ' ? $b['cnjNumber'] : $m->cnjNumber;
        if (! Js::truthy($cnj)) {
            throw Errors::field('searchType', 'O processo não possui número para pesquisa de origem');
        }
        $found = $this->court->searchByCnj($cnj, $court->code);
        if ($found && Validators::onlyDigits($found['cnjNumber'] ?? '') !== Validators::onlyDigits($cnj)) {
            throw Errors::upstream('A fonte devolveu outro processo. Tente novamente.');
        }
        $grade = $b['instance'] === 'SECOND' ? 'G2' : (in_array($b['instance'], ['SUPERIOR', 'SUPREME'], true) ? 'SUP' : 'G1');
        $moves = [];
        if ($found) {
            try {
                $moves = ($found['instance'] ?? null) === $b['instance'] && Js::truthy($found['provenance']['complete'] ?? null) && isset($found['movements'])
                    ? $found['movements']
                    : $this->court->fetchMovements($cnj, $court->code, null, ['grade' => $grade]);
            } catch (AppError $error) {
                // O processo existe, mas não nesta instância: entra como não encontrado, e não como falha da fonte.
                if (($error->details['code'] ?? null) !== 'GRADE_NOT_FOUND') {
                    throw $error;
                }
                $found = null;
            }
        }
        $result = Db::tx(function () use ($id, $b, $tenantId, $cnj, $found, $moves) {
            $inst = MatterInstance::query()->create(['tenantId' => $tenantId, 'matterId' => $id, 'kind' => $b['kind'], 'parentId' => $b['parentId'], 'instance' => $b['instance'], 'courtId' => $b['courtId'], 'cnjNumber' => Validators::onlyDigits($cnj), 'searchType' => $b['searchType'], 'status' => $found ? 'ACTIVE' : 'NOT_FOUND', 'isMonitored' => false]);
            if ($b['monitor']) {
                $monitored = $this->limits->activateMonitoring(['matterId' => $id, 'instanceId' => $inst->id, 'cnjNumber' => $cnj], true);
                $this->limits->reconcileMonitoring($tenantId);
                $inst->isMonitored = $monitored;
            }
            if ($moves !== []) {
                AutomaticMovements::persistCourtMovements($tenantId, $id, $moves, $inst->id);
            }
            if ($inst->isMonitored && $found && ! collect($moves)->contains(static fn ($movement) => Js::truthy($movement['provisional'] ?? null))) {
                MonitoringTarget::query()->where('tenantId', $tenantId)->where('matterId', $id)->where('instanceId', $inst->id)->update(['initialized' => true]);
            }

            return $inst;
        });
        $this->audit->log(['action' => 'matter.instance.auto', 'entity' => 'Matter', 'entityId' => $id, 'after' => ['kind' => $b['kind'], 'instance' => $b['instance'], 'court' => $court->code, 'found' => (bool) $found]]);

        return $result->toArray() + ['court' => $courtView, 'found' => (bool) $found];
    }

    public function setCurrentInstance(string $id, string $instance): array
    {
        $m = $this->access->getEditable($id);
        if ($m->type !== 'LAWSUIT') {
            throw Errors::rule('MATTER_NOT_LAWSUIT', 'Somente processos judiciais possuem instância.');
        }
        $this->history->record($id, static fn () => MatterRows::updateMatter($id, ['instance' => $instance, 'version' => MatterRows::bumpVersion()]));

        return $this->details->get($id);
    }
}
