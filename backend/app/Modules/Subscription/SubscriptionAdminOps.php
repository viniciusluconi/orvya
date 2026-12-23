<?php

namespace App\Modules\Subscription;

use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Support\Js;
use App\Models\PlatformInvoice;
use App\Models\Subscription;
use App\Models\Tenant;
use App\Modules\Subscription\BillingUtil as B;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Redis;

/**
 * Operações administrativas da assinatura — reativação, forma de pagamento preferida e sincronia com o provedor —
 * extraídas de SubscriptionService. A ordem entre a escrita remota e a transação
 * local, a conciliação que nunca repete emissão e as conferências de escopo de conta ficam intactas.
 */
class SubscriptionAdminOps
{
    public function __construct(
        private AuditService $audit,
        private TenantLifecycleService $lifecycle,
        private SubscriptionLock $lock,
        private SubscriptionLookup $lookup,
        private SubscriptionViews $views,
        private PlatformInvoiceWrites $invoices,
        private SubscriptionGateway $gateway,
        private Checkout $checkoutFlow,
    ) {}

    /**
     * Reativação (Super Admin): CANCELED/SUSPENDED → ativo; nova assinatura no Asaas quando há dados de cobrança.
     * Devolve o acesso que a suspensão tirou, nunca mais do que isso: quem estava em teste volta ao teste com o prazo que
     * tinha, o cancelamento agendado continua valendo e plano pago sem como cobrar é recusado.
     *
     * @param  array{planCode?: ?string, cycle?: ?string, graceDays?: int|float|null}  $input
     */
    public function reactivate(string $tenantId, array $input): array
    {
        return $this->lock->withLock($tenantId, function () use ($tenantId, $input) {
            $s = $this->lookup->load($tenantId);
            $plan = Js::truthy($input['planCode'] ?? null) ? $this->lookup->plan($input['planCode']) : $s->plan;
            $cycle = $input['cycle'] ?? $s->cycle;
            $samePlan = $s->planId === $plan->id && $cycle === $s->cycle;
            $price = $samePlan ? B::subscriptionValue($s, $s->plan) : B::planPrice($plan, $cycle);
            if ($price === null) {
                throw Errors::field('cycle', 'Este plano não está disponível neste ciclo.');
            }
            if (! $samePlan && $s->status !== 'CANCELED' && $s->cancelAt) {
                throw Errors::conflict('CANCEL_SCHEDULED', 'Desfaça o cancelamento agendado antes de trocar o plano.');
            }
            $tenantStatus = $this->statusAfterReactivation($s, $samePlan);
            $now = Carbon::now();
            $charged = ! $s->isComplimentary && $price > 0;
            $customer = is_array($s->billingCustomer) ? $s->billingCustomer : null;
            if ($charged && ($s->status === 'CANCELED' ? ! Js::truthy($customer['cpfCnpj'] ?? null) : ! $samePlan && $s->status !== 'TRIAL' && ! Js::truthy($s->asaasSubscriptionId))) {
                throw Errors::conflict('BILLING_CUSTOMER_REQUIRED', 'Falta contratar este plano: o escritório não tem cobrança configurada, e reativar assim daria acesso sem fatura. Use "Enviar contratação" na página do escritório. O acesso volta quando o pagamento for confirmado.');
            }
            $asaasSubscriptionId = $s->asaasSubscriptionId;
            $asaasStatus = $s->asaasStatus;
            $status = $s->status;
            if ($s->status === 'CANCELED') {
                $status = 'ACTIVE';
                if ($charged) {
                    $gw = $this->gateway->asaas()->platform();
                    $customerId = $this->gateway->ensureCustomer($gw, $s, $customer);
                    SubscriptionRows::saveSub($s->id, ['asaasCustomerId' => $customerId]);
                    $asaasSubscriptionId = $this->gateway->createRemoteSubscription($gw, $s, $plan, $cycle, Schemas::planBillingType($s->billingType), $customerId, $price)['remote']['id'];
                    $asaasStatus = 'ACTIVE';
                } else {
                    $asaasSubscriptionId = $asaasStatus = null;
                }
            } elseif (in_array($s->status, ['ACTIVE', 'SUSPENDED', 'PAST_DUE'], true)) {
                if (! $samePlan && Js::truthy($s->asaasSubscriptionId) && ! $s->isComplimentary) {
                    $this->gateway->updateRemoteValue($this->gateway->asaas()->platform(), $s, $price, $cycle, $plan);
                    $asaasStatus = $price > 0 ? 'ACTIVE' : 'INACTIVE';
                }
                $status = 'ACTIVE';
            }
            $graceDays = $input['graceDays'] ?? null;
            $graceUntil = Js::truthy($graceDays) ? Carbon::createFromTimestampMs($now->getTimestampMs() + (int) ($graceDays * 86400000))->utc() : null;
            Db::adminTx(function () use ($s, $status, $plan, $cycle, $price, $samePlan, $asaasSubscriptionId, $asaasStatus, $now, $graceUntil, $tenantId, $tenantStatus) {
                // Com fatura vencida, a régua volta à etapa anterior à suspensão e começa outra rodada: sem pagamento até o fim da
                // carência, ela suspende e avisa de novo. Sem nenhuma, o atraso acabou.
                $overdue = $s->status !== 'CANCELED' && PlatformInvoice::admin()->where('subscriptionId', $s->id)->where('status', 'OVERDUE')->exists();
                SubscriptionRows::saveSub($s->id, [
                    'status' => $status, 'planId' => $plan->id, 'cycle' => $cycle, 'contractedPrice' => B::fixed2($price), 'customPrice' => $samePlan ? $s->customPrice : null,
                    'planVersion' => SubscriptionRows::planVersionUp(), 'canceledAt' => null, 'asaasSubscriptionId' => $asaasSubscriptionId, 'asaasStatus' => $asaasStatus,
                    'dunningStage' => $overdue ? min($s->dunningStage, 3) : 0, 'pastDueSince' => $overdue ? $now : null,
                ] + ($s->status === 'CANCELED' ? ['cancelAt' => null, 'currentPeriodStart' => $now, 'currentPeriodEnd' => B::addCycle($now, $cycle)] : []));
                if ($graceUntil) {
                    Tenant::admin()->findOrFail($tenantId)->update(['dunningPausedUntil' => $graceUntil]);
                }
                $this->lifecycle->transition($tenantId, $tenantStatus, 'REACTIVATE');
                $this->audit->log([
                    'action' => 'tenant.reactivate', 'entity' => 'Tenant', 'entityId' => $tenantId, 'tenantId' => $tenantId,
                    'before' => ['status' => $s->tenant->status, 'subscription' => $s->status], 'after' => ['status' => $tenantStatus, 'planCode' => $plan->code, 'cycle' => $cycle, 'graceUntil' => $graceUntil],
                ]);
            });

            return $this->views->subscriptionView($this->lookup->load($tenantId));
        });
    }

