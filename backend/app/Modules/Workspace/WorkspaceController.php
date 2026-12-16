<?php

namespace App\Modules\Workspace;

use App\Core\Http\Controller;
use App\Core\Shared\Schemas\Activities;
use App\Core\Validation\Z;

/** Widgets da Área de trabalho (workspace.controller.ts). */
class WorkspaceController extends Controller
{
    public function __construct(private WorkspaceService $svc) {}

    public function summary()
    {
        return $this->svc->summary($this->query(Activities::myActivitiesQuery()->pick(['responsibleIds'])));
    }

    /** Fila do modo prazo, um a um: as atividades dos cartões "Hoje" ou "Atrasados". */
    public function run()
    {
        return $this->svc->run($this->query(Z::object(['scope' => Z::enum(['today', 'overdue'])]))['scope']);
    }

    public function calendar()
    {
        return $this->svc->calendar($this->query(Schemas::workspaceCalendarQuery()));
    }

    public function myActivities()
    {
        return $this->svc->myActivities($this->query(Activities::myActivitiesQuery()));
    }

    public function statistics()
    {
        return $this->svc->statistics();
    }

    public function reminders()
    {
        return $this->svc->reminders();
    }

    public function matters()
    {
        return $this->svc->matters();
    }
}
