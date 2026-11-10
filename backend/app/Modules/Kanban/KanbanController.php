<?php

namespace App\Modules\Kanban;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequireOffice;
use App\Core\Http\Controller;

/** Gestão kanban (kanban.controller.ts). */
class KanbanController extends Controller
{
    public function __construct(private KanbanService $svc) {}

    public function boards()
    {
        return $this->svc->boards();
    }

    public function create()
    {
        return $this->svc->create($this->body(Schemas::kanbanBoard()));
    }

    public function get(string $id)
    {
        return $this->svc->get($id);
    }

    public function update(string $id)
    {
        return $this->svc->update($id, $this->body(Schemas::kanbanBoard()));
    }

    #[HttpCode(204)]
    #[RequireOffice('admin.access')]
    public function remove(string $id)
    {
        $this->svc->remove($id);
    }

    public function cards(string $id, string $colId)
    {
        return $this->svc->cards($id, $colId, $this->query(Schemas::kanbanCardsQuery()));
    }

    public function summary(string $id)
    {
        return $this->svc->summary($id, $this->query(Schemas::kanbanCardsQuery()));
    }

    #[HttpCode(200)]
    public function move(string $activityId)
    {
        return $this->svc->move($activityId, $this->body(Schemas::kanbanMove()));
    }
}
