<?php

namespace App\Modules\Billing;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequireOffice;
use App\Core\Http\Attributes\RequirePlanFunction;
use App\Core\Http\Controller;

/** Honorários (billing.controller.ts). */
#[RequireOffice('honoraries.access')]
#[RequirePlanFunction('billing')]
class HonorariesController extends Controller
{
    public function __construct(private BillingService $billing) {}

    public function list()
    {
        return $this->billing->listHonoraries($this->query(Schemas::billingListQuery()));
    }

    public function get(string $id)
    {
        return $this->billing->getHonorary($id);
    }

    public function create()
    {
        return $this->billing->createHonoraries($this->body(Schemas::honoraryCreateSchema()));
    }

    public function update(string $id)
    {
        return $this->billing->updateHonorary($id, $this->body(Schemas::honoraryUpdateSchema()));
    }

    #[HttpCode(204)]
    public function remove(string $id)
    {
        $this->billing->deleteHonorary($id);
    }
}
