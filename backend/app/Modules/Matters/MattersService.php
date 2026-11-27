<?php

namespace App\Modules\Matters;

use App\Core\Context\Ctx;
use App\Core\Context\MemberCtx;
use App\Core\Context\RequestCtx;
use App\Core\Database\Cuid;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Jobs\JobHandle;
use App\Core\Jobs\JobsService;
use App\Core\Services\AuditService;
use App\Core\Services\EventsService;
use App\Core\Services\FeatureAccess;
use App\Core\Shared\CourtNames;
use App\Core\Shared\Dates;
use App\Core\Shared\Enums;
use App\Core\Shared\Matters;
use App\Core\Shared\Permissions;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Core\Support\Pagination;
use App\Models\Activity;
use App\Models\Alert;
use App\Models\Consultation;
use App\Models\Contact;
use App\Models\Court;
use App\Models\Demand;
use App\Models\Document;
use App\Models\Expense;
use App\Models\FinancialEntry;
use App\Models\Honorary;
use App\Models\InstallationState;
use App\Models\LawsuitMonitor;
use App\Models\Matter;
use App\Models\MatterInstance;
use App\Models\MatterParty;
use App\Models\Membership;
use App\Models\MonitoringTarget;
use App\Models\Movement;
use App\Models\Session;
use App\Models\StakeholderRole;
use App\Models\Team;
use App\Models\TeamMember;
use App\Models\Tenant;
use App\Models\User;
use App\Modules\Activities\ActivityUtils;
use App\Modules\Alerts\AlertsService;
use App\Modules\Alerts\PushService;
use App\Modules\Publications\PublicationLink;
use App\Modules\Tenants\PlanLimitsService;
use Closure;
use Collator;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\ModelNotFoundException;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as Database;
use Throwable;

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
    ) {}

    private static function bumpVersion(): mixed
    {
        return Database::raw('"version" + 1');
    }

    /** `matter.update` do Prisma: registro inexistente responde 404. @param array<string, mixed> $data */
    private function updateMatter(string $id, array $data): void
    {
        if (Matter::query()->where('id', $id)->update($data) === 0) {
            throw (new ModelNotFoundException)->setModel(Matter::class, [$id]);
        }
    }

    /** Disponibilidade do módulo no plano do escritório. */
    private function featureOn(string $key, string $tenantId): bool
    {
        return FeatureAccess::enabled($key, $tenantId);
    }

    /** Valor da capa com duas casas, como `new Prisma.Decimal(v).toFixed(2)`. Valores inválidos da fonte não são preenchidos. */
    private static function decimalFixed2(mixed $value): ?string
    {
        if (! Js::truthy($value)) {
            return null;
        }
        $text = (string) $value;
        if (! preg_match('/^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$/D', $text)) {
            return null;
        }
        if (stripos($text, 'e') !== false) {
            return number_format((float) $text, 2, '.', '');
        }
        $negative = $text[0] === '-';
        $abs = ltrim($text, '+-');
        $rounded = bcadd($abs, '0.005', 2);

        return ($negative && bccomp($abs, '0', 30) !== 0 ? '-' : '').$rounded;
    }

    // ------------------------------------------------------------------ visibilidade e acesso

    /** Consulta a capa para preencher um rascunho, sem cadastrar partes ou ativar monitoramento. */
    public function lookup(array $input): array
    {
        if (! $this->featureOn('lawsuitSearch', Ctx::tenantId())) {
            throw Errors::forbidden('A busca automática de processos está desativada para o seu escritório.', 'FEATURE_DISABLED');
        }
        $courtId = Js::truthy($input['courtId'] ?? null) ? $input['courtId'] : null;
        $selectedCourt = $courtId ? Court::admin()->find($courtId) : null;
        if ($courtId && ! $selectedCourt) {
            throw Errors::field('courtId', 'Tribunal não encontrado.');
        }
        $found = $this->court->searchByCnj($input['cnjNumber'], $selectedCourt?->code);
        if (! $found) {
            throw Errors::notFound('Nenhum processo encontrado para este número.');
        }
        if (Validators::onlyDigits($found['cnjNumber'] ?? '') !== $input['cnjNumber']) {
            throw Errors::upstream('A consulta retornou dados de outro número de processo. Tente novamente.');
        }
        $court = CourtLink::resolveResultCourt($found['courtCode'] ?? null, $selectedCourt?->id);
        $parties = array_values(array_filter($found['parties'] ?? [], static fn ($party) => Js::trim((string) ($party['name'] ?? '')) !== ''));
        $contacts = Contact::query()->whereNull('deletedAt')
            ->whereRaw('lower("name") = ANY(SELECT lower(x) FROM unnest(?::text[]) AS x)', [Db::arrayParam(array_map(static fn ($party) => Js::trim($party['name']), $parties))])
            ->orderBy('id')->get(['id', 'name', 'isClient']);
        $tenantId = Ctx::tenantId();
        $roles = StakeholderRole::query()->where(static fn ($q) => $q->whereNull('tenantId')->orWhere('tenantId', $tenantId))
            ->whereRaw('lower("name") = ANY(SELECT lower(x) FROM unnest(?::text[]) AS x)', [Db::arrayParam(array_map(static fn ($party) => (string) ($party['role'] ?? ''), $parties))])
            ->orderBy('id')->get(['id', 'name']);
        // Juízo no formato do app ("3º Juizado Especial Cível de Cascavel/PR"), com a competência pela classe.
        $courtDivision = (string) CourtNames::normalizeMatter([$found['courtDivision'] ?? null, $found['courtBranch'] ?? null, $found['courtForum'] ?? null], [
            'actionType' => $found['actionType'] ?? null,
            'cnjNumber' => $input['cnjNumber'],
            'courtCode' => $court?->code ?? ($found['courtCode'] ?? null),
            'instance' => $found['instance'] ?? null,
        ]);
        $actionType = Js::trim((string) ($found['actionType'] ?? ''));
        $subject = Js::trim((string) ($found['subject'] ?? ''));
        $result = [
            'cnjNumber' => $input['cnjNumber'],
            'court' => $court ? ['id' => $court->id, 'code' => $court->code, 'name' => $court->name] : null,
            'instance' => in_array($found['instance'] ?? null, Enums::INSTANCES, true) ? $found['instance'] : null,
            'courtDivision' => $courtDivision !== '' ? $courtDivision : null,
            'actionType' => $actionType !== '' ? $actionType : null,
            'subject' => $subject !== '' ? $subject : null,
            'claimValue' => self::decimalFixed2($found['claimValue'] ?? null),
            'distributedAt' => Dates::isValidISODate($found['distributedAt'] ?? null) ? $found['distributedAt'] : null,
            'parties' => array_map(static function (array $party) use ($contacts, $roles) {
                $name = Js::trim($party['name']);
                $contact = $contacts->first(static fn ($c) => mb_strtolower($c->name, 'UTF-8') === mb_strtolower($name, 'UTF-8'));
                $roleName = Js::trim((string) ($party['role'] ?? ''));
                $role = $roles->first(static fn ($r) => mb_strtolower($r->name, 'UTF-8') === mb_strtolower($roleName, 'UTF-8'));

                $pole = in_array($party['pole'] ?? null, Schemas::PARTY_POLES, true) ? $party['pole'] : Matters::matterPartyPole($roleName);

                return ['contactId' => $contact?->id, 'contactName' => $name, 'roleId' => $role?->id, 'roleName' => $roleName !== '' ? $roleName : null, 'pole' => $pole, 'isClient' => $contact?->isClient ?? false];
            }, $parties),
        ];
        $this->audit->log(['action' => 'matter.lookup', 'entity' => 'Matter', 'after' => ['cnjNumber' => $input['cnjNumber']]]);

        return $result;
    }

    /** Cláusula de visibilidade equivalente a `Permissions::canViewMatter` (PUBLIC / PRIVATE / TEAM). */
    public function visibilityWhere(?MemberCtx $m = null): Closure
    {
        $m ??= Ctx::member();

        return static function ($q) use ($m) {
            if ($m->profile === 'COORDINATOR' && $m->isAdmin) {
                return;
            }
            $q->where('visibility', 'PUBLIC')->orWhere('createdById', $m->userId)->orWhere('responsibleId', $m->userId);
            if ($m->teamIds !== []) {
                $q->orWhereIn('responsibleTeamId', $m->teamIds);
                $q->orWhere(static fn ($t) => $t->where('visibility', 'TEAM')->whereIn('teamId', $m->teamIds));
            }
        };
    }

    /** Processo visível ao usuário (outro escritório, excluído ou sem acesso → 404). */
    public function getVisible(string $id): Matter
    {
        $m = Matter::query()->where('id', $id)->whereNull('deletedAt')->where($this->visibilityWhere())->first();
        if (! $m) {
            throw Errors::notFound('Processo não encontrado.');
        }

        return $m;
    }

    public function getEditable(string $id): Matter
    {
        $m = $this->getVisible($id);
        if (! Permissions::canEditRecord(Ctx::member(), $m)) {
            throw Errors::forbidden();
        }

        return $m;
    }

    /** @return array{canEdit: bool, canDelete: bool} */
    public function permissions(mixed $m): array
    {
        $member = Ctx::member();

        return ['canEdit' => Permissions::canEditRecord($member, $m), 'canDelete' => Permissions::canDeleteRecord($member, $m)];
    }

    /**
     * Acrescenta a cada andamento as audiências criadas a partir dele, para o vínculo nas listas do processo.
     *
     * @param  list<array<string, mixed>>  $movements
     * @return list<array<string, mixed>>
     */
    public function withLinkedHearings(string $matterId, array $movements): array
    {
        $hearings = Activity::query()->where('matterId', $matterId)->where('type', 'HEARING')->whereNull('deletedAt')
            ->whereIn('sourceMovementId', array_column($movements, 'id'))
            ->where(ActivityUtils::visibleActivityWhere(Ctx::member()))
            ->orderBy('startAt')->orderBy('id')
            ->get(['id', 'title', 'status', 'startAt', 'sourceMovementId']);

        return array_map(static fn (array $movement) => $movement + [
            'linkedActivities' => $hearings->filter(static fn ($hearing) => $hearing->sourceMovementId === $movement['id'])->values()->toArray(),
        ], $movements);
    }

    /** @param iterable<string|null> $ids @return array<string, string> */
    public function userNames(iterable $ids): array
    {
        $uniq = array_values(array_unique(array_filter([...$ids], Js::truthy(...))));
        if ($uniq === []) {
            return [];
        }

        return User::admin()->whereIn('id', $uniq)->pluck('name', 'id')->all();
    }

    // ------------------------------------------------------------------ detalhe

    public function get(string $id): array
    {
        $this->getVisible($id);
        $m = Matter::query()->where('id', $id)->with([
            'folder',
            'parties.contact:id,name,kind,isClient',
            'instances' => static fn ($q) => $q->orderBy('createdAt'),
            'parentMatter:id,title,type,status,cnjNumber,deletedAt,visibility,createdById,responsibleId,responsibleTeamId,teamId',
            'attached' => static fn ($q) => $q->whereNull('deletedAt')->select(['parentMatterId', 'id', 'title', 'type', 'status', 'cnjNumber', 'visibility', 'createdById', 'responsibleId', 'responsibleTeamId', 'teamId']),
        ])->first();
        if (! $m) {
            throw Errors::notFound('Processo não encontrado.');
        }

        return $this->toDetail($m);
    }

    /** Monta o detalhe a partir do processo com folder, parties.contact, instances, parentMatter e attached carregados. */
    public function toDetail(Matter $m): array
    {
        $member = Ctx::member();
        $roleIds = $m->parties->pluck('roleId')->filter(Js::truthy(...))->values()->all();
        $roles = $roleIds !== [] ? StakeholderRole::query()->whereIn('id', $roleIds)->get()->keyBy('id') : collect();
        $court = Js::truthy($m->courtId) ? Court::admin()->find($m->courtId) : null;
        $names = $this->userNames([$m->responsibleId, $m->createdById]);
        $team = Js::truthy($m->teamId) ? Team::query()->where('id', $m->teamId)->first(['id', 'name']) : null;
        $responsibleTeam = Js::truthy($m->responsibleTeamId) ? Team::query()->where('id', $m->responsibleTeamId)->first(['id', 'name']) : null;
        $fromConsultation = Js::truthy($m->fromConsultationId)
            ? Consultation::query()->where('id', $m->fromConsultationId)->where(ActivityUtils::visibleConsultationWhere($member))->first(['id', 'subject'])
            : null;
        $sorted = $m->parties->all();
        $collator = new Collator('en_US');
        usort($sorted, static fn ($a, $b) => $collator->compare($a->id, $b->id));
        $parties = array_map(static function (MatterParty $p) use ($roles) {
            $role = Js::truthy($p->roleId) ? $roles->get($p->roleId) : null;

            return [
                'id' => $p->id,
                'contactId' => $p->contactId,
                'contactName' => $p->contact->name,
                'contactKind' => $p->contact->kind,
                'roleId' => $p->roleId,
                'roleName' => $role?->name,
                'roleOppositeId' => $role?->oppositeId,
                'pole' => $p->pole ?? Matters::matterPartyPole($role?->name),
                'isClient' => $p->isClient,
                'isMainClient' => $p->isMainClient,
            ];
        }, $sorted);
        $parentRow = $m->parentMatter;
        $parent = $parentRow && ! $parentRow->deletedAt && Permissions::canViewMatter($member, $parentRow)
            ? ['id' => $parentRow->id, 'title' => $parentRow->title, 'type' => $parentRow->type, 'status' => $parentRow->status]
            : null;

        return [
            'id' => $m->id,
            'recordNumber' => Matters::formatMatterRecordNumber($m->recordNumber),
            'type' => $m->type,
            'title' => $m->title,
            'status' => $m->status,
            'instance' => $m->instance,
            'instanceLabel' => Js::truthy($m->instance) ? (Enums::INSTANCE_LABEL[$m->instance] ?? $m->instance) : null,
            'cnjNumber' => $m->cnjNumber,
            'cnjFormatted' => Js::truthy($m->cnjNumber) ? Validators::formatCnj($m->cnjNumber) : null,
            'court' => $court ? ['id' => $court->id, 'code' => $court->code, 'name' => $court->name] : null,
            'courtId' => $m->courtId,
            'courtDivision' => $m->courtDivision,
            'courtBranch' => $m->courtBranch,
            'courtForum' => $m->courtForum,
            'actionType' => $m->actionType,
            'tribunalUrl' => $m->tribunalUrl,
            'subject' => $m->subject,
            'notes' => $m->notes,
            'claimValue' => $m->claimValue,
            'convictionValue' => $m->convictionValue,
            'distributedAt' => $m->distributedAt,
            'responsibleId' => $m->responsibleId,
            'responsibleName' => $responsibleTeam ? "Equipe {$responsibleTeam->name}" : ($names[$m->responsibleId] ?? null),
            'responsibleTeamId' => $m->responsibleTeamId,
            'responsibleTeam' => $responsibleTeam?->toArray(),
            'createdById' => $m->createdById,
            'createdByName' => $names[$m->createdById] ?? null,
            'visibility' => $m->visibility,
            'judicialSecrecy' => $m->judicialSecrecy,
            'teamId' => $m->teamId,
            'team' => $team?->toArray(),
            'isImportant' => $m->isImportant,
            'isMonitored' => $m->isMonitored,
            'monitorStatus' => $m->monitorStatus,
            'lastMovementAt' => $m->lastMovementAt,
            'closedAt' => $m->closedAt,
            'folder' => $m->folder ? ['id' => $m->folder->id, 'name' => $m->folder->name, 'number' => $m->folder->number] : null,
            'folderId' => $m->folderId,
            'parentMatter' => $parent,
            'attached' => $m->attached->filter(static fn ($a) => Permissions::canViewMatter($member, $a))
                ->map(static fn ($a) => ['id' => $a->id, 'title' => $a->title, 'type' => $a->type, 'status' => $a->status, 'cnjNumber' => $a->cnjNumber])->values()->all(),
            'instances' => $m->instances->toArray(),
            'honoraryBannerDismissed' => $m->honoraryBannerDismissed,
            'fromConsultation' => $fromConsultation?->toArray(),
            'parties' => $parties,
            'clientNames' => array_values(array_map(static fn ($p) => $p['contactName'], array_filter($parties, static fn ($p) => $p['isClient']))),
            'version' => $m->version,
            'createdAt' => $m->createdAt,
            'updatedAt' => $m->updatedAt,
            'permissions' => $this->permissions($m),
        ];
    }

    // ------------------------------------------------------------------ criação / edição

    private function validateRefs(array $b): void
    {
        $tenantId = Ctx::tenantId();
        if (Js::truthy($b['responsibleId'] ?? null)) {
            $membership = Membership::admin()->where('tenantId', $tenantId)->where('userId', $b['responsibleId'])->first();
            if (! $membership || $membership->status !== 'ACTIVE' || $membership->isCustomerPortal) {
                throw Errors::field('responsibleId', 'Responsável inválido');
            }
        } elseif (! Team::query()->where('id', $b['responsibleTeamId'] ?? '')->whereHas('members')->exists()) {
            throw Errors::field('responsibleId', 'Equipe responsável inválida ou sem membros');
        }
        if (Js::truthy($b['teamId'] ?? null) && ! Team::query()->where('id', $b['teamId'])->exists()) {
            throw Errors::field('teamId', 'Equipe inválida');
        }
        if (Js::truthy($b['courtId'] ?? null) && ! Court::admin()->where('id', $b['courtId'])->exists()) {
            throw Errors::field('courtId', 'Tribunal inválido');
        }
        foreach ($b['parties'] as $i => $p) {
            if (Js::truthy($p['contactId'] ?? null) && ! Contact::query()->where('id', $p['contactId'])->whereNull('deletedAt')->exists()) {
                throw Errors::field("parties[$i].contactId", 'Contato não encontrado');
            }
            if (Js::truthy($p['roleId'] ?? null) && ! $this->roleExists($p['roleId'])) {
                throw Errors::field("parties[$i].roleId", 'Qualificação inválida');
            }
        }
    }

    private function roleExists(string $roleId): bool
    {
        $tenantId = Ctx::tenantId();

        return StakeholderRole::query()->where('id', $roleId)->where(static fn ($q) => $q->whereNull('tenantId')->orWhere('tenantId', $tenantId))->exists();
    }

    /**
     * Resolve contatos/qualificações "creatable" e grava as partes do processo. Chame dentro de `Db::tx`.
     * O polo vem do cadastro; sem ele (clientes antigos da API, edição pelo detalhe), segue a qualificação e, se ela não
     * tiver polo conhecido, mantém `$keepPole` (o polo anterior da parte editada).
     */
    private function writeParties(string $matterId, array $parties, ?string $retainedId = null, ?string $keepPole = null): void
    {
        $tenantId = Ctx::tenantId();
        $userId = Ctx::userId();
        $rows = array_values(array_filter($parties, static fn ($p) => Js::truthy($p['contactId'] ?? null) || Js::truthy($p['contactName'] ?? null)));
        $hasMain = false;
        foreach ($rows as $p) {
            $hasMain = $hasMain || ($p['isClient'] && $p['isMainClient']);
        }
        $data = [];
        foreach ($rows as $p) {
            $contactId = Js::truthy($p['contactId'] ?? null) ? $p['contactId'] : null;
            if ($contactId === null) {
                $contactId = Contact::query()->create(['tenantId' => $tenantId, 'kind' => 'PERSON', 'name' => $p['contactName'], 'isClient' => $p['isClient'], 'createdById' => $userId])->id;
            } elseif ($p['isClient']) {
                Contact::query()->where('id', $contactId)->where('isClient', false)->update(['isClient' => true]);
            }
            $roleId = Js::truthy($p['roleId'] ?? null) ? $p['roleId'] : null;
            if ($roleId === null && Js::truthy($p['roleName'] ?? null)) {
                $existing = StakeholderRole::query()->whereRaw('"name" ILIKE ?', [$p['roleName']])->where(static fn ($q) => $q->whereNull('tenantId')->orWhere('tenantId', $tenantId))->first();
                $roleId = $existing?->id ?? StakeholderRole::query()->create(['tenantId' => $tenantId, 'name' => $p['roleName']])->id;
            }
            $pole = $p['pole'] ?? null;
            if (! in_array($pole, Schemas::PARTY_POLES, true)) {
                $roleName = $roleId !== null ? StakeholderRole::query()->where('id', $roleId)->value('name') : ($p['roleName'] ?? null);
                $pole = Matters::matterPartyPole($roleName) ?? $keepPole;
            }
            $isMainClient = $p['isClient'] && $p['isMainClient'];
            if ($p['isClient'] && ! $hasMain) {
                $isMainClient = true;
                $hasMain = true;
            }
            $data[] = ($retainedId ? ['id' => $retainedId] : []) + ['tenantId' => $tenantId, 'matterId' => $matterId, 'contactId' => $contactId, 'roleId' => $roleId, 'pole' => $pole, 'isClient' => $p['isClient'], 'isMainClient' => $isMainClient];
        }
        if ($data !== []) {
            MatterParty::insertRows($data);
        }
    }

    /**
     * Colunas gravadas no processo. Valor monetário ausente na edição não altera a coluna, como `undefined` no Prisma.
     * O juízo fica num campo só, no formato do app (`CourtNames`), com a competência pela classe processual.
     */
    private function columns(array $b): array
    {
        $isCase = $b['type'] === 'CASE';
        $courtDivision = $isCase ? '' : (string) CourtNames::normalizeMatter([$b['courtDivision'] ?? null, $b['courtBranch'] ?? null, $b['courtForum'] ?? null], [
            'actionType' => $b['actionType'] ?? null,
            'cnjNumber' => $b['cnjNumber'] ?? null,
            'courtCode' => Js::truthy($b['courtId'] ?? null) ? Court::admin()->where('id', $b['courtId'])->value('code') : null,
            'instance' => $b['instance'] ?? null,
        ]);
        $columns = [
            'title' => $b['title'],
            'instance' => $isCase ? null : ($b['instance'] ?? 'FIRST'),
            'cnjNumber' => $isCase ? null : $b['cnjNumber'],
            'courtId' => $isCase ? null : $b['courtId'],
            'courtDivision' => $isCase || $courtDivision === '' ? null : $courtDivision,
            'courtBranch' => null,
            'courtForum' => null,
            'actionType' => $isCase ? null : $b['actionType'],
            'tribunalUrl' => $isCase ? null : $b['tribunalUrl'],
            'subject' => $b['subject'],
            'notes' => $b['notes'],
            'distributedAt' => $isCase || ! Js::truthy($b['distributedAt'] ?? null) ? null : MattersUtil::pureDate($b['distributedAt']),
            'responsibleId' => Js::truthy($b['responsibleId'] ?? null) ? $b['responsibleId'] : null,
            'responsibleTeamId' => Js::truthy($b['responsibleId'] ?? null) ? null : ($b['responsibleTeamId'] ?? null),
            'visibility' => $b['visibility'],
            'teamId' => $b['visibility'] === 'TEAM' ? $b['teamId'] : null,
        ];
        foreach (['claimValue', 'convictionValue'] as $field) {
            if ($isCase || array_key_exists($field, $b)) {
                $columns[$field] = $isCase ? null : $b[$field];
            }
        }
        if (array_key_exists('judicialSecrecy', $b)) {
            $columns['judicialSecrecy'] = (bool) $b['judicialSecrecy'];
        }

        return $columns;
    }

    public function create(array $b): array
    {
        $this->validateRefs($b);
        $tenantId = Ctx::tenantId();
        $consultation = null;
        if (Js::truthy($b['fromConsultationId'] ?? null)) {
            $found = Consultation::query()->where('id', $b['fromConsultationId'])->whereNull('deletedAt')->where(ActivityUtils::visibleConsultationWhere(Ctx::member()))
                ->first(['id', 'createdById', 'responsibleId', 'matterId', 'restrictedMatterId']);
            if (! $found) {
                throw Errors::field('fromConsultationId', 'Atendimento não encontrado');
            }
            // Vincular move o atendimento (e o que depende dele) para a visibilidade do novo processo: exige edição e
            // atendimento ainda sem processo, senão quem só o vê o tiraria de um processo restrito (AUTZ-07).
            if (! Permissions::canEditRecord(Ctx::member(), $found)) {
                throw Errors::forbidden();
            }
            if ($found->matterId || $found->restrictedMatterId) {
                throw Errors::field('fromConsultationId', 'Atendimento já vinculado a um processo');
            }
            $consultation = $found->id;
        }
        $id = Db::tx(function () use ($b, $tenantId, $consultation) {
            $m = Matter::query()->create(['tenantId' => $tenantId, 'type' => $b['type'], 'createdById' => Ctx::userId(), 'fromConsultationId' => $consultation] + $this->columns($b));
            $this->writeParties($m->id, $b['parties']);
            if ($consultation) {
                $linked = Consultation::query()->where('id', $consultation)->whereNull('matterId')->whereNull('restrictedMatterId')->update(['matterId' => $m->id]);
                if ($linked !== 1) {
                    throw Errors::field('fromConsultationId', 'Atendimento já vinculado a um processo');
                }
            }

            return $m->id;
        });
        $saved = $this->get($id);
        $this->audit->log(['action' => 'matter.create', 'entity' => 'Matter', 'entityId' => $id, 'after' => ['title' => $saved['title'], 'type' => $b['type']]]);
        $this->linkPublications($saved['cnjNumber']);

        return $saved;
    }

    public function update(string $id, array $b, ?int $ifMatch): array
    {
        $current = $this->getEditable($id);
        if ($ifMatch !== null && $ifMatch !== $current->version) {
            throw MattersUtil::VERSION_CONFLICT();
        }
        if ($b['type'] !== $current->type && $b['type'] === 'CASE' && ($current->isMonitored || MatterInstance::query()->where('matterId', $id)->count() > 0)) {
            throw Errors::field('type', 'Processos com monitoramento, recursos ou desdobramentos devem permanecer como judiciais.');
        }
        if ($current->isMonitored && ($current->cnjNumber !== $b['cnjNumber'] || $current->courtId !== $b['courtId'])) {
            throw Errors::field($current->cnjNumber !== $b['cnjNumber'] ? 'cnjNumber' : 'courtId', 'Desvincule o processo do tribunal antes de alterar o número CNJ ou o tribunal.');
        }
        $this->validateRefs($b);
        Db::tx(function () use ($id, $b, $current) {
            $updated = Matter::query()->where('id', $id)->where('version', $current->version)->whereNull('deletedAt')
                ->update($this->columns($b) + ['type' => $b['type'], 'version' => self::bumpVersion()]);
            if ($updated === 0) {
                throw MattersUtil::VERSION_CONFLICT();
            }
            MatterParty::query()->where('matterId', $id)->delete();
            $this->writeParties($id, $b['parties']);
        });
        $saved = $this->get($id);
        $this->audit->log(['action' => 'matter.update', 'entity' => 'Matter', 'entityId' => $id, 'before' => ['title' => $current->title, 'type' => $current->type, 'version' => $current->version], 'after' => ['title' => $saved['title'], 'type' => $b['type']]]);
        if ($saved['cnjNumber'] !== $current->cnjNumber) {
            $this->linkPublications($saved['cnjNumber']);
        }

        return $saved;
    }

    /** Publicações recebidas antes do cadastro do número. Melhor esforço: a tela segue sugerindo o processo pelo CNJ. */
    private function linkPublications(?string $cnjNumber): void
    {
        if (! Js::truthy($cnjNumber)) {
            return;
        }
        try {
            PublicationLink::linkPublicationsToMatters(Ctx::tenantId());
        } catch (Throwable) {
            // O vínculo volta a ser tentado na próxima captura ou importação.
        }
    }

    public function setStatus(string $id, string $status): array
    {
        $m = $this->getEditable($id);
        if ($m->status === $status) {
            return $this->get($id);
        }
        Db::tx(function () use ($id, $status) {
            if ($status === 'CLOSED') {
                $this->limits->deactivateMonitoring($id);
            }
            $this->updateMatter($id, ['status' => $status, 'closedAt' => $status === 'CLOSED' ? Carbon::now() : null, 'version' => self::bumpVersion()]);
        });
        $this->audit->log(['action' => $status === 'CLOSED' ? 'matter.close' : 'matter.reopen', 'entity' => 'Matter', 'entityId' => $id, 'before' => ['status' => $m->status], 'after' => ['status' => $status]]);
        // Honorários "% no êxito" com alerta ao encerrar: avisa o responsável.
        if ($status === 'CLOSED' && FeatureAccess::enabled('billing', Ctx::tenantId())) {
            $honoraries = Honorary::query()->where('matterId', $id)->where('alertOnClose', true)->whereNull('deletedAt')->get();
            if ($honoraries->isNotEmpty()) {
                $this->createAlerts(array_values(array_unique($honoraries->pluck('responsibleId')->all())), ['category' => 'FINANCIAL', 'title' => "Processo encerrado: {$m->title}", 'body' => 'Há honorário com % no êxito a ser cobrado.', 'link' => "/app/matters/$id", 'prefKey' => 'financial'], $m);
            }
        }

        return $this->get($id);
    }

    public function setImportant(string $id, bool $important): array
    {
        // A marca vale para o escritório inteiro: segue a mesma regra de edição do processo.
        $this->getEditable($id);
        $this->updateMatter($id, ['isImportant' => $important]);

        return ['id' => $id, 'isImportant' => $important];
    }

    public function setHonoraryBanner(string $id, bool $dismissed): array
    {
        $this->getVisible($id);
        $this->updateMatter($id, ['honoraryBannerDismissed' => $dismissed]);
        if ($dismissed) {
            $this->audit->log(['action' => 'matter.honorary_banner.dismiss', 'entity' => 'Matter', 'entityId' => $id]);
        }

        return ['id' => $id, 'honoraryBannerDismissed' => $dismissed];
    }

    // ------------------------------------------------------------------ lista / busca

    /** Filtros da lista (Closure para `->where`). */
    public function buildWhere(array $f): Closure
    {
        return function ($q) use ($f) {
            $q->whereNull('deletedAt')->where($this->visibilityWhere());
            if ($f['status'] !== 'ALL') {
                $q->where('status', $f['status']);
            }
            if ($f['type'] !== 'ALL') {
                $q->where('type', $f['type']);
            }
            if (Js::truthy($f['important'] ?? null)) {
                $q->where('isImportant', true);
            }
            if ($f['responsibleIds'] !== []) {
                $ids = $f['responsibleIds'];
                $q->where(static fn ($w) => $w->whereIn('responsibleId', $ids)
                    ->orWhereIn('responsibleTeamId', TeamMember::query()->whereIn('userId', $ids)->select('teamId')));
            }
            if ($f['clientIds'] !== []) {
                $q->whereHas('parties', static fn ($p) => $p->where('isClient', true)->whereIn('contactId', $f['clientIds']));
            }
            if (Js::truthy($f['teamId'] ?? null)) {
                $q->where('teamId', $f['teamId']);
            }
            if ($f['instances'] !== []) {
                $q->whereIn('instance', $f['instances']);
            }
            if ($f['monitorStatus'] !== []) {
                $q->where(static function ($or) use ($f) {
                    if (in_array('LINKED', $f['monitorStatus'], true)) {
                        $or->orWhere(static fn ($w) => $w->where('isMonitored', true)->where('monitorStatus', '!=', 'FAILED'));
                    }
                    if (in_array('UNLINKED', $f['monitorStatus'], true)) {
                        $or->orWhere('isMonitored', false);
                    }
                    if (in_array('FAILED', $f['monitorStatus'], true)) {
                        $or->orWhere('monitorStatus', 'FAILED');
                    }
                });
            }
            $lm = $f['lastMovement'] ?? null;
            if ($lm) {
                self::applyLastMovement($q, $lm);
            }
            $term = Js::trim((string) ($f['q'] ?? ''));
            if ($term !== '') {
                self::applyTerm($q, $term);
            }
        };
    }

    private static function applyLastMovement($q, array $lm): void
    {
        $from = Js::truthy($lm['from'] ?? null) ? $lm['from'] : null;
        $to = Js::truthy($lm['to'] ?? null) ? $lm['to'] : null;
        $instant = static function (string $field) use ($q, $from, $to) {
            if ($from) {
                $q->where($field, '>=', MattersUtil::dayStart($from));
            }
            if ($to) {
                $q->where($field, '<=', MattersUtil::dayEnd($to));
            }
            if (! $from && ! $to) {
                $q->whereNotNull($field);
            }
        };
        switch ($lm['kind']) {
            case 'LAST_MOVEMENT':
                $instant('lastMovementAt');
                break;
            case 'CREATED':
                if ($from || $to) {
                    $instant('createdAt');
                }
                break;
            case 'CLOSED':
                $instant('closedAt');
                break;
            case 'DISTRIBUTED':
                $q->whereNotNull('distributedAt');
                if ($from) {
                    $q->where('distributedAt', '>=', MattersUtil::pureDate($from));
                }
                if ($to) {
                    $q->where('distributedAt', '<=', MattersUtil::pureDate($to));
                }
                break;
            case 'NO_MOVEMENT':
                if ($from || $to) {
                    $q->whereDoesntHave('movements', static function ($m) use ($from, $to) {
                        if ($from) {
                            $m->where('occurredAt', '>=', MattersUtil::dayStart($from));
                        }
                        if ($to) {
                            $m->where('occurredAt', '<=', MattersUtil::dayEnd($to));
                        }
                    });
                } else {
                    $q->whereNull('lastMovementAt');
                }
                break;
        }
    }

    private static function applyTerm($q, string $term): void
    {
        $digits = Validators::onlyDigits($term);
        $recordNumber = Matters::parseMatterRecordNumber($term);
        $like = '%'.Db::likeEscape($term).'%';
        $q->where(static function ($or) use ($like, $digits, $recordNumber) {
            $or->where('title', 'ilike', $like);
            if ($recordNumber !== null) {
                $or->orWhere('recordNumber', $recordNumber);
            }
            if (strlen($digits) >= 4) {
                $or->orWhere('cnjNumber', 'like', "%$digits%");
            }
            $or->orWhere('actionType', 'ilike', $like)
                ->orWhere('courtDivision', 'ilike', $like)
                ->orWhere('courtBranch', 'ilike', $like)
                ->orWhere('courtForum', 'ilike', $like)
                ->orWhere('subject', 'ilike', $like)
                ->orWhereHas('folder', static fn ($f) => $f->where('name', 'ilike', $like)->orWhere('number', 'ilike', $like))
                ->orWhereHas('parties', static fn ($p) => $p->whereHas('contact', static fn ($c) => $c->where('name', 'ilike', $like)));
        });
    }

    private function orderBy(Builder $query, ?string $sort): Builder
    {
        $parts = explode(':', $sort ?? 'lastMovementAt:desc');
        $dir = ($parts[1] ?? null) === 'asc' ? 'asc' : 'desc';
        $upper = strtoupper($dir);

        return match ($parts[0]) {
            'title' => $query->orderBy('title', $dir)->orderBy('id'),
            'createdAt' => $query->orderBy('createdAt', $dir)->orderBy('id'),
            'distributedAt' => $query->orderByRaw("\"distributedAt\" $upper NULLS LAST")->orderBy('id'),
            default => $query->orderByRaw("\"lastMovementAt\" $upper NULLS LAST")->orderByDesc('createdAt')->orderBy('id'),
        };
    }

    /** Pai e apensos da listagem seguem a visibilidade do membro, como em toDetail: o oculto não aparece nem pela contagem. */
    private function listQuery(Closure $where): Builder
    {
        $visible = $this->visibilityWhere();

        return Matter::query()->where($where)
            ->with([
                'folder:id,name,number',
                'parties' => static fn ($q) => $q->where('isClient', true)->with('contact:id,name'),
                'parentMatter:id,visibility,createdById,responsibleId,responsibleTeamId,teamId',
                'responsibleTeam:id,name',
            ])
            ->withCount(['attached as attachedCount' => static fn ($q) => $q->whereNull('deletedAt')->where($visible)]);
    }

    private function toListItem(Matter $m): array
    {
        $clients = $m->parties->all();
        usort($clients, static fn ($a, $b) => (int) $b->isMainClient - (int) $a->isMainClient);
        $forum = Matters::formatMatterCourt($m);

        return [
            'id' => $m->id,
            'recordNumber' => Matters::formatMatterRecordNumber($m->recordNumber),
            'title' => $m->title,
            'type' => $m->type,
            'status' => $m->status,
            'instance' => $m->instance,
            'cnjNumber' => $m->cnjNumber,
            'clientNames' => array_map(static fn ($p) => $p->contact->name, $clients),
            'clientIds' => array_map(static fn ($p) => $p->contact->id, $clients),
            'subject' => $m->subject,
            'folder' => $m->folder?->toArray(),
            'actionType' => $m->actionType,
            'forum' => $forum !== '' ? $forum : null,
            'lastMovementAt' => $m->lastMovementAt,
            'isImportant' => $m->isImportant,
            'isMonitored' => $m->isMonitored,
            'monitorStatus' => $m->monitorStatus,
            'responsibleId' => $m->responsibleId,
            'responsibleTeamId' => $m->responsibleTeamId,
            'responsibleTeamName' => $m->responsibleTeam?->name,
            'createdById' => $m->createdById,
            'parentMatterId' => $m->parentMatter && Permissions::canViewMatter(Ctx::member(), $m->parentMatter) ? $m->parentMatterId : null,
            'attachedCount' => (int) $m->attachedCount,
            'createdAt' => $m->createdAt,
            'distributedAt' => $m->distributedAt,
            'closedAt' => $m->closedAt,
        ];
    }

    public function search(array $s): array
    {
        $where = $this->buildWhere($s);
        $offset = Pagination::decodeCursor($s['cursor'] ?? null);
        $rows = $this->orderBy($this->listQuery($where), $s['sort'] ?? null)->offset($offset)->limit($s['limit'] + 1)->get();
        $total = Matter::query()->where($where)->count();
        $page = Pagination::toPage($rows->map(fn (Matter $r) => $this->toListItem($r))->all(), $offset, $s['limit'], $total);
        // Total geral (sem filtros além de visibilidade) para "N de M processos".
        $grandTotal = Matter::query()->whereNull('deletedAt')->where($this->visibilityWhere())->count();

        return $page + ['grandTotal' => $grandTotal];
    }

    /** @return list<array<string, mixed>> */
    public function listAll(array $f, ?string $sort = null, int $max = 5000): array
    {
        $rows = $this->orderBy($this->listQuery($this->buildWhere($f)), $sort)->limit($max + 1)->get();
        if ($rows->count() > $max) {
            throw Errors::rule('REPORT_LIMIT_EXCEEDED', 'O relatório permite até '.number_format($max, 0, ',', '.').' processos. Refine os filtros.');
        }

        return $rows->map(fn (Matter $r) => $this->toListItem($r))->all();
    }

    // ------------------------------------------------------------------ exclusão

    public function remove(string $id): void
    {
        $m = $this->getVisible($id);
        if (! Permissions::canDeleteRecord(Ctx::member(), $m)) {
            throw Errors::forbidden();
        }
        $entries = FinancialEntry::query()->where('matterId', $id)->whereNull('deletedAt')->count();
        $billedHonoraries = Honorary::query()->where('matterId', $id)->whereNull('deletedAt')->where(static fn ($q) => $q->whereNotNull('billId')->orWhereNotIn('status', ['TO_BILL']))->count();
        $billedExpenses = Expense::query()->where('matterId', $id)->whereNull('deletedAt')->whereNotNull('billId')->count();
        if ($entries + $billedHonoraries + $billedExpenses > 0) {
            throw MattersUtil::MATTER_HAS_FINANCIAL_ENTRIES();
        }

        $now = Carbon::now();
        $notifyIds = [];
        // O que sai de processo restrito continua restrito a quem via o processo, que fica na tabela por soft delete.
        $restricted = $m->visibility === 'PUBLIC' ? [] : ['restrictedMatterId' => $id];
        $deletedActivities = Db::tx(function () use ($id, $now, $restricted, &$notifyIds) {
            $this->limits->deactivateMonitoring($id);
            $activities = Activity::query()->where('matterId', $id)->whereNull('deletedAt')->with(['participants:activityId,userId', 'responsibleTeam:id', 'responsibleTeam.members:teamId,userId'])->get();
            foreach ($activities as $activity) {
                if (Js::truthy($activity->responsibleId)) {
                    $notifyIds[$activity->responsibleId] = true;
                }
                foreach ($activity->responsibleTeam?->members ?? [] as $member) {
                    $notifyIds[$member->userId] = true;
                }
                foreach ($activity->participants as $participant) {
                    $notifyIds[$participant->userId] = true;
                }
            }
            $legal = $activities->filter(static fn ($a) => $a->type === 'DEADLINE' || $a->type === 'HEARING')->pluck('id')->values()->all();
            if ($legal !== []) {
                Activity::query()->whereIn('id', $legal)->update(['deletedAt' => $now]);
            }
            Activity::query()->where('matterId', $id)->whereIn('type', ['TASK', 'EVENT'])->update(['matterId' => null] + $restricted);
            Movement::query()->where('matterId', $id)->delete();
            Demand::query()->where('matterId', $id)->delete();
            MatterInstance::query()->where('matterId', $id)->delete();
            MatterParty::query()->where('matterId', $id)->delete();
            LawsuitMonitor::query()->where('matterId', $id)->delete();
            Consultation::query()->where('matterId', $id)->update(['matterId' => null] + $restricted);
            Document::query()->where('matterId', $id)->update(['matterId' => null] + $restricted);
            Matter::query()->where('parentMatterId', $id)->update(['parentMatterId' => null]);
            Honorary::query()->where('matterId', $id)->whereNull('deletedAt')->update(['deletedAt' => $now]);
            Expense::query()->where('matterId', $id)->whereNull('deletedAt')->update(['deletedAt' => $now]);
            $this->updateMatter($id, ['deletedAt' => $now, 'parentMatterId' => null, 'isMonitored' => false, 'version' => self::bumpVersion()]);

            return count($legal);
        });

        foreach (ActivityUtils::responsibleUserIds($m->responsibleId, $m->responsibleTeamId) as $userId) {
            $notifyIds[$userId] = true;
        }
        unset($notifyIds[Ctx::userId()]);
        $actor = Ctx::get()->userName ?? ($this->userNames([Ctx::userId()])[Ctx::userId()] ?? 'Um usuário');
        $this->createAlerts(array_map('strval', array_keys($notifyIds)), [
            'category' => 'LAWSUIT',
            'title' => 'Processo '.mb_strtolower(Enums::MATTER_TYPE_LABEL[$m->type], 'UTF-8')." excluído: {$m->title}",
            'body' => "$actor excluiu o processo. Prazos e audiências vinculados também foram excluídos.",
            'link' => null,
        ], $m);
        $this->audit->log(['action' => 'matter.delete', 'entity' => 'Matter', 'entityId' => $id, 'before' => ['title' => $m->title, 'type' => $m->type, 'status' => $m->status], 'after' => ['deletedActivities' => $deletedActivities]]);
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
        if ($candidates === []) {
            return;
        }
        $tenantId = Ctx::tenantId();
        $members = Membership::admin()->where('tenantId', $tenantId)->whereIn('userId', $candidates)->where('status', 'ACTIVE')->where('isCustomerPortal', false)
            ->whereHas('user', static fn ($u) => $u->where('isActive', true))
            ->get(['userId', 'profile', 'isAdmin', 'canAccessFinancial', 'canAccessHonoraries']);
        $teamId = data_get($matter, 'teamId');
        $inTeam = Js::truthy($teamId) ? array_flip(TeamMember::query()->where('teamId', $teamId)->whereIn('userId', $candidates)->pluck('userId')->all()) : [];
        $userIds = [];
        foreach ($members as $member) {
            if (Permissions::canViewMatter(MemberCtx::from($member, isset($inTeam[$member->userId]) ? [$teamId] : []), $matter)) {
                $userIds[] = $member->userId;
            }
        }
        if (Js::truthy($a['prefKey'] ?? null)) {
            $userIds = AlertsService::withInApp($userIds, $a['prefKey']);
        }
        if ($userIds === []) {
            return;
        }
        $alertIds = array_combine($userIds, array_map(static fn () => Cuid::generate(), $userIds));
        Alert::insertRows(array_map(static fn ($userId) => ['id' => $alertIds[$userId], 'tenantId' => $tenantId, 'userId' => $userId, 'category' => $a['category'], 'title' => $a['title'], 'body' => $a['body'] ?? null, 'link' => $a['link'] ?? null, 'important' => Js::truthy($a['important'] ?? null)], $userIds));
        // O push que abre o processo reconfere o acesso a ele no envio. O da exclusão (sem link) só reconfere o vínculo: o
        // processo já saiu e o acesso foi conferido acima.
        $scope = ['prefKey' => $a['prefKey'] ?? null, 'matterId' => Js::truthy($a['link'] ?? null) ? data_get($matter, 'id') : null];
        foreach ($userIds as $userId) {
            try {
                $this->events->publish($userId, 'alert.created', ['category' => $a['category'], 'title' => $a['title'], 'link' => $a['link'] ?? null]);
            } catch (Throwable) {
                // Tempo real é melhor esforço.
            }
            $this->push->queue($tenantId, $userId, [$alertIds[$userId]], $scope);
        }
    }

    // ------------------------------------------------------------------ partes

    public function listParties(string $id): array
    {
        return $this->get($id)['parties'];
    }

    public function addParty(string $id, array $p): array
    {
        $this->getEditable($id);
        if (Js::truthy($p['contactId'] ?? null) && ! Contact::query()->where('id', $p['contactId'])->whereNull('deletedAt')->exists()) {
            throw Errors::field('contactId', 'Contato não encontrado');
        }
        if (Js::truthy($p['roleId'] ?? null) && ! $this->roleExists($p['roleId'])) {
            throw Errors::field('roleId', 'Qualificação inválida');
        }
        Db::tx(function () use ($id, $p) {
            if ($p['isClient'] && $p['isMainClient']) {
                MatterParty::query()->where('matterId', $id)->update(['isMainClient' => false]);
            }
            $hasMain = MatterParty::query()->where('matterId', $id)->where('isMainClient', true)->count() > 0;
            $this->writeParties($id, [['isMainClient' => $p['isClient'] && ($p['isMainClient'] || ! $hasMain)] + $p]);
            $this->updateMatter($id, ['version' => self::bumpVersion()]);
        });

        return $this->listParties($id);
    }

    public function updateParty(string $id, string $partyId, array $p): array
    {
        $this->getEditable($id);
        $existing = MatterParty::query()->where('id', $partyId)->where('matterId', $id)->first();
        if (! $existing) {
            throw Errors::notFound('Parte não encontrada.');
        }
        // Mesma regra de addParty: trocar a parte para um contato excluído recriaria o vínculo com ele.
        if (Js::truthy($p['contactId'] ?? null) && $p['contactId'] !== $existing->contactId && ! Contact::query()->where('id', $p['contactId'])->whereNull('deletedAt')->exists()) {
            throw Errors::field('contactId', 'Contato não encontrado');
        }
        if (Js::truthy($p['roleId'] ?? null) && ! $this->roleExists($p['roleId'])) {
            throw Errors::field('roleId', 'Qualificação inválida');
        }
        Db::tx(function () use ($id, $partyId, $p, $existing) {
            MatterParty::query()->where('id', $partyId)->delete();
            if ($p['isClient'] && $p['isMainClient']) {
                MatterParty::query()->where('matterId', $id)->update(['isMainClient' => false]);
            }
            $this->writeParties($id, [$p], $partyId, $existing->pole);
            $this->ensureClient($id);
            $this->updateMatter($id, ['version' => self::bumpVersion()]);
        });

        return $this->listParties($id);
    }

    public function removeParty(string $id, string $partyId): array
    {
        $this->getEditable($id);
        $existing = MatterParty::query()->where('id', $partyId)->where('matterId', $id)->first();
        if (! $existing) {
            throw Errors::notFound('Parte não encontrada.');
        }
        if ($existing->isClient && MatterParty::query()->where('matterId', $id)->where('isClient', true)->count() <= 1) {
            throw Errors::rule('MATTER_NEEDS_CLIENT', 'O processo precisa ter ao menos um cliente.');
        }
        Db::tx(function () use ($id, $partyId) {
            MatterParty::query()->where('id', $partyId)->delete();
            $this->ensureClient($id);
            $this->updateMatter($id, ['version' => self::bumpVersion()]);
        });

        return $this->listParties($id);
    }

    private function ensureClient(string $matterId): void
    {
        $clients = MatterParty::query()->where('matterId', $matterId)->where('isClient', true)->get();
        if ($clients->isNotEmpty() && ! $clients->contains('isMainClient', true)) {
            MatterParty::query()->where('id', $clients[0]->id)->update(['isMainClient' => true]);
        }
    }

    // ------------------------------------------------------------------ apensos

    public function attach(string $parentId, string $childId): array
    {
        if ($parentId === $childId) {
            throw Errors::rule('MATTER_ATTACH_SELF', 'Um processo não pode ser apensado a ele mesmo.');
        }
        $this->getEditable($parentId);
        $child = $this->getVisible($childId);
        if (! Permissions::canEditRecord(Ctx::member(), $child)) {
            throw Errors::forbidden();
        }
        // Evita ciclos: o "pai" não pode estar abaixo do "filho".
        $cursor = $parentId;
        for ($i = 0; $cursor && $i < 50; $i++) {
            if ($cursor === $childId) {
                throw Errors::rule('MATTER_ATTACH_CYCLE', 'Este processo já está apensado a este.');
            }
            $cursor = Matter::query()->where('id', $cursor)->first(['parentMatterId'])?->parentMatterId;
        }
        $this->updateMatter($childId, ['parentMatterId' => $parentId]);
        $this->audit->log(['action' => 'matter.attach', 'entity' => 'Matter', 'entityId' => $childId, 'after' => ['parentMatterId' => $parentId]]);

        return $this->get($parentId);
    }

    public function detach(string $id): array
    {
        $m = $this->getEditable($id);
        if (! Js::truthy($m->parentMatterId)) {
            throw Errors::rule('MATTER_NOT_ATTACHED', 'Este processo não está apensado a outro.');
        }
        $this->updateMatter($id, ['parentMatterId' => null]);
        $this->audit->log(['action' => 'matter.detach', 'entity' => 'Matter', 'entityId' => $id, 'before' => ['parentMatterId' => $m->parentMatterId]]);

        return $this->get($id);
    }

    // ------------------------------------------------------------------ instâncias, recursos/desdobramentos e vínculo com tribunal

    public function listInstances(string $id): array
    {
        $m = $this->getVisible($id);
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
        $m = $this->getEditable($id);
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
            $moves = ($found['instance'] ?? null) === $b['instance'] && Js::truthy($found['provenance']['complete'] ?? null) && isset($found['movements'])
                ? $found['movements']
                : $this->court->fetchMovements($cnj, $court->code, null, ['grade' => $grade]);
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
        $m = $this->getEditable($id);
        if ($m->type !== 'LAWSUIT') {
            throw Errors::rule('MATTER_NOT_LAWSUIT', 'Somente processos judiciais possuem instância.');
        }
        $this->updateMatter($id, ['instance' => $instance, 'version' => self::bumpVersion()]);

        return $this->get($id);
    }

    public function monitorInstance(string $id, string $instanceId, bool $enabled): array
    {
        $matter = $this->getEditable($id);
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
        $matter = $this->getEditable($id);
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

        return $this->get($id) + ['quota' => $this->limits->monitoringQuota()];
    }

    public function unlinkCourt(string $id): array
    {
        $this->getEditable($id);
        Db::tx(function () use ($id) {
            $tenantId = Ctx::tenantId();
            $this->limits->deactivateMonitoring($id);
            MatterInstance::query()->where('tenantId', $tenantId)->where('matterId', $id)->update(['isMonitored' => false]);
            Matter::query()->where('id', $id)->where('tenantId', $tenantId)->update(['isMonitored' => false, 'monitorStatus' => null, 'version' => self::bumpVersion()]);
            $this->audit->log(['action' => 'matter.unlink_court', 'entity' => 'Matter', 'entityId' => $id], 'pgsql');
        });

        return $this->get($id);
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
        $this->updateMatter($matterId, ['lastMovementAt' => $last]);
    }

    // ------------------------------------------------------------------ ações em lote (assíncronas)

    /** @return list<string> */
    private function validateBulk(array $b): array
    {
        $ids = array_values(array_unique($b['ids']));
        $visible = Matter::query()->whereIn('id', $ids)->whereNull('deletedAt')->where($this->visibilityWhere())->count();
        if ($visible !== count($ids)) {
            throw Errors::notFound('Processo não encontrado.');
        }
        if ($b['action'] === 'CHANGE_CLIENT' && ! Contact::query()->where('id', $b['params']['clientId'])->whereNull('deletedAt')->exists()) {
            throw Errors::field('params.clientId', 'Contato não encontrado');
        }
        if ($b['action'] === 'CHANGE_RESPONSIBLE') {
            $membership = Membership::admin()->where('tenantId', Ctx::tenantId())->where('userId', $b['params']['responsibleId'])->first();
            if (! $membership || $membership->status !== 'ACTIVE' || $membership->isCustomerPortal) {
                throw Errors::field('params.responsibleId', 'Responsável inválido');
            }
        }
        if (Js::truthy($b['params']['roleId'] ?? null) && ! StakeholderRole::query()->where('id', $b['params']['roleId'])->exists()) {
            throw Errors::field('params.roleId', 'Qualificação inválida');
        }

        return $ids;
    }

    public function enqueueBulk(array $b): array
    {
        $ids = $this->validateBulk($b);
        $data = ['action' => $b['action'], 'ids' => $ids, 'params' => $b['params']];
        if (Ctx::get()->impersonatedBy) {
            $data['impersonationSessionId'] = Ctx::get()->sessionId;
        }
        $job = $this->jobs->enqueue(self::BULK_JOB, $data, ['attempts' => 1]);
        $this->audit->log(['action' => 'matter.bulk.'.strtolower($b['action']), 'entity' => 'Matter', 'after' => ['ids' => $ids, 'params' => $b['params'], 'jobId' => $job['id']]]);

        return ['jobId' => $job['id']];
    }

    /** Handler do job `matters.bulk`. */
    public function runQueuedBulk(array $data, JobHandle $job): array
    {
        $parsed = Schemas::matterBulk()->safeParse($data);
        if (! $parsed['success']) {
            throw Errors::notFound('Tarefa inválida.');
        }

        return $this->runAsJobUser($data, $job, function () use ($parsed, $job) {
            $input = $parsed['data'];
            $ids = $this->validateBulk($input);
            $result = $this->runBulk(['ids' => $ids] + $input, $job);
            $this->audit->log(['action' => 'matter.bulk.done', 'entity' => 'Matter', 'after' => ['jobId' => $job->id, 'action' => $input['action'], 'ids' => $ids, 'done' => $result['done'], 'failed' => $result['failed']]]);

            return $result;
        });
    }

    /** A fila transporta identidade, não autoridade: vínculo e equipes são revalidados no consumo. */
    public function runAsJobUser(array $data, JobHandle $job, callable $fn): mixed
    {
        $tenantId = $data['__tenantId'] ?? null;
        $userId = $data['__userId'] ?? null;
        if (! is_string($tenantId) || ! is_string($userId)) {
            throw Errors::notFound('Tarefa inválida.');
        }
        $membership = Membership::admin()->where('tenantId', $tenantId)->where('userId', $userId)->where('status', 'ACTIVE')->where('isCustomerPortal', false)
            ->whereHas('user', static fn ($u) => $u->where('isActive', true))
            ->with('tenant')->first();
        $tenant = $membership?->tenant;
        $impersonation = null;
        if (array_key_exists('impersonationSessionId', $data)) {
            if (! is_string($data['impersonationSessionId'])) {
                throw Errors::forbidden();
            }
            $now = Carbon::now();
            $session = Session::admin()->where('id', $data['impersonationSessionId'])->where('userId', $userId)->where('tenantId', $tenantId)
                ->where('impersonatedBy', $userId)->where('impersonationMode', 'READ_WRITE')->whereNull('revokedAt')
                ->where('expiresAt', '>', $now)->where('absoluteExpiresAt', '>', $now)->where('impersonationEndsAt', '>', $now)
                ->with('user')->first();
            $firstSuperAdminId = InstallationState::admin()->where('id', 1)->value('firstSuperAdminId');
            $access = ['platformAreas' => $session?->user->platformAreas ?? [], 'isPrimarySuperAdmin' => $firstSuperAdminId === $userId];
            if (! $session?->user->isActive || $session->user->platformRole !== 'SUPER_ADMIN'
                || ! Permissions::hasPlatformPermission($session->user->platformRole, 'platform.impersonate', $access) || ! Permissions::hasPlatformArea($access, 'CLIENTS')) {
                throw Errors::forbidden();
            }
            $tenant = Tenant::admin()->find($tenantId);
            $impersonation = ['platformRole' => 'SUPER_ADMIN', 'impersonatedBy' => $userId, 'impersonationMode' => 'READ_WRITE'];
        }
        if ((! $membership && ! $impersonation) || ! $tenant || $tenant->deletedAt || in_array($tenant->status, ['SUSPENDED', 'CANCELED'], true)
            || ($tenant->status === 'TRIAL' && $tenant->trialEndsAt && $tenant->trialEndsAt->lt(Carbon::now()))) {
            throw Errors::forbidden();
        }
        $teamIds = TeamMember::admin()->where('tenantId', $tenantId)->where('userId', $userId)->pluck('teamId')->all();
        $member = $impersonation
            ? new MemberCtx($userId, 'COORDINATOR', true, true, true, [])
            : MemberCtx::from($membership, $teamIds);
        $ctx = new RequestCtx("job_{$job->id}");
        $ctx->tenantId = $tenantId;
        $ctx->userId = $userId;
        $ctx->member = $member;
        foreach ($impersonation ?? [] as $field => $value) {
            $ctx->{$field} = $value;
        }

        return Ctx::run($ctx, $fn);
    }

    /** Executa cada item da ação em lote com o contexto do escritório e do usuário. */
    public function runBulk(array $data, ?JobHandle $job = null): array
    {
        $done = 0;
        $errors = [];
        $total = count($data['ids']);
        foreach ($data['ids'] as $i => $id) {
            try {
                $this->applyBulk($data['action'], $id, $data['params']);
                $done++;
            } catch (Throwable $e) {
                $title = Matter::query()->where('id', $id)->value('title');
                $errors[] = ['id' => $id] + ($title !== null ? ['title' => $title] : []) + ['message' => $e->getMessage()];
            }
            try {
                $job?->updateProgress((int) floor((($i + 1) / $total) * 100 + 0.5));
            } catch (Throwable) {
                // Progresso é opcional.
            }
        }

        return ['action' => $data['action'], 'total' => $total, 'done' => $done, 'failed' => count($errors), 'errors' => $errors];
    }

    private function applyBulk(string $action, string $id, array $p): void
    {
        switch ($action) {
            case 'MARK_IMPORTANT':
            case 'UNMARK_IMPORTANT':
                $this->setImportant($id, $action === 'MARK_IMPORTANT');
                break;
            case 'CLOSE':
                $this->setStatus($id, 'CLOSED');
                break;
            case 'ACTIVATE':
                $this->setStatus($id, 'ACTIVE');
                break;
            case 'DELETE':
                $this->remove($id);
                break;
            case 'CHANGE_RESPONSIBLE':
                $this->getEditable($id);
                $this->updateMatter($id, ['responsibleId' => $p['responsibleId'], 'responsibleTeamId' => null, 'version' => self::bumpVersion()]);
                break;
            case 'CHANGE_CLIENT':
                $this->getEditable($id);
                Db::tx(function () use ($id, $p) {
                    $main = MatterParty::query()->where('matterId', $id)->where('isClient', true)->orderByDesc('isMainClient')->first();
                    MatterParty::query()->where('matterId', $id)->where('isClient', true)->delete();
                    MatterParty::query()->where('matterId', $id)->where('contactId', $p['clientId'])->delete();
                    MatterParty::query()->create(['tenantId' => Ctx::tenantId(), 'matterId' => $id, 'contactId' => $p['clientId'], 'roleId' => $p['roleId'] ?? $main?->roleId, 'isClient' => true, 'isMainClient' => true]);
                    Contact::query()->where('id', $p['clientId'])->where('isClient', false)->update(['isClient' => true]);
                    $this->updateMatter($id, ['version' => self::bumpVersion()]);
                });
                break;
            case 'CREATE_MONITORS':
                $m = $this->getVisible($id);
                if ($m->isMonitored && $m->monitorStatus !== 'FAILED') {
                    return;
                }
                $this->linkCourt($id);
                break;
            case 'UNLINK':
                $this->unlinkCourt($id);
                break;
        }
    }
}
