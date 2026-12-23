<?php

namespace App\Core\Support;

use App\Core\Context\MemberCtx;
use App\Core\Database\Db;
use App\Core\Database\Model;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Services\SessionService;
use App\Models\Activity;
use App\Models\ActivityParticipant;
use App\Models\ActivitySeries;
use App\Models\Alert;
use App\Models\Comment;
use App\Models\Consultation;
use App\Models\Document;
use App\Models\Expense;
use App\Models\Honorary;
use App\Models\Matter;
use App\Models\Membership;
use App\Models\PublicationSearch;
use App\Models\Session;
use App\Models\TaskList;
use App\Models\Team;
use App\Models\TeamMember;
use App\Models\Tenant;
use App\Models\Transfer;
use App\Models\WorkflowStep;
use App\Modules\Activities\ActivityJobsService;
use App\Modules\Activities\ActivityUtils;
use App\Modules\Alerts\AlertsService;
use App\Modules\Matters\MatterAccess;
use Closure;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Query\Builder as QueryBuilder;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as Database;

/** Exclusão do vínculo com o escritório (core/member-removal.ts). */
final class MemberRemoval
{
    /** Sob o bloqueio dos vínculos: coordenador é um perfil, não o indicador de administrador. */
    public static function assertOtherCoordinator(Membership $member): void
    {
        if ($member->profile !== 'COORDINATOR' || $member->status !== 'ACTIVE' || $member->isCustomerPortal) {
            return;
        }
        $active = Membership::admin()->where('tenantId', $member->tenantId)->where('profile', 'COORDINATOR')->where('status', 'ACTIVE')->where('isCustomerPortal', false)
            ->whereHas('user', static fn ($u) => $u->where('isActive', true))->pluck('id');
        if ($active->count() === 1 && $active->first() === $member->id) {
            throw Errors::rule('LAST_COORDINATOR', 'O escritório precisa de pelo menos um coordenador ativo. Defina outro coordenador antes de continuar.');
        }
    }

