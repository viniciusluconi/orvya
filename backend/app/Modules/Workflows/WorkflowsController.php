<?php

namespace App\Modules\Workflows;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequireOffice;
use App\Core\Http\Attributes\RequirePlanFunction;
use App\Core\Http\Controller;

/** Workflows: modelos de atividades (workflows.controller.ts). */
#[RequirePlanFunction('workflows')]
class WorkflowsController extends Controller
{
    public function __construct(private WorkflowsService $svc) {}

    public function list()
    {
        return $this->svc->list();
    }

    public function get(string $id)
    {
        return $this->svc->get($id);
    }

    #[RequireOffice('admin.access')]
    public function create()
    {
        return $this->svc->create($this->body(Schemas::workflow()));
    }

    #[RequireOffice('admin.access')]
    public function update(string $id)
    {
        return $this->svc->update($id, $this->body(Schemas::workflow()), request()->header('If-Match'));
    }

    #[HttpCode(204)]
    #[RequireOffice('admin.access')]
    public function remove(string $id)
    {
        $this->svc->remove($id);
    }

    #[HttpCode(200)]
    public function preview(string $id)
    {
        return $this->svc->preview($id, $this->body(Schemas::workflowPreview()));
    }

    #[HttpCode(200)]
    public function previewDraft()
    {
        return $this->svc->previewDraft($this->body(Schemas::draftPreview()));
    }
}
