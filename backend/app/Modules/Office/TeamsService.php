<?php

namespace App\Modules\Office;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Support\MemberIdentity;
use App\Models\Activity;
use App\Models\Matter;
use App\Models\Membership;
use App\Models\SavedView;
use App\Models\TaskList;
use App\Models\Team;
use App\Models\TeamMember;
use App\Models\Tenant;
use App\Models\User;
use Closure;
use Collator;

/** Equipes (Admin › Equipe). */
class TeamsService
{
    public function __construct(private AuditService $audit) {}

    /** @param list<string> $userIds @return array<string, string> */
    private function names(array $userIds): array
    {
        if ($userIds === []) {
            return [];
        }
        $names = User::admin()->whereIn('id', $userIds)->pluck('name', 'id')->all();
        // Convidado aparece com o nome digitado aqui, nunca com o da identidade global.
        $unaccepted = Membership::query()->whereIn('userId', $userIds)->where(MemberIdentity::unaccepted())->get(['userId', 'inviteName']);
        foreach ($unaccepted as $m) {
            $names[$m->userId] = $m->inviteName ?? 'Convidado';
        }

        return $names;
    }

    /** @return list<array{id: string, name: string, createdAt: mixed, members: list<array{userId: string, name: string}>}> */
    public function list(): array
    {
        $teams = Team::query()->with('members')->orderBy('name')->get();
        $names = $this->names(array_values(array_unique($teams->flatMap(static fn ($t) => $t->members->pluck('userId'))->all())));
        $collator = new Collator('pt_BR');

        return $teams->map(static function ($t) use ($names, $collator) {
            $members = $t->members->map(static fn ($m) => ['userId' => $m->userId, 'name' => $names[$m->userId] ?? '—'])->all();
            usort($members, static fn ($a, $b) => $collator->compare($a['name'], $b['name']));

            return ['id' => $t->id, 'name' => $t->name, 'createdAt' => $t->createdAt, 'members' => $members];
        })->all();
    }

    /** Equipe com o que os membros deixam de ver se ela for excluída. */
    public function get(string $id): array
    {
        return $this->find($id) + ['usage' => [
            'restrictedMatters' => Matter::query()->where('teamId', $id)->where('visibility', 'TEAM')->where('status', 'ACTIVE')->whereNull('deletedAt')->count(),
            'queues' => TaskList::query()->where('teamId', $id)->count(),
            'sharedViews' => SavedView::query()->where('teamId', $id)->where('visibility', 'TEAM')->count(),
        ]];
    }

    private function find(string $id): array
    {
        foreach ($this->list() as $team) {
            if ($team['id'] === $id) {
                return $team;
            }
        }
        throw Errors::notFound('Equipe não encontrada.');
    }

    /**
     * Quem entra na equipe precisa estar ativo ou convidado. Quem já é da equipe e foi desativado continua nela (a
     * desativação não tira ninguém das equipes, e a reativação devolve o acesso por equipe): sem isso, a equipe não
     * poderia mais ser renomeada nem editada sem retirar a pessoa.
     *
     * @return list<string>
     */
    private function validate(array $input, ?string $exceptId = null): array
    {
        $dup = Team::query()->where('name', 'ilike', Db::likeEscape($input['name']));
        if ($exceptId) {
            $dup->where('id', '!=', $exceptId);
        }
        if ($dup->first()) {
            throw Errors::field('name', 'Já existe uma equipe com este nome.');
        }
        $ids = array_values(array_unique($input['memberIds']));
        $current = $exceptId ? TeamMember::query()->where('teamId', $exceptId)->pluck('userId')->all() : [];
        $valid = Membership::query()->whereIn('userId', $ids)->where('isCustomerPortal', false)
            ->where(static fn ($q) => $q->whereIn('status', ['ACTIVE', 'INVITED'])->orWhereIn('userId', $current))->count();
        if ($valid !== count($ids)) {
            throw Errors::field('memberIds', 'Selecione apenas usuários do escritório.');
        }

        return $ids;
    }