    /**
     * Chamar dentro de `Db::adminTx`, sob o bloqueio tenantId:memberships, compartilhado com alterações de acesso.
     *
     * @return array{userId: string, reassignedTo: ?string}
     */
    public static function removeOfficeMembership(string $tenantId, string $membershipId, ?string $preferredSuccessor = null): array
    {
        $member = Membership::admin()->where('id', $membershipId)->where('tenantId', $tenantId)->first();
        if (! $member) {
            throw Errors::notFound('Usuário não encontrado.');
        }
        $office = Tenant::admin()->findOrFail($tenantId);
        if ($office->ownerUserId === $member->userId) {
            throw Errors::rule('OWNER_PROTECTED', 'Transfira a titularidade do escritório antes de excluir este usuário.');
        }
        $others = Membership::admin()->where('tenantId', $tenantId)->where('userId', '!=', $member->userId)->where('isAdmin', true)
            ->where('status', 'ACTIVE')->where('isCustomerPortal', false)->whereHas('user', static fn ($q) => $q->where('isActive', true))
            ->orderBy('id')->get();
        if ($member->isAdmin && $member->status === 'ACTIVE' && ! $member->isCustomerPortal && $others->isEmpty()) {
            throw Errors::rule('LAST_ADMIN', 'O escritório precisa de pelo menos um administrador ativo.');
        }
        self::assertOtherCoordinator($member);
        $successor = $others->firstWhere('userId', $preferredSuccessor) ?? $others->firstWhere('userId', $office->ownerUserId) ?? $others->first();
        $responsible = self::responsibilitiesOf($tenantId, $member->userId);
        if (! $successor && self::hasResponsibilities($tenantId, $member->userId)) {
            throw Errors::rule('REASSIGNMENT_REQUIRED', 'Defina um administrador ativo para receber as responsabilidades antes de excluir este usuário.');
        }
        if ($successor) {
            $name = MemberIdentity::memberName($member, $member->user);
            $toRemind = [];
            $left = [
                'activities' => self::handOverActivities($responsible(Activity::class), $member, $successor, "com a saída de $name do escritório", $toRemind),
                'matters' => $responsible(Matter::class)->where('status', 'ACTIVE')->whereNull('deletedAt')->count(),
                'consultations' => $responsible(Consultation::class)->where('status', 'ACTIVE')->whereNull('deletedAt')->count(),
                'teams' => self::joinTeams($tenantId, self::teamsLeftAlone($tenantId, $member->userId, true), $member->userId, $successor->userId, $toRemind),
            ];
            $version = ['version' => Database::raw('"version" + 1')];
            $responsible(Activity::class)->update(['responsibleId' => $successor->userId] + $version);
            self::recordResponsible($member, $successor->userId, 'Matter', $responsible(Matter::class)->lockForUpdate()->pluck('id')->all());
            $responsible(Matter::class)->update(['responsibleId' => $successor->userId] + $version);
            // Responsáveis são referências ao vínculo, inclusive nos registros arquivados.
            self::recordResponsible($member, $successor->userId, 'Consultation', $responsible(Consultation::class)->lockForUpdate()->pluck('id')->all());
            $responsible(Consultation::class)->update(['responsibleId' => $successor->userId]);
            $responsible(Document::class)->update(['responsibleId' => $successor->userId]);
            $responsible(Honorary::class)->update(['responsibleId' => $successor->userId]);
            $responsible(Expense::class)->update(['responsibleId' => $successor->userId]);
            $responsible(Transfer::class)->update(['responsibleId' => $successor->userId]);
            $responsible(ActivitySeries::class)->update(['responsibleId' => $successor->userId]);
            TaskList::admin()->where('tenantId', $tenantId)->where('ownerId', $member->userId)->update(['ownerId' => $successor->userId, 'isDefault' => false]);
            WorkflowStep::admin()->where('tenantId', $tenantId)->where('responsibleUserId', $member->userId)->update(['responsibleUserId' => $successor->userId]);
        }
        Db::admin()->update('UPDATE "Comment" SET "mentions" = array_remove("mentions", ?::text) WHERE "tenantId" = ? AND ?::text = ANY("mentions")', [$member->userId, $tenantId, $member->userId]);
        Db::admin()->update('UPDATE "PublicationSearch" SET "recipientIds" = array_remove("recipientIds", ?::text) WHERE "tenantId" = ? AND ?::text = ANY("recipientIds")', [$member->userId, $tenantId, $member->userId]);
        if ($successor) {
            self::handOverPublicationSearches($tenantId, $successor->userId);
        }
        if ($successor) {
            self::remindSuccessor($toRemind, $successor->userId);
        }
        TeamMember::admin()->where('tenantId', $tenantId)->where('userId', $member->userId)->delete();
        ActivityParticipant::admin()->where('tenantId', $tenantId)->where('userId', $member->userId)->delete();
        Alert::admin()->where('tenantId', $tenantId)->where('userId', $member->userId)->delete();
        SessionService::revokeSessions(Session::admin()->where('userId', $member->userId)->where('tenantId', $tenantId)->whereNull('revokedAt'));
        Membership::admin()->where('id', $member->id)->delete();
        // Quem clicou em excluir já leu na tela que recebe tudo; quem recebe sem ter pedido é avisado.
        if ($successor && $successor->userId !== $preferredSuccessor) {
            self::notifySuccessor($tenantId, $successor->userId, "As responsabilidades de $name passaram para você", $left);
        }

        return ['userId' => $member->userId, 'reassignedTo' => $successor?->userId];
    }

    /** Registros de cada tabela por que a pessoa responde. @return Closure(class-string<Model>): Builder<Model> */
    private static function responsibilitiesOf(string $tenantId, string $userId): Closure
    {
        return static fn (string $model) => $model::admin()->where('tenantId', $tenantId)->where('responsibleId', $userId);
    }

    /** A pessoa responde por algo, sozinha ou por uma equipe que ficaria vazia: só sai se houver administrador para receber. */
    public static function hasResponsibilities(string $tenantId, string $userId): bool
    {
        $responsible = self::responsibilitiesOf($tenantId, $userId);
        foreach ([Activity::class, Matter::class, Consultation::class, Document::class, Honorary::class, Expense::class, Transfer::class] as $model) {
            if ($responsible($model)->exists()) {
                return true;
            }
        }

        return TaskList::admin()->where('tenantId', $tenantId)->where('ownerId', $userId)->exists() || self::teamsLeftAlone($tenantId, $userId) !== [];
    }

