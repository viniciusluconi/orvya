<?php

namespace App\Modules\Activities;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequireOffice;
use App\Core\Http\Controller;

/** Feriados (holidays.controller.ts). */
class HolidaysController extends Controller
{
    public function __construct(private HolidaysService $svc) {}

    public function list()
    {
        return $this->svc->list($this->query(Schemas::holidayListQuery())['year']);
    }

    #[RequireOffice('admin.access')]
    public function create()
    {
        return $this->svc->create($this->body(Schemas::holiday()));
    }

    #[RequireOffice('admin.access')]
    #[HttpCode(204)]
    public function remove(string $id)
    {
        $this->svc->remove($id);
    }
}