    /**
     * Nome único por escritório (não há índice no banco): a conferência e a gravação ficam na mesma transação, sob um
     * bloqueio do escritório, para que duas criações ou edições simultâneas com o mesmo nome não passem juntas.
     */
    private function withTeamsLock(Closure $fn): mixed
    {
        $tenantId = Ctx::tenantId();

        return Db::tx(static function () use ($fn, $tenantId) {
            Db::app()->statement('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ["$tenantId:teams"]);

            return $fn();
        });
    }

    public function create(array $input): array
    {
        $tenantId = Ctx::tenantId();
        $team = $this->withTeamsLock(function () use ($tenantId, $input) {
            $ids = $this->validate($input);
            $t = Team::query()->create(['tenantId' => $tenantId, 'name' => $input['name']]);
            TeamMember::insertRows(array_map(static fn ($userId) => ['tenantId' => $tenantId, 'teamId' => $t->id, 'userId' => $userId], $ids));
            $this->audit->log(['action' => 'team.create', 'entity' => 'Team', 'entityId' => $t->id, 'after' => ['name' => $input['name'], 'memberIds' => $ids]], 'pgsql');

            return $t;
        });

        return $this->find($team->id);
    }

    public function update(string $id, array $input): array
    {
        $before = $this->find($id);
        $tenantId = Ctx::tenantId();
        $this->withTeamsLock(function () use ($id, $tenantId, $input, $before) {
            $ids = $this->validate($input, $id);
            Team::query()->where('id', $id)->firstOrFail()->update(['name' => $input['name']]);
            TeamMember::query()->where('tenantId', $tenantId)->where('teamId', $id)->delete();
            TeamMember::insertRows(array_map(static fn ($userId) => ['tenantId' => $tenantId, 'teamId' => $id, 'userId' => $userId], $ids));
            $this->audit->log(['action' => 'team.update', 'entity' => 'Team', 'entityId' => $id, 'before' => $before, 'after' => ['name' => $input['name'], 'memberIds' => $ids]], 'pgsql');
        });

        return $this->find($id);
    }

    public function remove(string $id): void
    {
        $before = $this->find($id);
        $tenantId = Ctx::tenantId();
        $open = Activity::query()->where('responsibleTeamId', $id)->where('status', 'OPEN')->whereNull('deletedAt')->count();
        if ($open) {
            throw Errors::rule('TEAM_HAS_OPEN_ACTIVITIES', 'A equipe é responsável por '.($open === 1 ? '1 atividade em aberto' : "$open atividades em aberto").'. Transfira-as para outro responsável antes de excluir a equipe.');
        }
        $active = Matter::query()->where('responsibleTeamId', $id)->where('status', 'ACTIVE')->whereNull('deletedAt')->count();
        if ($active) {
            throw Errors::rule('TEAM_HAS_ACTIVE_MATTERS', 'A equipe é responsável por '.($active === 1 ? '1 processo ativo' : "$active processos ativos").'. Transfira-os para outro responsável antes de excluir a equipe.');
        }
        Db::tx(function () use ($id, $tenantId, $before) {
            $matters = Matter::query()->where('tenantId', $tenantId)->where(static fn ($q) => $q->where('teamId', $id)->orWhere('responsibleTeamId', $id))
                ->orderBy('id')->lockForUpdate()->get(['id', 'teamId', 'responsibleId', 'responsibleTeamId', 'createdById']);
            Matter::query()->where('tenantId', $tenantId)->where('teamId', $id)->update(['teamId' => null]);
            // O que terminou ou está na lixeira passa para quem criou. O responsável precisa ter vínculo (desativado conta): sem
            // ele, fica quem está excluindo a equipe.
            $linked = Membership::query()->where('tenantId', $tenantId)->where('isCustomerPortal', false)->pluck('userId')->flip();
            $heir = isset($linked[(string) Ctx::userId()]) ? Ctx::userId() : Tenant::query()->where('id', $tenantId)->value('ownerUserId');
            foreach (['Matter', 'Activity'] as $table) {
                Db::app()->update('UPDATE "'.$table.'" t SET "responsibleTeamId" = NULL, "responsibleId" = CASE WHEN EXISTS (SELECT 1 FROM "Membership" m WHERE m."tenantId" = t."tenantId" AND m."userId" = t."createdById" AND NOT m."isCustomerPortal") THEN t."createdById" ELSE ?::text END WHERE t."tenantId" = ? AND t."responsibleTeamId" = ?', [$heir, $tenantId, $id]);
            }
            $this->audit->logMany($matters->map(static function (Matter $m) use ($id, $linked, $heir) {
                $old = ($m->teamId === $id ? ['teamId' => $id] : []) + ($m->responsibleTeamId === $id ? ['responsibleId' => $m->responsibleId, 'responsibleTeamId' => $id] : []);

                return ['action' => 'matter.update', 'entity' => 'Matter', 'entityId' => $m->id, 'before' => $old, 'after' => array_intersect_key(['teamId' => null, 'responsibleId' => isset($linked[$m->createdById]) ? $m->createdById : $heir, 'responsibleTeamId' => null], $old)];
            })->values()->all(), 'pgsql');
            Team::query()->where('id', $id)->delete();
            $this->audit->log(['action' => 'team.delete', 'entity' => 'Team', 'entityId' => $id, 'before' => $before], 'pgsql');
        });
    }
}
