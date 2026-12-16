<?php

namespace App\Modules\Matters;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Shared\Enums;
use App\Core\Shared\Matters;
use App\Core\Shared\Permissions;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Models\Consultation;
use App\Models\Court;
use App\Models\Matter;
use App\Models\MatterParty;
use App\Models\StakeholderRole;
use App\Models\Team;
use App\Modules\Activities\ActivityUtils;
use App\Modules\Tags\TagsService;
use Collator;

/** Detalhe do processo: carrega o registro com as relações da tela e monta a resposta. */
class MatterDetail
{
    public function __construct(private MatterAccess $access) {}

    public function get(string $id): array
    {
        $this->access->getVisible($id);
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
        $names = $this->access->userNames([$m->responsibleId, $m->createdById]);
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
            'tagIds' => $m->tagIds ?? [],
            'tags' => TagsService::present($m->tagIds, TagsService::lookup([$m->tagIds])),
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
            'permissions' => $this->access->permissions($m),
        ];
    }
}
