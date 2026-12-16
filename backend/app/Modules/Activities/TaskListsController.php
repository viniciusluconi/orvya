<?php

namespace App\Modules\Activities;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Controller;
use App\Core\Validation\Z;

/** Listas de tarefas do usuário (task-lists.controller.ts). */
class TaskListsController extends Controller
{
    public function __construct(private TaskListsService $svc, private TeamQueuesService $queues) {}

    /** Nova fila da equipe (administrador ou coordenador). */
    public function createQueue()
    {
        $b = $this->body(Z::object([
            'name' => Z::string()->trim()->min(1, 'Obrigatório')->max(60, 'Máximo de 60 caracteres'),
            'teamId' => Z::string('Escolha a equipe')->min(1, 'Escolha a equipe'),
        ]));

        return $this->queues->create($b['name'], $b['teamId']);
    }

    /** Rodízio: as tarefas sem responsável vão para os membros, um de cada vez. */
    #[HttpCode(200)]
    public function distribute(string $id)
    {
        return $this->queues->distribute($id);
    }

    /** "Pegar" a tarefa da fila. */
    #[HttpCode(200)]
    public function claim(string $id)
    {
        return $this->queues->claim($id);
    }

    /** O gestor passa a tarefa da fila para um membro. */
    #[HttpCode(200)]
    public function assign(string $id)
    {
        return $this->queues->assign($id, $this->body(Z::object(['userId' => Z::string('Escolha o membro')->min(1, 'Escolha o membro')]))['userId']);
    }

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
