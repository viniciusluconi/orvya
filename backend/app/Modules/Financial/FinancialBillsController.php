<?php

namespace App\Modules\Financial;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequireOffice;
use App\Core\Http\Attributes\RequirePlanFunction;
use App\Core\Http\Controller;
use App\Core\Shared\Schemas\Common;
use App\Core\Validation\Z;

/** Central de cobrança e faturas (financial.controller.ts). */
#[RequireOffice('financial.access')]
#[RequirePlanFunction('financial')]
class FinancialBillsController extends Controller
{
    public function __construct(private BillsService $bills) {}

    public function toBill()
    {
        $q = (array) $this->query(Common::flatQuerySchema());

        return $this->bills->toBill($q['q'] ?? null);
    }

    public function toBillClient(string $clientId)
    {
        return $this->bills->toBillClient($clientId);
    }

    #[HttpCode(200)]
    public function preview()
    {
        return $this->bills->preview($this->body(Schemas::previewSchema()));
    }

    public function create()
    {
        return $this->bills->create($this->body(Schemas::billCreateSchema()));
    }

    public function list()
    {
        return $this->bills->list($this->query(Schemas::billListQuery()));
    }

    public function get(string $id)
    {
        return $this->bills->get($id);
    }

    #[HttpCode(200)]
    public function markPaid(string $id)
    {
        $body = $this->body(Schemas::markPaidSchema()->extend(['cancelCharge' => Z::boolean()->optional()]));

        return $this->bills->markPaid($id, $body['date'], $body['accountId'], cancelCharge: $body['cancelCharge'] ?? null);
    }

    #[HttpCode(200)]
    public function reopen(string $id)
    {
        return $this->bills->reopen($id);
    }

    #[HttpCode(200)]
    public function cancel(string $id)
    {
        return $this->bills->cancel($id);
    }

    public function pdf(string $id)
    {
        return $this->bills->pdf($id, $this->query(Schemas::billPdfQuery())['layout']);
    }
}