    /**
     * Situação do escritório reativado. O teste continua teste, com o prazo que tinha; na contratação aguardando pagamento,
     * só volta quem contratava durante o teste, porque o acesso ao plano novo vem com o pagamento.
     */
    private function statusAfterReactivation(Subscription $s, bool $samePlan): string
    {
        if ($s->status === 'PENDING_PAYMENT') {
            $start = $this->lookup->checkoutStart($s);
            $fromTrial = $start ? (is_array($start->before) ? $start->before['status'] ?? null : null) === 'TRIAL' : $s->tenant->trialEndsAt !== null;
            if (! $fromTrial || ! $samePlan || $s->tenant->status === 'CANCELED') {
                throw Errors::conflict('CHECKOUT_PENDING', 'Há uma contratação aguardando pagamento, e o acesso volta quando ela for paga. Para reativar de outra forma, descarte antes a contratação pendente em Cobranças › Assinaturas.');
            }

            return 'TRIAL';
        }

        return $s->status === 'TRIAL' ? 'TRIAL' : 'ACTIVE';
    }

    public function setBillingType(string $tenantId, string $preferred, ?string $expectedVersion = null): array
    {
        return $this->lock->withLock($tenantId, function () use ($tenantId, $preferred, $expectedVersion) {
            $billingType = Schemas::planBillingType($preferred);
            $remoteType = B::hostedBillingType($billingType);
            $s = $this->lookup->load($tenantId);
            if (Js::truthy($expectedVersion) && SubscriptionRows::iso($s->updatedAt) !== $expectedVersion) {
                throw Errors::conflict('PREVIEW_CHANGED', 'A assinatura mudou. Confira uma nova prévia antes de confirmar.');
            }
            $gw = $this->gateway->asaas()->platform();
            // Emitida em outro ambiente de cobrança, a conta atual não a conhece: fica guardada só a preferência.
            if (SubscriptionGateway::inEnvironment($gw, $s->asaasSubscriptionId)) {
                $gw->updateSubscription($s->asaasSubscriptionId, ['billingType' => $remoteType, 'updatePendingPayments' => false]);
            }
            $open = PlatformInvoice::admin()->where('subscriptionId', $s->id)->whereIn('status', ['PENDING', 'OVERDUE'])->get();
            foreach ($open as $inv) {
                if (SubscriptionGateway::inEnvironment($gw, $inv->asaasPaymentId)) {
                    $payment = B::arr($gw->updatePayment($inv->asaasPaymentId, ['billingType' => $remoteType]));
                    $this->invoices->upsertInvoiceFromPayment($s, $payment);
                    Redis::connection()->del(SubscriptionReads::pixCacheKey($inv));
                }
            }
            Db::adminTx(function () use ($s, $billingType, $remoteType, $tenantId) {
                SubscriptionRows::saveSub($s->id, ['billingType' => $billingType, 'lastAsaasOpAt' => Carbon::now()]);
                PlatformInvoice::admin()->where('subscriptionId', $s->id)->whereNull('asaasPaymentId')->whereIn('status', ['PENDING', 'OVERDUE'])->update(['billingType' => $remoteType, 'updatedAt' => Carbon::now()]);
                $this->audit->log(['action' => 'subscription.billingType', 'entity' => 'Subscription', 'entityId' => $s->id, 'tenantId' => $tenantId, 'before' => ['billingType' => $s->billingType], 'after' => ['billingType' => $billingType]]);
            });

            return $this->views->subscriptionView($this->lookup->load($tenantId));
        });
    }