    /** Em aberto como na Agenda: registro não tem conclusão nem prazo. @param Builder<Activity>|QueryBuilder $q */
    private static function openActivity(Builder|QueryBuilder $q): void
    {
        $q->where('Activity.status', 'OPEN')->where('Activity.type', '!=', 'RECORD')->whereNull('Activity.deletedAt');
    }

    /**
     * Atividades em aberto que dependem de cada pessoa: `openActivities` soma as dela e as de equipe em que mais ninguém
     * entra no escritório. `openTeams` diz quem ainda responde por cada equipe, para contar várias pessoas saindo juntas.
     *
     * @return array<string, array{openActivities: int, ownOpenActivities: int, openTeams: list<array{id: string, openActivities: int, activeUserIds: list<string>}>}> por usuário, só quem tem alguma
     */
    public static function openActivities(string $tenantId): array
    {
        $open = static fn (string $column) => Activity::admin()->where('tenantId', $tenantId)->where(self::openActivity(...))->whereNotNull($column)
            ->groupBy($column)->selectRaw("\"$column\" as id, count(*) as n")->toBase()->pluck('n', 'id')->map(static fn ($n) => (int) $n)->all();
        $byUser = array_map(static fn (int $n) => ['openActivities' => $n, 'ownOpenActivities' => $n, 'openTeams' => []], $open('responsibleId'));
        $teams = $open('responsibleTeamId');
        $active = self::activeMembers($tenantId)->pluck('userId')->all();
        foreach (TeamMember::admin()->where('tenantId', $tenantId)->whereIn('teamId', array_keys($teams))->get(['teamId', 'userId'])->groupBy('teamId') as $teamId => $members) {
            $ids = $members->pluck('userId')->all();
            $inTeam = array_values(array_intersect($ids, $active));
            foreach ($ids as $userId) {
                $byUser[$userId] ??= ['openActivities' => 0, 'ownOpenActivities' => 0, 'openTeams' => []];
                $byUser[$userId]['openActivities'] += array_diff($inTeam, [$userId]) === [] ? $teams[$teamId] : 0;
                $byUser[$userId]['openTeams'][] = ['id' => (string) $teamId, 'openActivities' => $teams[$teamId], 'activeUserIds' => $inTeam];
            }
        }

        return $byUser;
    }

    /** Pode receber atividades de outra pessoa: entra no escritório. */
    public static function canReceive(string $tenantId, string $userId): bool
    {
        return self::activeMembers($tenantId)->where('userId', $userId)->exists();
    }

    /**
     * Passa a outra pessoa, a pedido de quem desativa, as atividades em aberto que dependiam de `$fromId`. As que `$toId` não
     * vê (processo restrito) ficam como estão: o aviso delas não chegaria. Também entra nas equipes que ficariam sem ninguém,
     * menos nas que lhe abririam processo restrito. Chamar dentro de `Db::adminTx`.
     *
     * @return array{transferred: int, kept: int, joinedTeams: list<array{id: string, name: string, openActivities: int}>, keptTeams: list<array{id: string, name: string}>}
     */
    public static function transferOpenActivities(string $tenantId, string $fromId, string $toId, ?string $actorId = null): array
    {
        $from = Membership::admin()->where('tenantId', $tenantId)->where('userId', $fromId)->firstOrFail();
        $to = self::activeMembers($tenantId)->where('userId', $toId)->firstOrFail();
        $sees = MemberCtx::from($to, TeamMember::admin()->where('tenantId', $tenantId)->where('userId', $toId)->pluck('teamId')->all());
        $alone = self::teamsLeftAlone($tenantId, $fromId, true);
        $keptTeams = self::teamsThatReveal($tenantId, $alone, $sees);
        $toRemind = [];
        $teams = self::joinTeams($tenantId, array_values(array_diff($alone, $keptTeams)), $fromId, $toId, $toRemind);
        $mine = static fn () => Activity::admin()->where('tenantId', $tenantId)->where('responsibleId', $fromId)->where(self::openActivity(...));
        $ids = $mine()->where(ActivityUtils::visibleActivityWhere($sees))->pluck('id')->all();
        $name = MemberIdentity::memberName($from, $from->user);
        $transferred = self::handOverActivities($mine()->whereIn('id', $ids), $from, $to, "com a desativação do acesso de $name", $toRemind);
        $mine()->whereIn('id', $ids)->update(['responsibleId' => $toId, 'version' => Database::raw('"version" + 1')]);
        // As próximas ocorrências das séries nascem com quem recebeu, menos as da série que ficou como estava.
        ActivitySeries::admin()->where('tenantId', $tenantId)->where('responsibleId', $fromId)->whereNotIn('id', $mine()->whereNotNull('seriesId')->select('seriesId'))->update(['responsibleId' => $toId]);
        self::remindSuccessor($toRemind, $toId);
        if ($toId !== $actorId) {
            self::notifySuccessor($tenantId, $toId, "Atividades de $name passaram para você", ['activities' => $transferred, 'matters' => 0, 'consultations' => 0, 'teams' => $teams]);
        }

        return [
            'transferred' => $transferred,
            'kept' => $mine()->count(),
            'joinedTeams' => $teams,
            'keptTeams' => Team::admin()->whereIn('id', $keptTeams)->orderBy('name')->get(['id', 'name'])->map(static fn (Team $t) => ['id' => $t->id, 'name' => $t->name])->all(),
        ];
    }

