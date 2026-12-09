<?php

namespace App\Modules\Subscription;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Services\SettingsService;
use App\Core\Support\Js;
use App\Models\AuditLog;
use App\Models\Plan;
use App\Models\PlatformInvoice;
use App\Models\Subscription;
use App\Models\Tenant;
use App\Modules\Coupons\CouponsService;
use App\Modules\Subscription\BillingUtil as B;
use App\Modules\Tenants\PlanLimitsService;
use ArrayObject;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Redis;
use Throwable;

/**
 * Assinatura da plataforma (doc 06 §A.4–A.5): contratação, troca de plano, cancelamento, reativação e crons.
 *
 * O gateway (`App\Modules\Asaas`) é resolvido só quando uma operação fala com o provedor. Cobranças e assinaturas
 * remotas circulam como arrays associativos com as chaves do Asaas.
 */
class SubscriptionService
{
    public const BILLING_DEFAULTS = ['firstDueDays' => 1, 'minProrationValue' => 5, 'trialFallbackPlanCode' => null, 'sendInvoiceEmails' => true, 'asaasNotifyPayer' => false, 'fine' => 2, 'interest' => 1];

    public function __construct(
        private AuditService $audit,
        private SettingsService $settings,
        private PlanLimitsService $limits,
        private TenantLifecycleService $lifecycle,
        private CouponsService $coupons,
        private SubscriptionLock $lock,
        private SubscriptionQuota $quota,
        private SubscriptionLookup $lookup,
        private SubscriptionViews $views,
        private PlatformInvoiceWrites $invoices,
        private SubscriptionGateway $gateway,
        private SubscriptionReads $reads,
        private CheckoutQuote $quote,
        private CardPayments $cards,
        private CheckoutAbandon $abandon,
        private Checkout $checkoutFlow,
        private PlanChange $planChange,
        private SubscriptionCancellation $cancellation,
    ) {}

    /** @return array<string, mixed> */
    public static function invoiceView(PlatformInvoice $i, ?string $mode = null, mixed $tenant = null): array
    {
        return SubscriptionViews::invoiceView($i, $mode, $tenant);
    }

    /** @return array{firstDueDays: int|float, minProrationValue: int|float, trialFallbackPlanCode: ?string, sendInvoiceEmails: bool, asaasNotifyPayer: bool, fine: int|float, interest: int|float} */
    public function billingGeneral(): array
    {
        return $this->lookup->billingGeneral();
    }

    public function load(string $tenantId): Subscription
    {
        return $this->lookup->load($tenantId);
    }

    public function loadById(string $id): Subscription
    {
        return $this->lookup->loadById($id);
    }

    /** @return array<string, mixed> */
    public function subscriptionView(Subscription $s): array
    {
        return $this->views->subscriptionView($s);
    }

    /** GET /subscription (admin do escritório). */
    public function current(?string $tenantId = null): array
    {
        return $this->reads->current($tenantId);
    }

    public function invoices(?string $tenantId = null): array
    {
        return $this->reads->invoices($tenantId);
    }

    public function invoicePix(string $invoiceId, ?string $tenantId = null): mixed
    {
        return $this->reads->invoicePix($invoiceId, $tenantId);
    }

    /**
     * @template T
     *
     * @param  callable(): T  $fn
     * @return T
     */
    public function withLock(string $tenantId, callable $fn): mixed
    {
        return $this->lock->withLock($tenantId, $fn);
    }

    /**
     * Grava/atualiza a PlatformInvoice a partir de uma cobrança do Asaas (idempotente por asaasPaymentId).
     * Usa a conexão administrativa: dentro de `Db::adminTx` participa da transação de quem chama.
     *
     * @param  Subscription|array{id: string, tenantId: string, cycle?: ?string}  $sub
     * @param  array<string, mixed>  $p
     */
    public function upsertInvoiceFromPayment(Subscription|array $sub, array $p, ?string $kind = null, ?string $description = null): PlatformInvoice
    {
        return $this->invoices->upsertInvoiceFromPayment($sub, $p, $kind, $description);
    }

