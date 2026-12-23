<?php

namespace App\Modules\Subscription;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Shared\Origin;
use App\Core\Support\Js;
use App\Models\AuditLog;
use App\Models\PlatformInvoice;
use App\Models\Tenant;
use App\Modules\Asaas\AsaasService;
use App\Modules\Coupons\CouponsService;
use App\Modules\Subscription\BillingUtil as B;
use ArrayObject;
use Illuminate\Support\Carbon;

/**
 * Contratação do plano, extraída de SubscriptionService sem alteração de comportamento. A sequência fica intacta:
 * retomada da contratação pendente sem criar outra assinatura ou cobrança, recusa por ambiente de cobrança
 * divergente, conferência do quoteToken, a transação do cadastro do pagador, o caminho de valor zero numa única
 * transação, e o caminho pago em três transações com a criação remota entre a segunda e a terceira — com a reserva
 * do cupom e o registro subscription.checkout.start dentro da segunda, que é o que permite desistir depois.
 */
class Checkout
{
    public function __construct(
        private AuditService $audit,
        private CouponsService $coupons,
        private TenantLifecycleService $lifecycle,
        private SubscriptionLock $lock,
        private SubscriptionLookup $lookup,
        private SubscriptionViews $views,
        private SubscriptionGateway $gateway,
        private PlatformInvoiceWrites $invoices,
        private CheckoutQuote $quote,
    ) {}

    /** @return array<string, mixed>|null */
    private static function invoiceSummary(?PlatformInvoice $first): ?array
    {
        return $first ? ['id' => $first->id, 'invoiceUrl' => $first->invoiceUrl, 'bankSlipUrl' => $first->bankSlipUrl, 'dueDate' => $first->dueDate, 'value' => B::money2($first->value)] : null;
    }

