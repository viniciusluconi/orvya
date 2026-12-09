<?php

namespace App\Modules\Matters;

use App\Core\Context\MemberCtx;
use App\Core\Jobs\JobHandle;
use App\Core\Jobs\JobsService;
use App\Core\Services\AuditService;
use App\Core\Services\EventsService;
use App\Core\Shared\Matters;
use App\Core\Shared\Permissions;
use App\Models\Contact;
use App\Models\Matter;
use App\Models\Team;
use App\Modules\Alerts\PushService;
use App\Modules\Tenants\PlanLimitsService;
use Closure;

/** Processos: CRUD, lista com filtros e visibilidade, partes, instâncias, apensos, ações em lote e exclusão. */
class MattersService
{
    public const BULK_JOB = 'matters.bulk';

    public function __construct(
        private AuditService $audit,
        private JobsService $jobs,
        private EventsService $events,
        private PlanLimitsService $limits,
        private CourtDataProvider $court,
        private PushService $push,
        private MatterAccess $access,
        private MatterLookup $lookups,
        private MatterAlerts $alerts,
        private MatterDetail $details,
        private MatterList $lists,
        private MatterParties $parties,
        private MatterAttachments $attachments,
        private MatterInstances $instances,
        private MatterMonitoring $monitoring,
        private MatterRemoval $removals,
        private MatterWrites $writes,
        private MatterBulk $bulk,
    ) {}

    // ------------------------------------------------------------------ visibilidade e acesso

    /** Consulta a capa para preencher um rascunho, sem cadastrar partes ou ativar monitoramento. */
    public function lookup(array $input): array
    {
        return $this->lookups->lookup($input);
    }

    /** Cláusula de visibilidade equivalente a `Permissions::canViewMatter` (PUBLIC / PRIVATE / TEAM). */
    public function visibilityWhere(?MemberCtx $m = null): Closure
    {
        return $this->access->visibilityWhere($m);
    }

    /** Processo visível ao usuário (outro escritório, excluído ou sem acesso → 404). */
    public function getVisible(string $id): Matter
    {
        return $this->access->getVisible($id);
    }

    public function getEditable(string $id): Matter
    {
        return $this->access->getEditable($id);
    }

    /** @return array{canEdit: bool, canDelete: bool} */
    public function permissions(mixed $m): array
    {
        return $this->access->permissions($m);
    }

    /**
     * Acrescenta a cada andamento as audiências criadas a partir dele, para o vínculo nas listas do processo.
     *
     * @param  list<array<string, mixed>>  $movements
     * @return list<array<string, mixed>>
     */
    public function withLinkedHearings(string $matterId, array $movements): array
    {
        return $this->access->withLinkedHearings($matterId, $movements);
    }

    /** @param iterable<string|null> $ids @return array<string, string> */
    public function userNames(iterable $ids): array
    {
        return $this->access->userNames($ids);
    }

    // ------------------------------------------------------------------ detalhe

    public function get(string $id): array
    {
        return $this->details->get($id);
    }

    /** Monta o detalhe a partir do processo com folder, parties.contact, instances, parentMatter e attached carregados. */
    public function toDetail(Matter $m): array
    {
        return $this->details->toDetail($m);
    }

    // ------------------------------------------------------------------ criação / edição

    public function create(array $b): array
    {
        return $this->writes->create($b);
    }

    public function update(string $id, array $b, ?int $ifMatch): array
    {
        return $this->writes->update($id, $b, $ifMatch);
    }

    public function setStatus(string $id, string $status): array
    {
        return $this->writes->setStatus($id, $status);
    }

    public function setImportant(string $id, bool $important): array
    {
        return $this->writes->setImportant($id, $important);
    }

    public function setHonoraryBanner(string $id, bool $dismissed): array
    {
        return $this->writes->setHonoraryBanner($id, $dismissed);
    }

    // ------------------------------------------------------------------ lista / busca

    /** Filtros da lista (Closure para `->where`). */
    public function buildWhere(array $f): Closure
    {
        return $this->lists->buildWhere($f);
    }

    public function search(array $s): array
    {
        return $this->lists->search($s);
    }