    /**
     * Prévia sem efeitos financeiros; o token vincula valores, vencimento e ambiente à conta.
     *
     * @param  array{planCode: string, cycle: string, couponCode?: ?string}  $input
     */
    public function previewCheckout(array $input, ?string $tenantId = null, string $actor = 'TENANT'): array
    {
        return $this->quote->previewCheckout($input, $tenantId, $actor);
    }

    /**
     * POST /subscription/checkout — contratação pelo admin do escritório.
     *
     * @param  array<string, mixed>  $input
     */
    public function checkout(array $input, ?string $tenantId = null, string $actor = 'TENANT'): array
    {
        return $this->checkoutFlow->checkout($input, $tenantId, $actor);
    }

    /**
     * Desiste da contratação aguardando pagamento: remove a recorrência e as cobranças abertas no provedor e devolve a
     * assinatura (e o escritório suspenso por PAYMENT_REQUIRED) ao estado anterior ao checkout.
     */
    public function abandonCheckout(string $tenantId, string $actor): array
    {
        return $this->abandon->abandonCheckout($tenantId, $actor);
    }

    /** Linha digitável do boleto, consultada uma vez e guardada na fatura (o vencimento ou valor novo a descarta). */
    public function invoiceBoleto(string $invoiceId, ?string $tenantId = null): array
    {
        return $this->reads->invoiceBoleto($invoiceId, $tenantId);
    }