    /** Sincroniza status remoto da assinatura (Super Admin). */
    public function sync(string $tenantId, bool $recoverCheckout = true): array
    {
        $s = $this->lookup->load($tenantId);
        if (! Js::truthy($s->asaasSubscriptionId) && $s->status === 'PENDING_PAYMENT') {
            if ($recoverCheckout) {
                return $this->checkoutFlow->retryCheckout($tenantId)['subscription'];
            }
            // Uma resposta perdida pode ter deixado a assinatura já criada no provedor.
            // A conciliação só procura a referência existente; nunca repete a emissão.
            $s = $this->lock->withLock($tenantId, function () use ($tenantId) {
                $fresh = $this->lookup->load($tenantId);
                if (Js::truthy($fresh->asaasSubscriptionId) || $fresh->status !== 'PENDING_PAYMENT') {
                    return $fresh;
                }
                if (! SubscriptionGateway::issuancePending($fresh)) {
                    throw Errors::conflict('CHECKOUT_RECOVERY_REQUIRED', 'A contratação pendente exige uma nova confirmação para retomada.');
                }

                return $this->gateway->recoverIssuingSubscription($fresh, $this->gateway->asaas()->platform());
            });
        }
        if (! Js::truthy($s->asaasSubscriptionId)) {
            return $this->views->subscriptionView($s);
        }
        // Assinatura de outro ambiente: 409 BILLING_ENVIRONMENT_MISMATCH em vez do 404 do Asaas.
        $gw = $this->gateway->asaas()->platform($s->asaasSubscriptionId);
        $remote = B::arr($gw->getSubscription($s->asaasSubscriptionId));
        if (Js::truthy($remote['customer'] ?? null) && Js::truthy($s->asaasCustomerId) && $remote['customer'] !== $s->asaasCustomerId) {
            throw Errors::conflict('SUBSCRIPTION_SCOPE_MISMATCH', 'O provedor devolveu uma assinatura de outra conta.');
        }
        $payments = B::arrList($gw->subscriptionPayments($s->asaasSubscriptionId));
        foreach ($payments as $p) {
            if (Js::truthy($p['customer'] ?? null) && Js::truthy($s->asaasCustomerId) && $p['customer'] !== $s->asaasCustomerId) {
                throw Errors::conflict('PAYMENT_SCOPE_MISMATCH', 'O provedor devolveu uma cobrança de outra conta.');
            }
        }
        foreach ($payments as $p) {
            $this->invoices->upsertInvoiceFromPayment($s, $p, 'SUBSCRIPTION', SubscriptionRows::description($s->plan, $s->cycle));
            $this->gateway->applyRemotePayment($p);
        }
        SubscriptionRows::saveSub($s->id, ['asaasStatus' => $remote ? (! empty($remote['deleted']) ? 'INACTIVE' : ($remote['status'] ?? null)) : 'INACTIVE', 'lastSyncedAt' => Carbon::now()]);
        $this->audit->log(['action' => 'subscription.sync', 'entity' => 'Subscription', 'entityId' => $s->id, 'tenantId' => $tenantId, 'after' => ['remoteStatus' => $remote['status'] ?? null, 'payments' => count($payments)]]);

        return $this->views->subscriptionView($this->lookup->load($tenantId));
    }
}
