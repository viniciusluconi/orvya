<?php

namespace App\Modules\Activities;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Models\Activity;
use App\Models\TaskList;
use App\Models\Team;
use App\Models\TeamMember;
use Illuminate\Support\Facades\DB;

/**
 * Listas de tarefas do usuário (lógica de task-lists.controller.ts) e as filas das equipes de que ele faz parte (ou que
 * ele criou), com o que está sem responsável.
 */
class TaskListsService
{
    private function ensureDefault(string $userId): void
    {
        if (! TaskList::query()->where('ownerId', $userId)->where('isDefault', true)->exists()) {
            TaskList::query()->create(['ownerId' => $userId, 'name' => 'Lista de tarefas', 'isDefault' => true, 'sortOrder' => 0]);
        }
    }

    public function list(): array
    {
        $userId = Ctx::userId();
        $this->ensureDefault($userId);
        $teams = TeamMember::query()->where('userId', $userId)->pluck('teamId')->all();
        $lists = TaskList::query()->where(static fn ($q) => $q->where(static fn ($own) => $own->where('ownerId', $userId)->whereNull('teamId'))
            ->orWhere(static fn ($queue) => $queue->whereNotNull('teamId')->where(static fn ($w) => $w->where('ownerId', $userId)->orWhereIn('teamId', $teams))))
            ->orderBy('isDefault', 'desc')->orderByRaw('"teamId" is not null')->orderBy('sortOrder')->orderBy('name')->get();
        // Só o que a pessoa vê (a fila é compartilhada: tarefa de processo restrito não entra na conta de quem não o vê).
        $visible = ActivityUtils::visibleActivityWhere(Ctx::member());
        $open = static fn () => Activity::query()->whereIn('taskListId', $lists->pluck('id')->all())->whereNull('deletedAt')->where('status', 'OPEN')->where($visible);
        $counts = $open()->select('taskListId', DB::raw('count(*) as n'))->groupBy('taskListId')->toBase()->pluck('n', 'taskListId');
        // Sem responsável: só tarefas, as únicas que a fila distribui.
        $unassigned = $open()->where('type', 'TASK')->whereNull('responsibleId')->select('taskListId', DB::raw('count(*) as n'))->groupBy('taskListId')->toBase()->pluck('n', 'taskListId');
        $teamIds = $lists->pluck('teamId')->filter()->unique()->values()->all();
        $teamNames = $teamIds === [] ? collect() : Team::query()->whereIn('id', $teamIds)->pluck('name', 'id');
        $member = Ctx::member();

        return $lists->map(static fn (TaskList $l) => $l->toArray() + [
            'openCount' => (int) ($counts[$l->id] ?? 0),
            'isQueue' => $l->teamId !== null,
            'teamName' => $l->teamId ? ($teamNames[$l->teamId] ?? null) : null,
            'unassignedCount' => $l->teamId ? (int) ($unassigned[$l->id] ?? 0) : 0,
            'canManage' => $l->teamId ? TeamQueuesService::canManage($member, $l) : true,
        ])->all();
    }

    public function create(string $name): TaskList
    {
        $userId = Ctx::userId();
        $max = TaskList::query()->where('ownerId', $userId)->max('sortOrder');

        return TaskList::query()->create(['ownerId' => $userId, 'name' => $name, 'isDefault' => false, 'sortOrder' => ($max ?? 0) + 1]);
    }

    /** @param list<string> $ids */
    public function reorder(array $ids): array
    {
        $userId = Ctx::userId();
        $own = TaskList::query()->where('ownerId', $userId)->whereIn('id', $ids)->pluck('id')->flip();
        $i = 1;
        foreach ($ids as $id) {
            if (isset($own[$id])) {
                TaskList::query()->where('id', $id)->update(['sortOrder' => $i++]);
            }
        }

        return $this->list();
    }

    /** Lista do usuário ou fila que ele gerencia. */
    private function own(string $id): TaskList
    {
        $list = TaskList::query()->where('id', $id)->first();
        if ($list && $list->teamId !== null ? ! TeamQueuesService::canManage(Ctx::member(), $list) : $list?->ownerId !== Ctx::userId()) {
            $list = null;
        }
        if (! $list) {
            throw Errors::notFound('Lista não encontrada.');
        }

        return $list;
    }

    public function update(string $id, string $name): TaskList
    {
        $list = $this->own($id);
        $list->update(['name' => $name]);

        return $list;
    }

    public function remove(string $id): void
    {
        $list = $this->own($id);
        if ($list->isDefault) {
            throw Errors::rule('DEFAULT_LIST', 'A lista padrão não pode ser excluída.');
        }
        $default = TaskList::query()->where('ownerId', $list->ownerId)->where('isDefault', true)->first();
        // As tarefas da lista excluída passam para a lista padrão.
        if ($default) {
            Activity::query()->where('taskListId', $list->id)->update(['taskListId' => $default->id]);
        }
        $list->delete();
    }
}