    /**
     * POST /subscription/invoices/:id/card — paga a fatura em aberto com o cartão digitado no Orvya.
     *
     * Usa `payWithCreditCard` do Asaas sem tokenização: número, validade, código de segurança e dados do titular seguem
     * direto para o Asaas nesta requisição e não são gravados, registrados em log nem devolvidos. A assinatura não muda
     * (no Asaas, quem paga com cartão segue com a recorrência em `UNDEFINED`); só a cobrança desta fatura é paga, e o
     * pagamento aprovado entra no mesmo pipeline dos webhooks, ativando o plano na hora.
     *
     * @param  array{card: array<string, string>, holder: array<string, ?string>}  $input
     * @return array{outcome: string, invoice: array<string, mixed>, subscription: array<string, mixed>}
     */
    public function payInvoiceWithCard(string $invoiceId, #[\SensitiveParameter] array $input, ?string $tenantId = null): array
    {
        return $this->cards->payInvoiceWithCard($invoiceId, $input, $tenantId);
    }

    /**
     * Excessos de uso em relação aos limites de um plano (downgrade, doc 06 §A.5.2).
     *
     * @return list<array{key: string, label: string, used: int|float, max: int|float}>
     */
    public function limitExcess(string $tenantId, Plan $plan, ?Carbon $effectiveAt = null): array
    {
        return $this->planChange->limitExcess($tenantId, $plan, $effectiveAt);
    }

    /** @param array<string, mixed> $input */
    public function previewChangePlan(string $tenantId, array $input, string $actor): array
    {
        return $this->planChange->previewChangePlan($tenantId, $input, $actor);
    }

    /**
     * Troca de plano (doc 06 §A.5.2): upgrade imediato com pro-rata; downgrade/redução de ciclo na renovação.
     * `when` é derivado para o escritório; o Super Admin pode forçar NOW_NO_CHARGE e preço customizado.
     * Uso acima dos limites do novo plano não bloqueia a mudança (a prévia informa o excesso em `excess`).
     *
     * @param  array<string, mixed>  $input
     */
    public function changePlan(string $tenantId, array $input, string $actor): array
    {
        return $this->planChange->changePlan($tenantId, $input, $actor);
    }

    public function cancelScheduledChange(string $tenantId): array
    {
        return $this->cancellation->cancelScheduledChange($tenantId);
    }

    /**
     * Cancelamento (doc 06 §A.5.3): ao fim do período (INACTIVE no Asaas) ou imediato (DELETE + cobranças em aberto).
     *
     * @param  array{when: string, reason: string, detail?: ?string}  $input
     */
    public function cancel(string $tenantId, array $input, ?string $expectedVersion = null): array
    {
        return $this->cancellation->cancel($tenantId, $input, $expectedVersion);
    }

    /** Efetiva um cancelamento agendado (cancelAt atingido) ou da régua. */
    public function applyCancellation(string $subscriptionId, string $reason): void
    {
        $this->cancellation->applyCancellation($subscriptionId, $reason);
    }

    /** Desfaz o cancelamento agendado (REATIVAR antes de cancelAt). */
    public function undoCancel(string $tenantId, ?string $expectedVersion = null): array
    {
        return $this->cancellation->undoCancel($tenantId, $expectedVersion);
    }

    /**
     * Reativação (Super Admin): CANCELED/SUSPENDED → ativo; nova assinatura no Asaas quando há dados de cobrança.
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
            $now = Carbon::now();
            $asaasSubscriptionId = $s->asaasSubscriptionId;
            $status = $s->status;
            if ($s->status === 'CANCELED') {
                $status = 'ACTIVE';
                $customer = is_array($s->billingCustomer) ? $s->billingCustomer : null;
                if (! $s->isComplimentary && $price > 0 && Js::truthy($customer['cpfCnpj'] ?? null)) {
                    $gw = $this->gateway->asaas()->platform();
                    $customerId = $this->gateway->ensureCustomer($gw, $s, $customer);
                    SubscriptionRows::saveSub($s->id, ['asaasCustomerId' => $customerId]);
                    $asaasSubscriptionId = $this->gateway->createRemoteSubscription($gw, $s, $plan, $cycle, Schemas::planBillingType($s->billingType), $customerId, $price)['remote']['id'];
                } else {
                    $asaasSubscriptionId = null;
                }
            } elseif (in_array($s->status, ['SUSPENDED', 'PAST_DUE'], true)) {
                if (! $samePlan && Js::truthy($s->asaasSubscriptionId) && ! $s->isComplimentary) {
                    $this->gateway->updateRemoteValue($this->gateway->asaas()->platform(), $s, $price, $cycle, $plan);
                }
                $status = 'ACTIVE';
            }
            $graceDays = $input['graceDays'] ?? null;
            $graceUntil = Js::truthy($graceDays) ? Carbon::createFromTimestampMs($now->getTimestampMs() + (int) ($graceDays * 86400000))->utc() : null;
            Db::adminTx(function () use ($s, $status, $plan, $cycle, $price, $samePlan, $asaasSubscriptionId, $now, $graceUntil, $tenantId) {
                SubscriptionRows::saveSub($s->id, [
                    'status' => $status, 'planId' => $plan->id, 'cycle' => $cycle, 'contractedPrice' => B::fixed2($price), 'customPrice' => $samePlan ? $s->customPrice : null,
                    'planVersion' => SubscriptionRows::planVersionUp(), 'canceledAt' => null, 'cancelAt' => null, 'asaasSubscriptionId' => $asaasSubscriptionId,
                    'asaasStatus' => Js::truthy($asaasSubscriptionId) ? 'ACTIVE' : null,
                ] + ($s->status === 'CANCELED' ? ['currentPeriodStart' => $now, 'currentPeriodEnd' => B::addCycle($now, $cycle), 'dunningStage' => 0, 'pastDueSince' => null] : []));
                if ($graceUntil) {
                    Tenant::admin()->findOrFail($tenantId)->update(['dunningPausedUntil' => $graceUntil]);
                }
                $this->lifecycle->transition($tenantId, 'ACTIVE', 'REACTIVATE');
                $this->audit->log([
                    'action' => 'tenant.reactivate', 'entity' => 'Tenant', 'entityId' => $tenantId, 'tenantId' => $tenantId,
                    'before' => ['status' => $s->tenant->status, 'subscription' => $s->status], 'after' => ['status' => 'ACTIVE', 'planCode' => $plan->code, 'cycle' => $cycle, 'graceUntil' => $graceUntil],
                ]);
            });

            return $this->views->subscriptionView($this->lookup->load($tenantId));
        });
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
            if (Js::truthy($s->asaasSubscriptionId)) {
                $gw->updateSubscription($s->asaasSubscriptionId, ['billingType' => $remoteType, 'updatePendingPayments' => false]);
            }
            $open = PlatformInvoice::admin()->where('subscriptionId', $s->id)->whereIn('status', ['PENDING', 'OVERDUE'])->get();
            foreach ($open as $inv) {
                if (Js::truthy($inv->asaasPaymentId)) {
                    $payment = B::arr($gw->updatePayment($inv->asaasPaymentId, ['billingType' => $remoteType]));
                    $this->invoices->upsertInvoiceFromPayment($s, $payment);
                    Redis::connection()->del("asaas:pix:{$inv->asaasPaymentId}");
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
                if (! in_array($fresh->asaasStatus ?? '', ['ISSUING', 'VERIFYING'], true)) {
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

    /** @param array<string, mixed> $input */
    public function adminCheckout(string $tenantId, array $input): array
    {
        return $this->checkoutFlow->adminCheckout($tenantId, $input);
    }

    /** Enfileira, depois do commit, os e-mails gravados na transação. @param ArrayObject<int, callable> $afterCommit */
    public static function flush(ArrayObject $afterCommit, string $label = 'E-mail na fila durável'): void
    {
        SubscriptionRows::flush($afterCommit, $label);
    }

    public function retryCheckout(string $tenantId): array
    {
        return $this->checkoutFlow->retryCheckout($tenantId);
    }

    // ------------------------------------------------------------------ crons

    /** @param list<array<string, mixed>>|null $prices */
    public function scheduleReprice(string $tenantId, string $planId, ?array $prices = null, ?string $runId = null, ?int $expectedVersion = null): bool
    {
        return $this->lock->withLock($tenantId, function () use ($tenantId, $planId, $prices, $runId, $expectedVersion) {
            $s = $this->lookup->load($tenantId);
            if ($runId && AuditLog::admin()->where('action', 'subscription.reprice.schedule')->where('entityId', $s->id)->whereRaw('"after"->>\'runId\' = ?', [$runId])->exists()) {
                return true;
            }
            if ($expectedVersion !== null && $s->planVersion !== $expectedVersion) {
                return false;
            }
            if ($s->planId !== $planId || $s->customPrice !== null || $s->isComplimentary || Js::truthy($s->pendingPlanId) || Js::truthy($s->pendingCycle) || $s->pendingChangeAt || $s->cancelAt
                || ! in_array($s->status, ['ACTIVE', 'PAST_DUE'], true)) {
                return false;
            }
            $value = B::planPrice($prices !== null ? ['prices' => $prices] : $s->plan, $s->cycle);
            if ($value === null) {
                throw Errors::conflict('PLAN_CYCLE_UNAVAILABLE', 'O ciclo contratado não está disponível no catálogo.');
            }
            if ($value > 0 && ! Js::truthy($s->asaasSubscriptionId)) {
                return false;
            }
            $at = $s->currentPeriodEnd ?? Carbon::now();
            if (Js::truthy($s->asaasSubscriptionId)) {
                $this->gateway->updateRemoteValue($this->gateway->asaas()->platform(), $s, $value, $s->cycle, $s->plan, B::isoOf($at));
            }
            Db::adminTx(function () use ($s, $planId, $at, $value, $runId, $tenantId) {
                SubscriptionRows::saveSub($s->id, ['pendingPlanId' => $planId, 'pendingCycle' => $s->cycle, 'pendingChangeAt' => $at, 'pendingPrice' => B::fixed2($value), 'pendingCustomPrice' => null]);
                $this->audit->log(['action' => 'subscription.reprice.schedule', 'entity' => 'Subscription', 'entityId' => $s->id, 'tenantId' => $tenantId, 'after' => ['runId' => $runId, 'value' => B::fixed2($value), 'effectiveAt' => $at]]);
            });

            return true;
        });
    }

    /** `subscriptions.applyScheduled` (00:20): mudanças agendadas e cancelamentos com cancelAt atingido. */
    public function applyScheduled(): array
    {
        $now = Carbon::now();
        $changed = 0;
        $canceled = 0;
        $due = Subscription::admin()->where('pendingChangeAt', '<=', $now)->where(static fn ($w) => $w->whereNotNull('pendingPlanId')->orWhereNotNull('pendingCycle'))->where('status', '!=', 'CANCELED')->get(['id', 'tenantId']);
        foreach ($due as $row) {
            try {
                $this->lock->withLock($row->tenantId, function () use ($row, $now, &$changed) {
                    $full = $this->lookup->load($row->tenantId);
                    if (! $full->pendingChangeAt || $full->pendingChangeAt->gt($now) || $full->status === 'CANCELED' || $full->cancelAt) {
                        return;
                    }
                    $plan = Js::truthy($full->pendingPlanId) ? Plan::admin()->with('prices')->find($full->pendingPlanId) : $full->plan;
                    if (! $plan) {
                        throw Errors::conflict('PLAN_UNAVAILABLE', 'O plano da mudança agendada não está disponível.');
                    }
                    $cycle = $full->pendingCycle ?? $full->cycle;
                    $value = $full->pendingPrice !== null ? (float) Js::number($full->pendingPrice) : B::planPrice($plan, $cycle);
                    if ($value === null) {
                        throw Errors::conflict('PLAN_CYCLE_UNAVAILABLE', 'O ciclo da mudança agendada não está disponível.');
                    }
                    if (Js::truthy($full->asaasSubscriptionId) && ! $full->isComplimentary) {
                        $this->gateway->updateRemoteValue($this->gateway->asaas()->platform(), $full, $value, $cycle, $plan, B::isoOf($full->pendingChangeAt));
                    }
                    Db::adminTx(function () use ($full, $plan, $cycle, $value) {
                        SubscriptionRows::saveSub($full->id, [
                            'planId' => $plan->id, 'cycle' => $cycle, 'contractedPrice' => B::fixed2($value), 'planVersion' => SubscriptionRows::planVersionUp(),
                            'customPrice' => $full->pendingCustomPrice, 'lastAsaasOpAt' => Carbon::now(),
                        ] + SubscriptionRows::PENDING_CLEAR);
                        Ctx::asSystem(fn () => $this->audit->log([
                            'action' => 'subscription.plan.change', 'entity' => 'Subscription', 'entityId' => $full->id, 'tenantId' => $full->tenantId,
                            'before' => ['planCode' => $full->plan->code, 'cycle' => $full->cycle],
                            'after' => ['planCode' => $plan->code, 'cycle' => $cycle, 'when' => 'SCHEDULED', 'deltaMrr' => B::round2(($cycle === 'YEARLY' ? $value / 12 : $value) - B::monthlyValue($full, $full->plan))],
                        ]));
                    });
                    $this->quota->syncMonitoringQuota($full->tenantId);
                    $changed++;
                });
            } catch (Throwable $e) {
                Log::error("applyScheduled {$row->id}: ".$e->getMessage());
            }
        }
        $toCancel = Subscription::admin()->where('cancelAt', '<=', $now)->where('status', '!=', 'CANCELED')->get(['id', 'cancelReason']);
        foreach ($toCancel as $row) {
            try {
                $this->cancellation->applyCancellation($row->id, $row->cancelReason ?? 'Cancelamento ao fim do período');
                $canceled++;
            } catch (Throwable $e) {
                Log::error("cancel {$row->id}: ".$e->getMessage());
            }
        }

        return ['changed' => $changed, 'canceled' => $canceled];
    }

    /**
     * `trial.expire` (00:30): o escritório continua TRIAL mas em somente leitura (o guard trata trial vencido) e o titular recebe
     * e-mail uma única vez. Com plano de fallback gratuito configurado, troca para ele e ativa (doc 05 §5.2).
     */
    public function expireTrials(): array
    {
        $bg = $this->lookup->billingGeneral();
        $fallback = Js::truthy($bg['trialFallbackPlanCode']) ? Plan::admin()->with('prices')->where('code', $bg['trialFallbackPlanCode'])->first() : null;
        $freeFallback = (bool) $fallback?->isActive && B::planPrice($fallback, 'MONTHLY') === 0.0;
        $cutoff = Carbon::now();
        $cursor = null;
        $expired = 0;
        $notified = 0;
        $failed = 0;
        while (true) {
            $query = Tenant::admin()->where('status', 'TRIAL')->where('trialEndsAt', '<', $cutoff)->whereNull('deletedAt')->orderBy('id')->limit(500);
            if ($cursor !== null) {
                $query->where('id', '>', $cursor);
            }
            $batch = $query->get(['id', 'name']);
            if ($batch->isEmpty()) {
                break;
            }
            $expired += $batch->count();
            $cursor = $batch->last()->id;
            foreach ($batch as $t) {
                try {
                    $afterCommit = new ArrayObject;
                    $processed = Db::adminTx(function () use ($t, $cutoff, $fallback, $freeFallback, $afterCommit) {
                        Db::admin()->statement('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', [$t->id.':trial-expiry']);
                        $current = Tenant::admin()->with('subscription')->find($t->id);
                        if (! $current || $current->status !== 'TRIAL' || ! $current->trialEndsAt || $current->trialEndsAt->gte($cutoff) || $current->subscription?->status === 'PENDING_PAYMENT') {
                            return false;
                        }
                        if (AuditLog::admin()->where('action', 'tenant.trial.expired')->where('entityId', $t->id)->where('createdAt', '>=', $current->trialEndsAt)->exists()) {
                            return false;
                        }
                        if ($freeFallback && $current->subscription) {
                            SubscriptionRows::saveSub($current->subscription->id, [
                                'planId' => $fallback->id, 'cycle' => 'MONTHLY', 'status' => 'ACTIVE', 'isComplimentary' => false, 'customPrice' => null, 'contractedPrice' => '0.00',
                                'planVersion' => SubscriptionRows::planVersionUp(),
                            ] + SubscriptionRows::PENDING_CLEAR);
                            $this->lifecycle->transition($t->id, 'ACTIVE', 'TRIAL_FALLBACK');
                        } else {
                            $this->lifecycle->notifyTenantAdmins(
                                $t->id, 'trial-expired', 'Seu teste grátis terminou — Orvya', 'Seu teste grátis terminou',
                                '<p>O teste grátis do escritório <strong>'.$this->lifecycle->esc($t->name).'</strong> terminou.</p><p>Acesse a gestão do plano para conferir as opções de contratação e as condições de acesso. Para esclarecer a conservação dos dados ou solicitar uma exportação, fale com o suporte.</p>',
                                ['label' => 'Consultar planos', 'url' => $this->lifecycle->planUrl()],
                                new NotificationTransaction($afterCommit, "trial-expired:{$t->id}:".SubscriptionRows::iso($current->trialEndsAt)),
                            );
                        }
                        $this->audit->log(['action' => 'tenant.trial.expired', 'entity' => 'Tenant', 'entityId' => $t->id, 'tenantId' => $t->id, 'after' => ['readOnly' => ! $freeFallback, 'fallbackPlan' => $fallback?->code]]);

                        return true;
                    });
                    SubscriptionRows::flush($afterCommit);
                    if ($processed) {
                        $notified++;
                    }
                } catch (Throwable $e) {
                    $failed++;
                    Log::error("trial.expire {$t->id}: ".$e->getMessage());
                }
            }
        }

        return ['expired' => $expired, 'notified' => $notified, 'failed' => $failed];
    }

    /** `limits.expire` (00:40): remove limites customizados vencidos (doc 05 §4.12). */
    public function expireCustomLimits(): array
    {
        $tenants = Tenant::admin()->whereNotNull('customLimits')->get(['id', 'customLimits']);
        $n = 0;
        $failed = 0;
        foreach ($tenants as $t) {
            $cl = is_array($t->customLimits) ? $t->customLimits : [];
            $now = Carbon::now();
            $kept = array_filter($cl, static fn ($v) => is_array($v) && (! Js::truthy($v['expiresAt'] ?? null) || Carbon::parse((string) $v['expiresAt'])->gt($now)));
            if (count($kept) === count($cl)) {
                continue;
            }
            // Isolado por escritório (REL-06).
            try {
                Tenant::admin()->findOrFail($t->id)->update(['customLimits' => $kept !== [] ? $kept : null]);
                $this->audit->log(['action' => 'tenant.limits.expire', 'entity' => 'Tenant', 'entityId' => $t->id, 'tenantId' => $t->id, 'before' => Js::obj($cl), 'after' => Js::obj($kept)]);
                $this->quota->syncMonitoringQuota($t->id);
                $n++;
            } catch (Throwable $e) {
                $failed++;
                Log::error("limits.expire {$t->id}: ".$e->getMessage());
            }
        }

        return ['updated' => $n, 'failed' => $failed];
    }

    public function brl(mixed $value): string
    {
        return $this->views->brl($value);
    }
}
