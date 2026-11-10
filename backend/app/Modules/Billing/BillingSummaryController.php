<?php

namespace App\Modules\Billing;

use App\Core\Http\Attributes\RequireOffice;
use App\Core\Http\Controller;

/** KPIs de faturamento (billing.controller.ts). */
#[RequireOffice('honoraries.access')]
class BillingSummaryController extends Controller
{
    public function __construct(private BillingService $billing) {}

    public function summary()
    {
        return $this->billing->summary($this->query(Schemas::billingSummaryQuery()));
    }
}