    /**
     * POST /subscription/checkout — contratação pelo admin do escritório.
     *
     * @param  array<string, mixed>  $input
     */
    public function checkout(array $input, ?string $tenantId = null, string $actor = 'TENANT'): array
    {
        $tenantId ??= Ctx::tenantId();

        return $this->lock->withLock($tenantId, function () use ($input, $tenantId, $actor) {
            $s = $this->lookup->load($tenantId);
            $cycle = $input['cycle'];
            $customer = $input['customer'];
            if ($s->tenant->deletedAt) {
                throw Errors::notFound('Escritório não encontrado.');
            }
            if ($s->tenant->status === 'SUSPENDED' && Js::truthy($s->tenant->suspendedReason) && ! in_array($s->tenant->suspendedReason, ['DELINQUENCY', 'TRIAL_EXPIRED', 'PAYMENT_REQUIRED'], true)) {
                throw Errors::conflict('TENANT_SUSPENDED', 'O escritório está suspenso administrativamente. Fale com o suporte antes de contratar um plano.');
            }
            $plan = $this->lookup->plan($input['planCode'], ['requirePublic' => $actor === 'TENANT', 'pendingId' => $s->status === 'PENDING_PAYMENT' ? $s->planId : null]);
            // Retoma a mesma contratação depois de timeout/reenvio, sem criar outra assinatura ou cobrança.
            if ($s->status === 'PENDING_PAYMENT') {
                if ($s->planId !== $plan->id || $s->cycle !== $cycle) {
                    throw Errors::conflict('CHECKOUT_PENDING', 'Há uma contratação aguardando pagamento. Acesse sua assinatura para pagar ou cancelar antes de escolher outro plano.');
                }
                if (Js::truthy($s->asaasSubscriptionId)) {
                    $gw = $this->gateway->asaas()->platform();
                    if (! AsaasService::sameEnvironment($gw, $s->asaasSubscriptionId)) {
                        // Emitida em outro ambiente (ex.: `sim_sub_…` antes da chave real): não existe nesta conta do Asaas.
                        throw Errors::conflict('BILLING_ENVIRONMENT_MISMATCH', 'Esta contratação foi emitida em outro ambiente de cobrança e não pode ser retomada. Desista dela e contrate o plano de novo.');
                    }
                    $payments = B::arrList($gw->subscriptionPayments($s->asaasSubscriptionId));
                    foreach ($payments as $p) {
                        $this->invoices->upsertInvoiceFromPayment($s, $p);
                        if (($p['status'] ?? null) !== 'PENDING') {
                            $this->gateway->applyRemotePayment($p);
                        }
                    }
                    $first = PlatformInvoice::admin()->where('subscriptionId', $s->id)->whereIn('asaasPaymentId', array_column($payments, 'id'))->whereIn('status', B::OPEN_STATUSES)->orderBy('dueDate')->first();

                    return ['subscription' => $this->views->subscriptionView($this->lookup->load($tenantId)), 'invoice' => self::invoiceSummary($first), 'simulated' => $gw->mode === 'SIMULATED'];
                }
            }
            if (in_array($s->status, ['ACTIVE', 'PAST_DUE', 'SUSPENDED'], true) && ! $s->isComplimentary && Js::truthy($s->asaasSubscriptionId) && B::subscriptionValue($s, $s->plan) > 0) {
                throw Errors::conflict('ALREADY_SUBSCRIBED', $s->planId === $plan->id ? 'Você já assina este plano.' : 'Você já possui uma assinatura ativa. Use "Alterar plano".');
            }
            $basePrice = $s->status === 'PENDING_PAYMENT' ? B::subscriptionValue($s, $s->plan) : $this->quote->checkoutPrice($s, $plan, $cycle);
            if ($basePrice === null) {
                throw Errors::field('cycle', 'Este plano não está disponível neste ciclo.');
            }
            $applied = $this->quote->couponQuote($input['couponCode'] ?? null, $s, $plan, $cycle, $basePrice);
            $price = (float) ($applied['finalValue'] ?? $basePrice);
            // O acordo só acompanha a contratação do mesmo plano e ciclo. O cupom usa o mesmo campo: vale enquanto ambos forem mantidos.
            $customPrice = $applied ? B::fixed2($applied['finalValue']) : ($this->quote->keepsNegotiatedPrice($s, $plan, $cycle) ? $s->customPrice : null);
            if ($s->status !== 'PENDING_PAYMENT' && Js::truthy($input['quoteToken'] ?? null) && $input['quoteToken'] !== $this->quote->previewCheckout($input, $tenantId, $actor)['quoteToken']) {
                throw Errors::conflict('PREVIEW_CHANGED', 'Os valores ou as condições mudaram. Revise o resumo atualizado antes de confirmar.');
            }
            $before = ['status' => $s->status, 'planId' => $s->planId, 'cycle' => $s->cycle];
            if (! Js::truthy($s->tenant->document) || $actor === 'ADMIN') {
                Db::adminTx(function () use ($s, $tenantId, $customer, $actor) {
                    Tenant::admin()->findOrFail($tenantId)->update(['document' => $customer['cpfCnpj']] + ($actor === 'ADMIN' ? ['email' => $customer['email']] : []));
                    if ($actor === 'ADMIN' && ($s->tenant->document !== $customer['cpfCnpj'] || $s->tenant->email !== $customer['email'])) {
                        $this->audit->log([
                            'action' => 'subscription.customer.update', 'entity' => 'Subscription', 'entityId' => $s->id, 'tenantId' => $tenantId,
                            'before' => ['document' => $s->tenant->document, 'email' => $s->tenant->email], 'after' => ['document' => $customer['cpfCnpj'], 'email' => $customer['email']],
                        ]);
                    }
                });
            }

            if ($price == 0) {
                $now = Carbon::now();
                Db::adminTx(function () use ($s, $plan, $cycle, $customPrice, $customer, $tenantId, $before, $now) {
                    SubscriptionRows::saveSub($s->id, [
                        'planId' => $plan->id, 'cycle' => $cycle, 'status' => 'ACTIVE', 'isComplimentary' => false, 'customPrice' => $customPrice, 'contractedPrice' => '0.00',
                        'planVersion' => SubscriptionRows::planVersionUp(), 'billingType' => null, 'currentPeriodStart' => $now, 'currentPeriodEnd' => B::addCycle($now, $cycle),
                        'cancelAt' => null, 'canceledAt' => null, 'cancelReason' => null, 'pastDueSince' => null, 'dunningStage' => 0,
                        'asaasSubscriptionId' => null, 'asaasStatus' => null, 'billingCustomer' => $customer,
                    ] + SubscriptionRows::PENDING_CLEAR);
                    if ($s->tenant->status !== 'ACTIVE') {
                        $this->lifecycle->transition($tenantId, 'ACTIVE', 'CHECKOUT_FREE', ['strict' => false]);
                    }
                    $this->audit->log(['action' => 'subscription.checkout', 'entity' => 'Subscription', 'entityId' => $s->id, 'tenantId' => $tenantId, 'before' => $before, 'after' => ['planCode' => $plan->code, 'cycle' => $cycle, 'value' => 0]]);
                });

                return ['subscription' => $this->views->subscriptionView($this->lookup->load($tenantId)), 'invoice' => null, 'simulated' => $this->gateway->asaas()->platformConfig()['mode'] === 'SIMULATED'];
            }

            $gw = $this->gateway->asaas()->platform();
            $customerId = $this->gateway->ensureCustomer($gw, $s, $customer);
            if (Js::truthy($s->asaasSubscriptionId)) {
                $gw->deleteSubscription($s->asaasSubscriptionId);
            }
            // Grava o cliente antes de criar a assinatura (reaproveitado em nova tentativa).
            // Preferência local (PIX/BOLETO/CREDIT_CARD); createRemoteSubscription normaliza o envio ao Asaas.
            $billingType = Schemas::planBillingType($input['billingType'] ?? null);
            Db::adminTx(function () use ($s, $plan, $cycle, $price, $customPrice, $billingType, $customerId, $customer, $applied, $tenantId) {
                SubscriptionRows::saveSub($s->id, [
                    'status' => 'PENDING_PAYMENT', 'planId' => $plan->id, 'cycle' => $cycle, 'contractedPrice' => B::fixed2($price), 'planVersion' => SubscriptionRows::planVersionUp(),
                    'customPrice' => $customPrice, 'billingType' => $billingType, 'asaasSubscriptionId' => null, 'asaasCustomerId' => $customerId, 'billingCustomer' => $customer,
                    'currentPeriodStart' => null, 'currentPeriodEnd' => null, 'cancelAt' => null, 'canceledAt' => null, 'cancelReason' => null, 'isComplimentary' => false,
                    // A situação da recorrência anterior, removida agora ou na desistência, não pode passar por emissão em andamento.
                ] + ($s->status !== 'PENDING_PAYMENT' && ! SubscriptionGateway::issuing($s) ? ['asaasStatus' => null] : []) + SubscriptionRows::PENDING_CLEAR);
                if ($applied) {
                    $this->coupons->reserve($applied);
                }
                // Estado anterior ao checkout: permite desistir da contratação sem cancelar o escritório.
                if ($s->status !== 'PENDING_PAYMENT') {
                    $this->audit->log([
                        'action' => 'subscription.checkout.start', 'entity' => 'Subscription', 'entityId' => $s->id, 'tenantId' => $tenantId,
                        'before' => [
                            'status' => $s->status, 'planId' => $s->planId, 'cycle' => $s->cycle, 'isComplimentary' => $s->isComplimentary, 'customPrice' => B::money2($s->customPrice),
                            'contractedPrice' => B::money2($s->contractedPrice), 'currentPeriodStart' => $s->currentPeriodStart, 'currentPeriodEnd' => $s->currentPeriodEnd,
                        ],
                        'after' => ['planCode' => $plan->code, 'cycle' => $cycle, 'value' => $price],
                    ]);
                }
                if ($s->tenant->status === 'ACTIVE') {
                    $this->lifecycle->transition($tenantId, 'SUSPENDED', 'CHECKOUT_PENDING', ['suspendedReason' => 'PAYMENT_REQUIRED']);
                }
            });
            ['remote' => $remote, 'first' => $first] = $this->gateway->createRemoteSubscription($gw, $this->lookup->load($tenantId), $plan, $cycle, $billingType, $customerId, $price);
            Db::adminTx(function () use ($s, $plan, $cycle, $billingType, $remote, $customPrice, $price, $tenantId, $before, $input, $applied) {
                SubscriptionRows::saveSub($s->id, [
                    'planId' => $plan->id, 'cycle' => $cycle, 'billingType' => $billingType, 'asaasSubscriptionId' => $remote['id'], 'asaasStatus' => $remote['status'] ?? 'ACTIVE',
                    'isComplimentary' => false, 'customPrice' => $customPrice, 'contractedPrice' => B::fixed2($price), 'cancelAt' => null, 'canceledAt' => null,
                    'pendingPlanId' => null, 'pendingCycle' => null, 'pendingChangeAt' => null, 'lastAsaasOpAt' => Carbon::now(),
                ]);
                $this->audit->log([
                    'action' => 'subscription.checkout', 'entity' => 'Subscription', 'entityId' => $s->id, 'tenantId' => $tenantId, 'before' => $before,
                    'after' => ['planCode' => $plan->code, 'cycle' => $cycle, 'billingType' => $input['billingType'] ?? null, 'asaasSubscriptionId' => $remote['id'], 'value' => $price, 'coupon' => $applied['code'] ?? null],
                ]);
            });
            // Origem que chegou ao checkout (link de e-mail ou WhatsApp com UTM): atribui a compra à campanha que a provocou.
            $origin = Origin::sanitize(is_array($input['origin'] ?? null) ? $input['origin'] : null);
            if ($origin !== [] && $first instanceof PlatformInvoice) {
                PlatformInvoice::admin()->where('id', $first->id)->where('tenantId', $tenantId)->update(['origin' => json_encode($origin, JSON_UNESCAPED_SLASHES)]);
            }

            return ['subscription' => $this->views->subscriptionView($this->lookup->load($tenantId)), 'invoice' => self::invoiceSummary($first), 'simulated' => $gw->mode === 'SIMULATED'];
        });
    }

