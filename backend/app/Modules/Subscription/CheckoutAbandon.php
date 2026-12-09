<?php

namespace App\Modules\Subscription;

use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Support\Js;
use App\Models\AuditLog;
use App\Models\Plan;
use App\Models\PlatformInvoice;
use App\Modules\Coupons\CouponsService;
use App\Modules\Subscription\BillingUtil as B;
use Illuminate\Support\Carbon;

/**
 * Desistência da contratação aguardando pagamento, extraída de SubscriptionService sem alteração de comportamento.
 * A ordem das operações fica intacta: recuperar a emissão em verificação, recusar se houver pagamento confirmado ou
 * em análise, remover as cobranças abertas e a recorrência no provedor e só então, numa única transação, cancelar as
 * faturas locais, devolver o uso do cupom, restaurar o estado anterior a partir do registro de auditoria do início
 * do checkout e reverter a suspensão por PAYMENT_REQUIRED.
 */
class CheckoutAbandon
{
    public function __construct(
        private AuditService $audit,
        private CouponsService $coupons,
        private TenantLifecycleService $lifecycle,
        private SubscriptionLock $lock,
        private SubscriptionLookup $lookup,
        private SubscriptionViews $views,
        private SubscriptionGateway $gateway,
    ) {}

    /**
     * Desiste da contratação aguardando pagamento: remove a recorrência e as cobranças abertas no provedor e devolve a
     * assinatura (e o escritório suspenso por PAYMENT_REQUIRED) ao estado anterior ao checkout.
     */
    public function abandonCheckout(string $tenantId, string $actor): array
    {
        return $this->lock->withLock($tenantId, function () use ($tenantId, $actor) {
            $s = $this->lookup->load($tenantId);
            if ($s->status !== 'PENDING_PAYMENT') {
                throw Errors::conflict('NO_PENDING_CHECKOUT', 'Não há contratação aguardando pagamento.');
            }
            $local = PlatformInvoice::admin()->where('subscriptionId', $s->id)->whereIn('status', B::OPEN_STATUSES)->get();
            $needsRemote = Js::truthy($s->asaasSubscriptionId) || in_array($s->asaasStatus ?? '', ['ISSUING', 'VERIFYING'], true)
                || $local->contains(static fn ($i) => Js::truthy($i->asaasPaymentId) || Js::truthy($i->externalReference));
            $gw = $needsRemote ? $this->gateway->asaas()->platform() : null;
            if ($gw) {
                $s = $this->gateway->recoverIssuingSubscription($s, $gw);
            }
            // Registros de outro ambiente (`sim_…` × real) não existem nesta conta: nada a consultar ou remover no provedor.
            $here = static fn (?string $id) => SubscriptionGateway::inEnvironment($gw, $id);
            $remote = $here($s->asaasSubscriptionId) ? B::arrList($gw->subscriptionPayments($s->asaasSubscriptionId)) : [];
            foreach ($remote as $p) {
                if (B::isPaid($p['status'] ?? null)) {
                    $this->gateway->applyRemotePayment($p);
                    throw Errors::conflict('CHECKOUT_PAID', 'O pagamento desta contratação já foi confirmado. Atualize a página para ver o plano ativo.');
                }
            }
            $analysis = static fn ($status) => $status === 'AWAITING_RISK_ANALYSIS';
            if ($local->contains(static fn ($i) => $analysis($i->status)) || array_filter($remote, static fn ($p) => $analysis($p['status'] ?? null))) {
                throw Errors::conflict('PAYMENT_IN_ANALYSIS', 'Há um pagamento em análise. Aguarde a confirmação antes de desistir da contratação.');
            }
            foreach ($remote as $p) {
                if (empty($p['deleted']) && in_array($p['status'] ?? null, ['PENDING', 'OVERDUE'], true)) {
                    $gw->deletePayment($p['id']);
                }
            }
            $remoteIds = array_column($remote, 'id');
            foreach ($local as $inv) {
                if ($here($inv->asaasPaymentId) && ! in_array($inv->asaasPaymentId, $remoteIds, true)) {
                    $gw->deletePayment($inv->asaasPaymentId);
                }
            }
            if ($here($s->asaasSubscriptionId)) {
                $gw->deleteSubscription($s->asaasSubscriptionId);
            }

            $start = AuditLog::admin()->where('action', 'subscription.checkout.start')->where('entityId', $s->id)->orderBy('createdAt', 'desc')->first();
            $before = is_array($start?->before) ? $start->before : [];
            $beforeStatus = $before['status'] ?? null;
            $status = Js::truthy($beforeStatus) && $beforeStatus !== 'PENDING_PAYMENT' ? $beforeStatus : ($s->tenant->status === 'TRIAL' ? 'TRIAL' : 'CANCELED');
            $plan = (Js::truthy($before['planId'] ?? null) ? Plan::admin()->with('prices')->find($before['planId']) : null) ?: $s->plan;
            $cycle = $before['cycle'] ?? $s->cycle;
            $tablePrice = B::planPrice($plan, $cycle);
            $contracted = $before['contractedPrice'] ?? ($tablePrice !== null ? B::fixed2($tablePrice) : null);
            $now = Carbon::now();
            Db::adminTx(function () use ($s, $before, $status, $plan, $cycle, $contracted, $now, $tenantId, $actor, $local) {
                PlatformInvoice::admin()->where('subscriptionId', $s->id)->whereIn('status', ['PENDING', 'OVERDUE'])->update(['status' => 'CANCELED', 'canceledAt' => $now, 'updatedAt' => $now]);
                // Desistir devolve o uso do cupom; um preço negociado anterior volta intacto logo abaixo.
                if (B::money2($s->customPrice) !== ($before['customPrice'] ?? null)) {
                    $this->coupons->release($tenantId, $s->customPrice);
                }
                $periodStart = $before['currentPeriodStart'] ?? null;
                $periodEnd = $before['currentPeriodEnd'] ?? null;
                SubscriptionRows::saveSub($s->id, [
                    'status' => $status, 'planId' => $plan->id, 'cycle' => $cycle, 'planVersion' => SubscriptionRows::planVersionUp(), 'contractedPrice' => $contracted,
                    'customPrice' => $before['customPrice'] ?? null, 'isComplimentary' => $before['isComplimentary'] ?? false,
                    'asaasSubscriptionId' => null, 'asaasStatus' => null, 'lastAsaasOpAt' => $now,
                    'currentPeriodStart' => Js::truthy($periodStart) ? Carbon::parse($periodStart)->utc() : ($status === 'ACTIVE' ? $now : null),
                    'currentPeriodEnd' => Js::truthy($periodEnd) ? Carbon::parse($periodEnd)->utc() : ($status === 'ACTIVE' ? B::addCycle($now, $cycle) : null),
                ] + ($status === 'CANCELED' ? ['canceledAt' => $s->canceledAt ?? $now] : []));
                if ($s->tenant->status === 'SUSPENDED' && $s->tenant->suspendedReason === 'PAYMENT_REQUIRED' && in_array($status, ['ACTIVE', 'TRIAL'], true)) {
                    $this->lifecycle->transition($tenantId, $status === 'TRIAL' ? 'TRIAL' : 'ACTIVE', 'CHECKOUT_ABANDONED');
                }
                $this->audit->log([
                    'action' => 'subscription.checkout.abandon', 'entity' => 'Subscription', 'entityId' => $s->id, 'tenantId' => $tenantId,
                    'before' => ['status' => $s->status, 'planCode' => $s->plan->code, 'cycle' => $s->cycle],
                    'after' => ['status' => $status, 'planCode' => $plan->code, 'cycle' => $cycle, 'actor' => $actor, 'invoicesCanceled' => $local->count()],
                ]);
            });

            return $this->views->subscriptionView($this->lookup->load($tenantId));
        });
    }
}