    /**
     * Atividades em aberto que mudam de mãos: a troca entra no histórico de cada uma, e o lembrete que quem assume não
     * recebeu passa a ele (`reopenReminders`).
     *
     * @param  Builder<Activity>  $activities
     * @param  list<Activity>  $toRemind
     */
    private static function handOverActivities(Builder $activities, Membership $from, Membership $successor, string $reason, array &$toRemind): int
    {
        $name = MemberIdentity::memberName($from, $from->user);
        $ids = $activities->where(self::openActivity(...))->lockForUpdate()->pluck('id')->all();
        array_push($toRemind, ...self::reopenReminders($ids, $from->userId, $successor->userId));
        $to = $successor->user->name;
        Comment::insertRows(array_map(static fn (string $id) => [
            'tenantId' => $successor->tenantId, 'activityId' => $id, 'authorId' => null, 'kind' => 'AUTOMATIC', 'mentions' => [],
            'text' => "Responsável alterado de \"$name\" para \"$to\" $reason.",
        ], $ids), 'admin');

        return count($ids);
    }

    /**
     * Lembrete já enviado das atividades que mudam de mãos, chamado antes da troca. O que só quem saiu recebeu volta a
     * valer e sai na próxima rodada. Se outra pessoa também o recebeu, não se repete para ela: a atividade volta na lista,
     * para lembrar só quem assume depois da troca (`remindSuccessor`).
     *
     * @param  list<string>  $ids
     * @return list<Activity>
     */
    private static function reopenReminders(array $ids, string $fromId, string $toId): array
    {
        $upcoming = static fn ($w) => $w->where('startAt', '>=', Carbon::now())
            ->orWhere(static fn ($o) => $o->whereNull('startAt')->where('dueDate', '>=', ActivityUtils::pureDate(ActivityUtils::spToday())));
        $reopen = [];
        $toRemind = [];
        foreach (Activity::admin()->whereIn('id', $ids)->whereNotNull('alertSentAt')->where($upcoming)->get() as $a) {
            $others = array_values(array_diff(ActivityJobsService::reminderRecipients($a), [$fromId]));
            // Envolvido, seguidor ou o administrador avisado no lugar de quem saiu.
            $reminded = ActivityJobsService::firstReachable($a, array_intersect($others, [$toId])) !== null
                || Alert::admin()->where('tenantId', $a->tenantId)->where('userId', $toId)->where('activityId', $a->id)
                    ->where('title', ActivityJobsService::reminder($a)['title'])->where('createdAt', '>=', $a->alertSentAt)->exists();
            if ($reminded) {
                continue;
            }
            if (ActivityJobsService::firstReachable($a, $others) === null) {
                $reopen[] = $a->id;
            } else {
                $toRemind[] = $a;
            }
        }
        Activity::admin()->whereIn('id', $reopen)->update(['alertSentAt' => null]);

        return $toRemind;
    }

    /** @param list<Activity> $activities */
    private static function remindSuccessor(array $activities, string $userId): void
    {
        foreach ($activities as $a) {
            self::notify($userId, ActivityJobsService::reminder($a));
        }
    }

