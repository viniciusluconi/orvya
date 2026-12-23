<?php

namespace App\Modules\Subscription;

use App\Core\Shared\Money;
use App\Core\Support\Js;
use App\Models\Plan;
use App\Models\PlatformInvoice;
use App\Models\Subscription;
use App\Modules\Subscription\BillingUtil as B;

/**
 * Serialização da assinatura e da fatura para a API, extraída de SubscriptionService sem alteração de comportamento:
 * os mesmos campos, na mesma ordem, com os mesmos arredondamentos de `BillingUtil` e a mesma derivação de
 * `simulated` e `issuanceStatus`.
 */
class SubscriptionViews
{
    /** @return array<string, mixed> */
    public static function invoiceView(PlatformInvoice $i, ?string $mode = null, mixed $tenant = null): array
    {
        return [
            'id' => $i->id,
            'tenant' => $tenant ? ['id' => B::g($tenant, 'id'), 'name' => B::g($tenant, 'name')] : null,
            'tenantId' => $i->tenantId,
            'subscriptionId' => $i->subscriptionId,
            'kind' => $i->kind,
            'description' => $i->description,
            'value' => B::money2($i->value),
            'netValue' => B::money2($i->netValue),
            'receivedValue' => B::money2($i->receivedValue),
            'refundedValue' => B::money2($i->refundedValue),
            'dueDate' => $i->dueDate,
            'status' => $i->status,
            'billingType' => $i->billingType,
            'paidAt' => $i->paidAt,
            'asaasPaymentId' => $i->asaasPaymentId,
            'invoiceUrl' => $i->invoiceUrl,
            'bankSlipUrl' => $i->bankSlipUrl,
            'identificationField' => $i->identificationField,
            'failureReason' => $i->failureReason,
            'viewedAt' => $i->viewedAt,
            'canceledAt' => $i->canceledAt,
            'createdAt' => $i->createdAt,
            'simulated' => str_starts_with((string) ($i->asaasPaymentId ?? ''), 'sim_'),
            'issuanceStatus' => Js::truthy($i->asaasPaymentId) ? 'ISSUED' : ($i->status === 'CANCELED' ? 'FAILED' : 'VERIFYING'),
        ];
    }

    /** @return array<string, mixed> */
    public function subscriptionView(Subscription $s): array
    {
        $pending = Js::truthy($s->pendingPlanId) ? Plan::admin()->where('id', $s->pendingPlanId)->first(['code', 'name']) : null;

        return [
            'id' => $s->id,
            'tenantId' => $s->tenantId,
            'status' => $s->status,
            'cycle' => $s->cycle,
            'billingType' => $s->billingType,
            'isComplimentary' => $s->isComplimentary,
            'customPrice' => B::money2($s->customPrice),
            'contractedPrice' => B::money2($s->contractedPrice),
            'value' => B::money2(B::subscriptionValue($s, $s->plan)),
            'monthlyValue' => B::money2(B::monthlyValue($s, $s->plan)),
            'currentPeriodStart' => $s->currentPeriodStart,
            'currentPeriodEnd' => $s->currentPeriodEnd,
            'cancelAt' => $s->cancelAt,
            'canceledAt' => $s->canceledAt,
            'cancelReason' => $s->cancelReason,
            'pendingPlan' => $pending ? ['code' => $pending->code, 'name' => $pending->name] : null,
            'pendingCycle' => $s->pendingCycle,
            'pendingChangeAt' => $s->pendingChangeAt ? SubscriptionRows::effectiveOn($s->pendingChangeAt) : null,
            'pendingPrice' => B::money2($s->pendingPrice),
            'asaasCustomerId' => $s->asaasCustomerId,
            'asaasSubscriptionId' => $s->asaasSubscriptionId,
            'asaasStatus' => $s->asaasStatus,
            'dunningStage' => $s->dunningStage,
            'pastDueSince' => $s->pastDueSince,
            'billingCustomer' => $s->billingCustomer,
            'plan' => ['id' => $s->plan->id, 'code' => $s->plan->code, 'name' => $s->plan->name],
        ];
    }

    public function brl(mixed $value): string
    {
        return Money::formatBRL($value);
    }
}
