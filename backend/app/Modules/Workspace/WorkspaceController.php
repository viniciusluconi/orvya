<?php

namespace App\Modules\Workspace;

use App\Core\Http\Controller;
use App\Core\Shared\Schemas\Activities;

/** Widgets da Área de trabalho (workspace.controller.ts). */
class WorkspaceController extends Controller
{
    public function __construct(private WorkspaceService $svc) {}

    public function summary()
    {
        return $this->svc->summary($this->query(Activities::myActivitiesQuery()->pick(['responsibleIds'])));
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
