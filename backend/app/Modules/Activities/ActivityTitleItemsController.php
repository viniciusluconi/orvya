<?php

namespace App\Modules\Activities;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequireOffice;
use App\Core\Http\Controller;

/** Títulos tabelados de atividades (activity-title-items.controller.ts). */
class ActivityTitleItemsController extends Controller
{
    public function __construct(private ActivityTitleItemsService $svc) {}

    public function list(string $type)
    {
        return $this->svc->list($this->param(Schemas::activityTitleType(), $type));
    }

    public function create(string $type)
    {
        $type = $this->param(Schemas::activityTitleType(), $type);

        return $this->svc->create($type, $this->body(Schemas::activityTitleItem()));
    }

    #[RequireOffice('admin.access')]
    public function update(string $type, string $id)
    {
        $type = $this->param(Schemas::activityTitleType(), $type);

        return $this->svc->update($type, $id, $this->body(Schemas::activityTitleItem()));
    }

    #[RequireOffice('admin.access')]
    #[HttpCode(204)]
    public function remove(string $type, string $id)
    {
        $this->svc->remove($this->param(Schemas::activityTitleType(), $type), $id);
    }
}