    /**
     * Contratação enviada pelo Super Admin. Enviar de novo a mesma contratação manda o aviso outra vez; `resend` falso
     * (retomar ou verificar a emissão) só avisa se o cliente ainda não recebeu a fatura.
     *
     * @param  array<string, mixed>  $input
     */
    public function adminCheckout(string $tenantId, array $input, bool $resend = true): array
    {
        $result = $this->checkout($input, $tenantId, 'ADMIN');
        $invoiceUrl = $result['invoice']['invoiceUrl'] ?? null;
        $invoiceId = $result['invoice']['id'] ?? null;
        $sent = $invoiceId ? AuditLog::admin()->where('action', 'billing.invoice.resend')->where('entityId', $invoiceId)->count() : 0;
        if (! Js::truthy($invoiceUrl) || (! $resend && $sent > 0)) {
            return $result + ['emailQueued' => false];
        }
        $afterCommit = new ArrayObject;
        Db::adminTx(function () use ($tenantId, $input, $invoiceUrl, $invoiceId, $afterCommit, $resend, $sent) {
            $this->lifecycle->notifyBillingCustomer($tenantId, $input['customer']['email'], $invoiceUrl, new NotificationTransaction($afterCommit, "admin-checkout:$invoiceId".($resend ? ':'.($sent + 1) : '')));
            $this->audit->log(['action' => 'billing.invoice.resend', 'entity' => 'PlatformInvoice', 'entityId' => $invoiceId, 'tenantId' => $tenantId, 'after' => ['to' => [$input['customer']['email']]]]);
        });
        SubscriptionRows::flush($afterCommit, 'E-mail preservado na fila durável');

        return $result + ['emailQueued' => true];
    }

    public function retryCheckout(string $tenantId): array
    {
        $s = $this->lookup->load($tenantId);
        if ($s->status !== 'PENDING_PAYMENT') {
            throw Errors::conflict('NO_PENDING_CHECKOUT', 'Não há contratação pendente para retomar.');
        }
        $saved = is_array($s->billingCustomer) ? $s->billingCustomer : [];
        $customer = array_merge($saved, ['name' => $s->tenant->name, 'cpfCnpj' => $s->tenant->document, 'email' => $s->tenant->email ?? ($saved['email'] ?? null)]);
        $parsed = Schemas::billingCustomer()->safeParse($customer);
        if (! $parsed['success']) {
            throw Errors::validation(array_map(static fn ($i) => ['path' => 'customer.'.$i['path'], 'message' => $i['message']], $parsed['error']->fieldErrors()));
        }

        return $this->adminCheckout($tenantId, ['planCode' => $s->plan->code, 'cycle' => $s->cycle, 'billingType' => Schemas::planBillingType($s->billingType), 'customer' => $parsed['data']], resend: false);
    }
}
