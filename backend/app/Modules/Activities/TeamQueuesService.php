<?php

namespace App\Modules\Activities;

use App\Core\Context\Ctx;
use App\Core\Context\MemberCtx;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Services\MailService;
use App\Models\Activity;
use App\Models\Membership;
use App\Models\TaskList;
use App\Models\Team;
use App\Models\TeamMember;
use App\Models\User;
use App\Modules\Alerts\AlertsService;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\DB;

/**
 * Filas da equipe: uma lista de tarefas compartilhada com os membros de uma equipe.
 *
 * - A tarefa criada na fila entra sem responsável, com a equipe como responsável, até alguém clicar em "Pegar".
 * - O gestor (administrador, coordenador ou quem criou a fila) distribui uma a uma ou em rodízio entre os membros
 *   ativos, continuando de onde parou (`lastAssignedUserId`).
 * - A fila aparece em Tarefas para os membros da equipe; as tarefas seguem a visibilidade de sempre (processo e
 *   atendimento), então ninguém vê, pela fila, o que não veria hoje.
 */
class TeamQueuesService
{
    private const DISTRIBUTE_BATCH = 500;

    private const DISTRIBUTE_SCAN = 5000;

    public function __construct(private AuditService $audit, private AlertsService $alerts, private ActivitiesService $activities) {}

    /** Quem gerencia a fila: administrador, coordenador ou quem a criou. */
    public static function canManage(MemberCtx $m, TaskList $list): bool
    {
        return $m->isAdmin || $m->profile === 'COORDINATOR' || $list->ownerId === $m->userId;
    }

    /** Pode criar fila: administrador ou coordenador. */
    public static function canCreate(MemberCtx $m): bool
    {
        return $m->isAdmin || $m->profile === 'COORDINATOR';
    }

    public function create(string $name, string $teamId): TaskList
    {
        $m = Ctx::member();
        if (! self::canCreate($m)) {
            throw Errors::forbidden('Só administradores e coordenadores criam filas da equipe.');
        }
        $team = Team::query()->where('id', $teamId)->withCount('members')->first();
        if (! $team) {
            throw Errors::field('teamId', 'Equipe não encontrada.');
        }
        if (! $team->members_count) {
            throw Errors::field('teamId', 'A equipe não tem membros.');
        }
        $max = TaskList::query()->where('ownerId', $m->userId)->max('sortOrder');
        $list = TaskList::query()->create(['tenantId' => Ctx::tenantId(), 'ownerId' => $m->userId, 'name' => $name, 'isDefault' => false, 'sortOrder' => ($max ?? 0) + 1, 'teamId' => $team->id]);
        $this->audit->log(['action' => 'taskList.queue.create', 'entity' => 'TaskList', 'entityId' => $list->id, 'after' => ['name' => $name, 'teamId' => $team->id]]);

        return $list;
    }

    /** "Pegar": a tarefa da fila, ainda sem responsável, passa para quem clicou (membro da equipe). */
    public function claim(string $activityId): array
    {
        $m = Ctx::member();
        [$a, $list] = $this->queued($activityId);
        if (! $this->isMember($list->teamId, $m->userId)) {
            throw Errors::forbidden('Só os membros da equipe pegam tarefas da fila.');
        }
        $taken = Activity::query()->where('id', $a->id)->where('status', 'OPEN')->whereNull('responsibleId')->whereNull('deletedAt')
            ->update(self::assignment($m->userId));
        if (! $taken) {
            throw Errors::conflict('QUEUE_TAKEN', 'Alguém já pegou esta tarefa.');
        }
        $this->activities->history($a->id, (Ctx::get()->userName ?? 'Alguém').' pegou a tarefa da fila.');

        return $this->activities->detail($a->id);
    }