    /** @return list<array<string, mixed>> */
    public function listAll(array $f, ?string $sort = null, int $max = 5000): array
    {
        return $this->lists->listAll($f, $sort, $max);
    }

    // ------------------------------------------------------------------ exclusão

    public function remove(string $id): void
    {
        $this->removals->remove($id);
    }

    /**
     * Avisos sobre o processo `matter` (inclusive excluído): só para vínculos ativos que o veem. Responsável de
     * atividade ou honorário não ganha acesso ao processo restrito, e o título iria no aviso.
     *
     * @param  list<string>  $candidates
     * @param  array{category: string, title: string, body?: ?string, link?: ?string, important?: bool, prefKey?: string}  $a  `prefKey`: preferência de Meu perfil › Notificações que pode desligar o aviso
     */
    public function createAlerts(array $candidates, array $a, mixed $matter): void
    {
        $this->alerts->createAlerts($candidates, $a, $matter);
    }

    // ------------------------------------------------------------------ partes

    public function listParties(string $id): array
    {
        return $this->parties->listParties($id);
    }

    public function addParty(string $id, array $p): array
    {
        return $this->parties->addParty($id, $p);
    }

    public function updateParty(string $id, string $partyId, array $p): array
    {
        return $this->parties->updateParty($id, $partyId, $p);
    }

    public function removeParty(string $id, string $partyId): array
    {
        return $this->parties->removeParty($id, $partyId);
    }

    // ------------------------------------------------------------------ apensos

    public function attach(string $parentId, string $childId): array
    {
        return $this->attachments->attach($parentId, $childId);
    }

    public function detach(string $id): array
    {
        return $this->attachments->detach($id);
    }

    // ------------------------------------------------------------------ instâncias, recursos/desdobramentos e vínculo com tribunal

    public function listInstances(string $id): array
    {
        return $this->instances->listInstances($id);
    }

    /** @param iterable<string|null> $ids @return array<string, array{id: string, code: string, name: string}> */
    public function courtsByIds(iterable $ids): array
    {
        return $this->instances->courtsByIds($ids);
    }

    public function addInstance(string $id, array $b): array
    {
        return $this->instances->addInstance($id, $b);
    }

    public function setCurrentInstance(string $id, string $instance): array
    {
        return $this->instances->setCurrentInstance($id, $instance);
    }

    public function monitorInstance(string $id, string $instanceId, bool $enabled): array
    {
        return $this->monitoring->monitorInstance($id, $instanceId, $enabled);
    }

    /** Ativa o acompanhamento; a primeira coleta é feita pelo worker, sem alerta da carga inicial. */
    public function linkCourt(string $id): array
    {
        return $this->monitoring->linkCourt($id);
    }

    public function unlinkCourt(string $id): array
    {
        return $this->monitoring->unlinkCourt($id);
    }

    /** Importa andamentos do provedor (fonte AUTOMATIC), sem duplicar, e atualiza a última movimentação. */
    public function importMovements(string $matterId, string $cnj, ?string $courtCode, ?string $instanceId): int
    {
        return $this->monitoring->importMovements($matterId, $cnj, $courtCode, $instanceId);
    }

    public function refreshLastMovement(string $matterId): void
    {
        $this->monitoring->refreshLastMovement($matterId);
    }

    // ------------------------------------------------------------------ ações em lote (assíncronas)

    public function enqueueBulk(array $b): array
    {
        return $this->bulk->enqueueBulk($b);
    }

    /** Handler do job `matters.bulk`. */
    public function runQueuedBulk(array $data, JobHandle $job): array
    {
        return $this->bulk->runQueuedBulk($data, $job);
    }

    /** A fila transporta identidade, não autoridade: vínculo e equipes são revalidados no consumo. */
    public function runAsJobUser(array $data, JobHandle $job, callable $fn): mixed
    {
        return $this->bulk->runAsJobUser($data, $job, $fn);
    }

    /** Executa cada item da ação em lote com o contexto do escritório e do usuário. */
    public function runBulk(array $data, ?JobHandle $job = null): array
    {
        return $this->bulk->runBulk($data, $job);
    }
}
