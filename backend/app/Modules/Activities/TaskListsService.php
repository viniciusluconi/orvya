<?php

namespace App\Modules\Activities;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Models\Activity;
use App\Models\TaskList;
use Illuminate\Support\Facades\DB;

/** Listas de tarefas do usuário (lógica de task-lists.controller.ts). */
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
        $lists = TaskList::query()->where('ownerId', $userId)->orderBy('isDefault', 'desc')->orderBy('sortOrder')->orderBy('name')->get();
        $counts = Activity::query()->whereIn('taskListId', $lists->pluck('id')->all())->whereNull('deletedAt')->where('status', 'OPEN')
            ->select('taskListId', DB::raw('count(*) as n'))->groupBy('taskListId')->toBase()->pluck('n', 'taskListId');

        return $lists->map(static fn (TaskList $l) => $l->toArray() + ['openCount' => (int) ($counts[$l->id] ?? 0)])->all();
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

    private function own(string $id): TaskList
    {
        $list = TaskList::query()->where('id', $id)->where('ownerId', Ctx::userId())->first();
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