    /** O gestor passa a tarefa da fila para um membro da equipe (ou troca quem pegou). */
    public function assign(string $activityId, string $userId): array
    {
        $m = Ctx::member();
        [$a, $list] = $this->queued($activityId);
        if (! self::canManage($m, $list)) {
            throw Errors::forbidden('Só o gestor da fila distribui as tarefas.');
        }
        if (! $this->isMember($list->teamId, $userId)) {
            throw Errors::field('userId', 'Escolha um membro ativo da equipe.');
        }
        // Quem recebe precisa ver a tarefa (processo ou atendimento restrito): senão, ficaria responsável sem abri-la.
        if (! self::sees($userId, $a->id)) {
            throw Errors::field('userId', 'Este membro não vê a tarefa (processo ou atendimento restrito).');
        }
        Activity::query()->where('id', $a->id)->update(self::assignment($userId));
        $name = User::admin()->where('id', $userId)->value('name') ?? 'um colega';
        $this->activities->history($a->id, (Ctx::get()->userName ?? 'O gestor')." passou a tarefa da fila para $name.");
        $this->notify([$userId => [$a]]);

        return $this->activities->detail($a->id);
    }

    /**
     * Rodízio: as tarefas em aberto ainda sem responsável vão, uma a uma, para os membros ativos da equipe, na ordem dos
     * nomes, a partir de quem vem depois do último que recebeu.
     *
     * @return array{assigned: int, byUser: list<array{userId: string, name: string, count: int}>}
     */
    public function distribute(string $listId): array
    {
        $m = Ctx::member();
        $list = TaskList::query()->where('id', $listId)->whereNotNull('teamId')->first();
        if (! $list) {
            throw Errors::notFound('Fila não encontrada.');
        }
        if (! self::canManage($m, $list)) {
            throw Errors::forbidden('Só o gestor da fila distribui as tarefas.');
        }
        $members = $this->activeMembers((string) $list->teamId);
        if ($members === []) {
            throw Errors::rule('QUEUE_NO_MEMBERS', 'A equipe não tem membros ativos para receber as tarefas.');
        }
        $ids = array_keys($members);
        $last = $list->lastAssignedUserId ? array_search($list->lastAssignedUserId, $ids, true) : false;
        $next = $last === false ? 0 : ($last + 1) % count($ids);
        $byUser = [];
        foreach ($this->waiting($list) as $task) {
            // A vez é do próximo membro que vê a tarefa; se nenhum vê, ela fica na fila.
            $userId = null;
            for ($try = 0; $try < count($ids); $try++) {
                $candidate = $ids[($next + $try) % count($ids)];
                if (self::sees($candidate, $task->id)) {
                    $userId = $candidate;
                    $next = ($next + $try) % count($ids);
                    break;
                }
            }
            if ($userId === null) {
                continue;
            }
            $done = Activity::query()->where('id', $task->id)->whereNull('responsibleId')->update(self::assignment($userId));
            if (! $done) {
                continue; // Alguém pegou enquanto o rodízio rodava.
            }
            $this->activities->history($task->id, 'Rodízio da fila: tarefa passada para '.$members[$userId].'.');
            $byUser[$userId][] = $task;
            $list->lastAssignedUserId = $userId;
            $next = ($next + 1) % count($ids);
        }
        $list->save();
        $this->notify($byUser);
        $assigned = array_sum(array_map('count', $byUser));
        $this->audit->log(['action' => 'taskList.queue.distribute', 'entity' => 'TaskList', 'entityId' => $list->id, 'after' => ['assigned' => $assigned, 'byUser' => array_map('count', $byUser)]]);

        return [
            'assigned' => $assigned,
            'byUser' => array_values(array_map(static fn ($userId) => ['userId' => (string) $userId, 'name' => $members[$userId], 'count' => count($byUser[$userId])], array_keys($byUser))),
        ];
    }