    /**
     * Equipes da pessoa que respondem por atividade em aberto ou processo ativo e, sem ela, ficam sem ninguém que ainda
     * entre no escritório: os avisos dessas equipes não chegariam a ninguém. Com `$lock`, o mesmo bloqueio da edição de
     * equipes, que regrava os membros.
     *
     * @return list<string>
     */
    private static function teamsLeftAlone(string $tenantId, string $userId, bool $lock = false): array
    {
        if ($lock) {
            Db::admin()->select('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ["$tenantId:teams"]);
        }

        return Team::admin()->where('tenantId', $tenantId)->whereHas('members', static fn ($m) => $m->where('userId', $userId))
            ->where(static fn ($w) => $w
                ->whereExists(static fn ($q) => $q->selectRaw('1')->from('Activity')->whereColumn('Activity.responsibleTeamId', 'Team.id')->where(self::openActivity(...)))
                ->orWhereExists(static fn ($q) => $q->selectRaw('1')->from('Matter')->whereColumn('Matter.responsibleTeamId', 'Team.id')->where('Matter.status', 'ACTIVE')->whereNull('Matter.deletedAt')))
            ->whereDoesntHave('members', static fn ($m) => $m->where('userId', '!=', $userId)->whereIn('userId', self::activeMembers($tenantId)->select('userId')))
            ->orderBy('name')->pluck('id')->all();
    }

    /**
     * Equipes que abririam a `$sees` processo restrito que hoje não vê. Os da lixeira contam: podem ser restaurados.
     *
     * @param  list<string>  $teamIds
     * @return list<string>
     */
    private static function teamsThatReveal(string $tenantId, array $teamIds, MemberCtx $sees): array
    {
        $matters = static fn () => Matter::admin()->where('tenantId', $tenantId);
        $hidden = $matters()->where('visibility', '!=', 'PUBLIC')
            ->where(static fn ($w) => $w->whereIn('responsibleTeamId', $teamIds)->orWhere(static fn ($t) => $t->where('visibility', 'TEAM')->whereIn('teamId', $teamIds)))
            ->whereNotIn('id', $matters()->where(app(MatterAccess::class)->visibilityWhere($sees))->select('id'))
            ->get(['responsibleTeamId', 'teamId']);

        return array_values(array_intersect($teamIds, [...$hidden->pluck('responsibleTeamId'), ...$hidden->pluck('teamId')]));
    }

    /**
     * Quem assume entra nas equipes que ficariam sem ninguém.
     *
     * @param  list<string>  $teamIds
     * @param  list<Activity>  $toRemind
     * @return list<array{id: string, name: string, openActivities: int}>
     */
    private static function joinTeams(string $tenantId, array $teamIds, string $fromId, string $successorId, array &$toRemind): array
    {
        $joined = [];
        foreach (Team::admin()->with('members')->whereIn('id', $teamIds)->orderBy('name')->get() as $team) {
            $open = Activity::admin()->where('responsibleTeamId', $team->id)->where(self::openActivity(...))->pluck('id')->all();
            array_push($toRemind, ...self::reopenReminders($open, $fromId, $successorId));
            TeamMember::insertRows([['tenantId' => $tenantId, 'teamId' => $team->id, 'userId' => $successorId]], 'admin', true);
            $before = $team->members->pluck('userId')->all();
            app(AuditService::class)->log(['action' => 'team.update', 'entity' => 'Team', 'entityId' => $team->id, 'tenantId' => $tenantId, 'before' => ['memberIds' => $before], 'after' => ['memberIds' => [...$before, $successorId]]]);
            $joined[] = ['id' => $team->id, 'name' => $team->name, 'openActivities' => count($open)];
        }

        return $joined;
    }

    /** @param array{activities: int, matters: int, consultations: int, teams: list<array{name: string}>} $left */
    private static function notifySuccessor(string $tenantId, string $userId, string $title, array $left): void
    {
        $count = static fn (int $n, string $one, string $many) => $n === 0 ? null : ($n === 1 ? "1 $one" : number_format($n, 0, ',', '.')." $many");
        $list = static fn (array $items) => implode(' e ', array_filter([implode(', ', array_slice($items, 0, -1)), end($items) ?: '']));
        $counts = array_values(array_filter([
            $count($left['activities'], 'atividade em aberto', 'atividades em aberto'), $count($left['matters'], 'processo ativo', 'processos ativos'),
            $count($left['consultations'], 'atendimento em andamento', 'atendimentos em andamento'),
        ]));
        $teams = $left['teams'] === [] ? null : 'Você '.($counts === [] ? '' : 'também ').'entrou '.(count($left['teams']) === 1 ? 'na equipe ' : 'nas equipes ').$list(array_column($left['teams'], 'name')).', que '.(count($left['teams']) === 1 ? 'ficaria' : 'ficariam').' sem ninguém ativo.';
        if ($counts === [] && $teams === null) {
            return;
        }
        self::notify($userId, [
            'tenantId' => $tenantId,
            'category' => 'OTHER',
            'title' => $title,
            'body' => implode(' ', array_filter([$counts === [] ? null : $list($counts).'.', $teams])),
            'link' => '/app/calendar?view=list',
            'important' => true,
            'email' => true,
        ]);
    }

    /** @param array<string, mixed> $input */
    private static function notify(string $userId, array $input): void
    {
        $after = [];
        app(AlertsService::class)->notifyInTransaction($userId, $input, 'admin', $after);
        foreach ($after as $callback) {
            Database::connection('admin')->afterCommit($callback);
        }
    }

    /**
     * Pesquisa de publicações sem nenhum destinatário que ainda entre no escritório continua capturando sem avisar ninguém:
     * um administrador passa a recebê-la. `$successorId` ausente ou que não administra o escritório: o titular ou outro
     * administrador ativo. Quem já estava na lista fica, para voltar a receber se for reativado.
     */
    public static function handOverPublicationSearches(string $tenantId, ?string $successorId = null): int
    {
        $successor = self::activeAdmins($tenantId, $successorId)[0] ?? null;
        if ($successor === null) {
            return 0;
        }

        $ids = self::unattendedPublicationSearches($tenantId)->pluck('id');
        foreach ($ids as $id) {
            Db::admin()->update('UPDATE "PublicationSearch" SET "recipientIds" = array_append("recipientIds", ?::text) WHERE "id" = ?', [$successor, $id]);
        }

        return $ids->count();
    }

    /** Pesquisas ativas cujos destinatários saíram ou foram desativados. @return Builder<PublicationSearch> */
    public static function unattendedPublicationSearches(?string $tenantId = null): Builder
    {
        return PublicationSearch::admin()->where('isActive', true)->when($tenantId !== null, static fn ($q) => $q->where('tenantId', $tenantId))
            ->whereNotExists(static fn ($q) => $q->selectRaw('1')->from('Membership as m')->join('User as u', 'u.id', '=', 'm.userId')->whereColumn('m.tenantId', 'PublicationSearch.tenantId')
                ->where('m.status', 'ACTIVE')->where('m.isCustomerPortal', false)->where('u.isActive', true)->whereRaw('m."userId" = ANY("PublicationSearch"."recipientIds")'));
    }

    /**
     * Administradores que ainda entram no escritório, na ordem em que recebem o que ficou sem ninguém: `$preferredId`, o
     * titular e os demais.
     *
     * @return list<string>
     */
    public static function activeAdmins(string $tenantId, ?string $preferredId = null): array
    {
        $admins = self::activeMembers($tenantId)->where('isAdmin', true)->orderBy('id')->pluck('userId')->all();
        $first = array_intersect([$preferredId, Tenant::admin()->where('id', $tenantId)->value('ownerUserId')], $admins);

        return array_values(array_unique([...$first, ...$admins]));
    }

    /** Quem ainda entra no escritório. @return Builder<Membership> */
    public static function activeMembers(string $tenantId): Builder
    {
        return Membership::admin()->where('tenantId', $tenantId)->where('status', 'ACTIVE')->where('isCustomerPortal', false)->whereHas('user', static fn ($u) => $u->where('isActive', true));
    }

    /**
     * Troca do responsável no histórico de cada ficha.
     *
     * @param  list<string>  $ids
     */
    private static function recordResponsible(Membership $member, string $successorId, string $entity, array $ids): void
    {
        app(AuditService::class)->logMany(array_map(static fn (string $id) => [
            'action' => mb_strtolower($entity).'.update', 'entity' => $entity, 'entityId' => $id, 'tenantId' => $member->tenantId,
            'before' => ['responsibleId' => $member->userId], 'after' => ['responsibleId' => $successorId],
        ], $ids));
    }
}
