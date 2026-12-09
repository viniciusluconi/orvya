<?php

namespace App\Modules\Matters;

use App\Core\Context\Ctx;
use App\Core\Context\MemberCtx;
use App\Core\Errors\Errors;
use App\Core\Shared\Permissions;
use App\Core\Support\Js;
use App\Models\Activity;
use App\Models\Matter;
use App\Models\User;
use App\Modules\Activities\ActivityUtils;
use Closure;

/** Visibilidade e acesso ao processo: cláusula da lista, busca do visível/editável, permissões e nomes de usuário. */
class MatterAccess
{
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
}