    /**
     * Tarefas sem responsável da fila, em lotes. As que nenhum membro vê ficam para trás e não travam as seguintes: o
     * próximo lote começa depois delas. Até 5.000 por rodízio.
     *
     * @return \Generator<int, Activity>
     */
    private function waiting(TaskList $list): \Generator
    {
        $skipped = 0;
        for ($scanned = 0; $scanned < self::DISTRIBUTE_SCAN; $scanned += self::DISTRIBUTE_BATCH) {
            $batch = self::openTasks()->where('taskListId', $list->id)->whereNull('responsibleId')
                ->orderByRaw('"dueDate" asc nulls last')->orderBy('createdAt')->orderBy('id')
                ->offset($skipped)->limit(self::DISTRIBUTE_BATCH)->get();
            foreach ($batch as $task) {
                yield $task;
                // Atribuída, sai da busca; a que ficou sem responsável continua nela e é pulada no próximo lote.
                if (Activity::query()->where('id', $task->id)->whereNull('responsibleId')->exists()) {
                    $skipped++;
                }
            }
            if ($batch->count() < self::DISTRIBUTE_BATCH) {
                return;
            }
        }
    }

    /** Só tarefas: prazo e audiência têm as próprias regras de quem edita, e a fila não passa por cima delas. */
    private static function openTasks(): Builder
    {
        return Activity::query()->where('type', 'TASK')->where('status', 'OPEN')->whereNull('deletedAt');
    }

    /** Responsável novo, sem a equipe, e a versão sobe: uma edição aberta antes recebe conflito em vez de desfazer. */
    private static function assignment(string $userId): array
    {
        return ['responsibleId' => $userId, 'responsibleTeamId' => null, 'version' => DB::raw('"version" + 1')];
    }

    /** O membro vê a tarefa (vínculo ativo e o processo ou atendimento dela visíveis a ele)? */
    private static function sees(string $userId, string $activityId): bool
    {
        return MailService::recipientHasAccess(Ctx::tenantId(), $userId, activityId: $activityId);
    }

    /** @return array{0: Activity, 1: TaskList} */
    private function queued(string $activityId): array
    {
        $a = Activity::query()->where('id', $activityId)->where('type', 'TASK')->whereNull('deletedAt')->where(ActivityUtils::visibleActivityWhere(Ctx::member()))->first();
        $list = $a?->taskListId ? TaskList::query()->where('id', $a->taskListId)->whereNotNull('teamId')->first() : null;
        if (! $a || ! $list) {
            throw Errors::notFound('Tarefa da fila não encontrada.');
        }
        if ($a->status !== 'OPEN') {
            throw Errors::rule('QUEUE_CLOSED', 'A tarefa já foi concluída ou cancelada.');
        }

        return [$a, $list];
    }

    private function isMember(?string $teamId, string $userId): bool
    {
        return $teamId !== null && isset($this->activeMembers($teamId)[$userId]);
    }

    /** Membros ativos da equipe (fora do portal), pelo nome. @return array<string, string> */
    private function activeMembers(string $teamId): array
    {
        $ids = TeamMember::query()->where('teamId', $teamId)->pluck('userId')->all();
        $active = $ids === [] ? [] : Membership::query()->whereIn('userId', $ids)->where('status', 'ACTIVE')->where('isCustomerPortal', false)->pluck('userId')->all();
        $users = $active === [] ? collect() : User::admin()->whereIn('id', $active)->where('isActive', true)->orderBy('name')->orderBy('id')->get(['id', 'name']);

        return $users->mapWithKeys(static fn (User $u) => [$u->id => (string) $u->name])->all();
    }

    /**
     * Um aviso por tarefa, cada um com a atividade como escopo: o AlertsService confere se a pessoa a vê, e a caixa de
     * avisos esconde o aviso se ela deixar de ver. @param array<string, list<Activity>> $byUser
     */
    private function notify(array $byUser): void
    {
        $me = Ctx::userId();
        foreach ($byUser as $userId => $tasks) {
            if ($userId === $me) {
                continue;
            }
            foreach ($tasks as $task) {
                $this->alerts->notify($userId, [
                    'category' => 'TASK',
                    'prefKey' => 'tasks',
                    'email' => true,
                    'title' => 'Tarefa da fila atribuída a você',
                    'body' => 'Tarefa: '.$task->title,
                    'link' => ActivityUtils::activityLink($task->id, 'TASK'),
                    'activityId' => $task->id,
                ]);
            }
        }
    }
}
