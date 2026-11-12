<?php

namespace App\Modules\Subscription;

use App\Core\Context\Ctx;
use App\Core\Http\Attributes\AllowReadOnly;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequireOffice;
use App\Core\Http\Controller;

/** Plano de uso do escritório (doc 01 §3.21, doc 04 B.2, doc 06 §A.5): somente administradores. */
#[RequireOffice('plan.manage')]
class SubscriptionController extends Controller
{
    public function __construct(private SubscriptionService $svc) {}

    public function current()
    {
        return $this->svc->current();
    }

    public function invoices()
    {
        return $this->svc->invoices();
    }

    public function pix(string $id)
    {
        return $this->svc->invoicePix($id, Ctx::tenantId());
    }

    public function boleto(string $id)
    {
        return $this->svc->invoiceBoleto($id, Ctx::tenantId());
    }

    /** Paga a fatura com o cartão digitado no Orvya: os dados seguem só para o Asaas, sem tokenização nem gravação. */
    #[AllowReadOnly]
    #[HttpCode(200)]
    public function payWithCard(string $id)
    {
        return $this->svc->payInvoiceWithCard($id, $this->body(Schemas::cardPayment()), Ctx::tenantId());
    }

    #[AllowReadOnly]
    #[HttpCode(200)]
    public function previewCheckout()
    {
        return $this->svc->previewCheckout($this->body(Schemas::checkoutPreview()));
    }

    #[AllowReadOnly]
    #[HttpCode(200)]
    public function checkout()
    {
        return $this->svc->checkout($this->body(Schemas::checkout()));
    }

    /** Desiste da contratação aguardando pagamento e volta ao estado anterior (trial, plano gratuito etc.). */
    #[AllowReadOnly]
    public function abandonCheckout()
    {
        return $this->svc->abandonCheckout(Ctx::tenantId(), 'TENANT');
    }

    #[AllowReadOnly]
    #[HttpCode(200)]
    public function previewChangePlan()
    {
        return $this->svc->previewChangePlan(Ctx::tenantId(), $this->body(Schemas::changePlan()), 'TENANT');
    }

    #[AllowReadOnly]
    #[HttpCode(200)]
    public function changePlan()
    {
        return $this->svc->changePlan(Ctx::tenantId(), $this->body(Schemas::changePlan()), 'TENANT');
    }

    #[AllowReadOnly]
    #[HttpCode(200)]
    public function cancel()
    {
        $b = $this->body(Schemas::cancelSubscription());

        return $this->svc->cancel(Ctx::tenantId(), ['when' => 'PERIOD_END', 'reason' => $b['reason'], 'detail' => $b['detail'] ?? null]);
    }

    #[AllowReadOnly]
    #[HttpCode(200)]
    public function reactivate()
    {
        return $this->svc->undoCancel(Ctx::tenantId());
    }

    #[AllowReadOnly]
    public function cancelScheduled()
    {
        return $this->svc->cancelScheduledChange(Ctx::tenantId());
    }

    #[AllowReadOnly]
    #[HttpCode(200)]
    public function billingType()
    {
        return $this->svc->setBillingType(Ctx::tenantId(), $this->body(Schemas::billingType())['billingType']);
    }
}
