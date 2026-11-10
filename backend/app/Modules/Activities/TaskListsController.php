<?php

namespace App\Modules\Activities;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Controller;

/** Listas de tarefas do usuário (task-lists.controller.ts). */
class TaskListsController extends Controller
{
    public function __construct(private TaskListsService $svc) {}

    public function list()
    {
        return $this->svc->list();
    }

    public function create()
    {
        return $this->svc->create($this->body(Schemas::taskList())['name']);
    }

    public function reorder()
    {
        return $this->svc->reorder($this->body(Schemas::taskListReorder())['ids']);
    }

    public function update(string $id)
    {
        return $this->svc->update($id, $this->body(Schemas::taskList())['name']);
    }

    #[HttpCode(204)]
    public function remove(string $id)
    {
        $this->svc->remove($id);
    }
}
