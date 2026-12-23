<?php

namespace App\Modules\Subscription;

use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Support\Js;
use App\Models\PlatformInvoice;
use App\Models\Subscription;
use App\Modules\Coupons\CouponsService;
use App\Modules\Subscription\BillingUtil as B;
use Illuminate\Support\Carbon;
use Throwable;

/**
 * Cancelamento da assinatura (doc 06 §A.5.3), extraído de SubscriptionService sem alteração de comportamento.
 * A ordem dos efeitos fica intacta: a verificação das cobranças em emissão antes de qualquer exclusão remota,
 * o cancelamento das cobranças em aberto no provedor antes da transação local, e a transição do escritório
 * dentro da mesma transação do registro da assinatura.
 */
class SubscriptionCancellation
{
    public function __construct(
        private AuditService $audit,
        private TenantLifecycleService $lifecycle,
        private SubscriptionLock $lock,
        private SubscriptionLookup $lookup,
        private SubscriptionViews $views,
        private PlatformInvoiceWrites $invoices,
        private SubscriptionGateway $gateway,
        private CouponsService $coupons,
        private PlanChange $planChange,
    ) {}

    private static function today(): string
    {
        return Carbon::now('America/Sao_Paulo')->format('Y-m-d');
    }

    /**
     * O fim do período é um dia (meia-noite UTC) e só chega quando esse dia começa em São Paulo, não às 21h da véspera.
     * O fim do teste é um instante e vale na hora marcada.
     */
    private static function reached(Carbon $at): bool
    {
        return $at->lte(Carbon::now()) && strcmp((string) B::isoOf($at), self::today()) <= 0;
    }

    public function cancelScheduledChange(string $tenantId): array
    {
        return $this->lock->withLock($tenantId, function () use ($tenantId) {
            $s = $this->lookup->load($tenantId);
            if (! Js::truthy($s->pendingPlanId) && ! Js::truthy($s->pendingCycle)) {
                throw Errors::notFound('Não há mudança agendada.');
            }
            if (PlatformInvoice::admin()->where('subscriptionId', $s->id)->where('kind', 'SUBSCRIPTION')->whereIn('status', B::PAID_STATUSES)
                ->where('dueDate', '>=', $s->pendingChangeAt ?? $s->currentPeriodEnd ?? Carbon::now())->count()) {
                throw Errors::conflict('RENEWAL_PAID', 'A renovação desta mudança já foi paga. A mudança será aplicada na data informada.');
            }
            // Assinatura de outro ambiente não existe nesta conta: a mudança é desfeita só no Orvya.
            if (Js::truthy($s->asaasSubscriptionId) && ! $s->isComplimentary && SubscriptionGateway::inEnvironment($this->gateway->asaas()->platform(), $s->asaasSubscriptionId)) {
                $this->gateway->updateRemoteValue($this->gateway->asaas()->platform(), $s, B::subscriptionValue($s, $s->plan), $s->cycle, $s->plan, B::isoOf($s->pendingChangeAt ?? $s->currentPeriodEnd) ?? B::todaySP());
            }
            Db::adminTx(function () use ($s, $tenantId) {
                SubscriptionRows::saveSub($s->id, SubscriptionRows::PENDING_CLEAR);
                $this->audit->log(['action' => 'subscription.scheduled.cancel', 'entity' => 'Subscription', 'entityId' => $s->id, 'tenantId' => $tenantId, 'before' => ['pendingPlanId' => $s->pendingPlanId, 'pendingCycle' => $s->pendingCycle]]);
            });

            return $this->views->subscriptionView($this->lookup->load($tenantId));
        });
    }

    /**
     * Cancelamento (doc 06 §A.5.3): ao fim do período (INACTIVE no Asaas) ou imediato (DELETE + cobranças em aberto).
     *
     * @param  array{when: string, reason: string, detail?: ?string}  $input
     */
    public function cancel(string $tenantId, array $input, ?string $expectedVersion = null): array
    {
        return $this->lock->withLock($tenantId, function () use ($tenantId, $input, $expectedVersion) {
            $s = $this->lookup->load($tenantId);
            if (Js::truthy($expectedVersion) && SubscriptionRows::iso($s->updatedAt) !== $expectedVersion) {
                throw Errors::conflict('PREVIEW_CHANGED', 'A assinatura mudou. Confira uma nova prévia antes de confirmar.');
            }
            if ($s->status === 'CANCELED') {
                throw Errors::conflict('ALREADY_CANCELED', 'A assinatura já está cancelada.');
            }
            $gw = Js::truthy($s->asaasSubscriptionId) || SubscriptionGateway::issuancePending($s) ? $this->gateway->asaas()->platform() : null;
            if ($gw) {
                $s = $this->gateway->recoverIssuingSubscription($s, $gw);
            }
            $reason = mb_substr(implode(' — ', array_filter([$input['reason'] ?? null, $input['detail'] ?? null], [Js::class, 'truthy'])), 0, 1000);
            if (($input['when'] ?? null) === 'PERIOD_END') {
                $end = $s->status === 'PENDING_PAYMENT' ? null
                    : ($s->currentPeriodEnd && ! self::reached($s->currentPeriodEnd) ? $s->currentPeriodEnd
                        : ($s->status === 'TRIAL' && $s->tenant->trialEndsAt?->gt(Carbon::now()) ? $s->tenant->trialEndsAt : null));
                $cancelAt = $end ?? Carbon::now();
                $limit = $end ? B::isoOf($end) : self::today();
                // Assinatura de outro ambiente não existe nesta conta: o cancelamento segue só no Orvya.
                if (SubscriptionGateway::inEnvironment($gw, $s->asaasSubscriptionId)) {
                    $gw->updateSubscription($s->asaasSubscriptionId, ['status' => 'INACTIVE']);
                    foreach (B::arrList($gw->subscriptionPayments($s->asaasSubscriptionId)) as $p) {
                        if (empty($p['deleted']) && strcmp((string) $p['dueDate'], $limit) >= 0 && in_array($p['status'] ?? null, ['PENDING', 'OVERDUE'], true)) {
                            $gw->deletePayment($p['id']);
                            PlatformInvoice::admin()->where('asaasPaymentId', $p['id'])->whereIn('status', ['PENDING', 'OVERDUE'])->update(['status' => 'CANCELED', 'canceledAt' => Carbon::now(), 'updatedAt' => Carbon::now()]);
                        }
                    }
                }
                Db::adminTx(function () use ($s, $cancelAt, $reason, $tenantId) {
                    SubscriptionRows::saveSub($s->id, ['cancelAt' => $cancelAt, 'cancelReason' => $reason, 'asaasStatus' => Js::truthy($s->asaasSubscriptionId) ? 'INACTIVE' : $s->asaasStatus, 'lastAsaasOpAt' => Carbon::now()] + SubscriptionRows::PENDING_CLEAR);
                    $this->audit->log(['action' => 'subscription.cancel', 'entity' => 'Subscription', 'entityId' => $s->id, 'tenantId' => $tenantId, 'before' => ['status' => $s->status], 'after' => ['when' => 'PERIOD_END', 'cancelAt' => $cancelAt], 'reason' => $reason]);
                });
                if (! $end) {
                    $this->cancelNow($this->lookup->load($tenantId), $reason, $gw, false);
                }

                return $this->views->subscriptionView($this->lookup->load($tenantId));
            }
            $this->cancelNow($s, $reason, $gw);

            return $this->views->subscriptionView($this->lookup->load($tenantId));
        });
    }

    private function cancelNow(Subscription $s, string $reason, mixed $gw, bool $cancelDebts = true): void
    {
        $platform = fn () => $gw ?? $this->gateway->asaas()->platform();
        $uncertain = PlatformInvoice::admin()->where('subscriptionId', $s->id)->whereIn('status', B::OPEN_STATUSES)->whereNull('asaasPaymentId')->whereNotNull('externalReference')->get();
        foreach ($uncertain as $inv) {
            $remote = B::arr($platform()->findPaymentByExternalReference($inv->externalReference));
            if (! $remote) {
                if (! SubscriptionGateway::issuanceExpired($inv->updatedAt)) {
                    throw Errors::conflict('ISSUANCE_VERIFYING', 'Ainda estamos confirmando com o provedor de pagamentos a emissão de uma fatura. Aguarde alguns minutos antes de cancelar a assinatura.');
                }
                // Nunca chegou ao provedor: não há o que pagar nem o que excluir lá.
                $inv->update(['status' => 'CANCELED', 'canceledAt' => Carbon::now(), 'failureReason' => 'A cobrança não chegou a ser emitida.']);

                continue;
            }
            $this->invoices->upsertInvoiceFromPayment($s, $remote, $inv->kind, $inv->description);
            if (B::isPaid($remote['status'] ?? null)) {
                $this->gateway->applyRemotePayment($remote);
            }
        }
        $this->planChange->dropRemaining($s);
        // Cancelado na hora, vale o dia de São Paulo: à noite, a data em UTC já é a do dia seguinte.
        $limit = $s->cancelAt?->gt(Carbon::now()) ? B::isoOf($s->cancelAt) : min(B::isoOf($s->cancelAt) ?? self::today(), self::today());
        // Contratação que nunca valeu: nenhuma fatura dela vira dívida, e as do contrato anterior ficam.
        $pending = $s->status === 'PENDING_PAYMENT' && ! $cancelDebts;
        $remoteIds = [];
        // Assinatura e cobranças de outro ambiente (`sim_…` × real) não existem nesta conta: só o registro local é cancelado.
        if (SubscriptionGateway::inEnvironment($gw, $s->asaasSubscriptionId)) {
            foreach (B::arrList($gw->subscriptionPayments($s->asaasSubscriptionId)) as $p) {
                $remoteIds[] = $p['id'];
                if (empty($p['deleted']) && in_array($p['status'] ?? null, ['PENDING', 'OVERDUE'], true) && ($cancelDebts || $pending || strcmp((string) $p['dueDate'], $limit) >= 0)) {
                    $gw->deletePayment($p['id']);
                    PlatformInvoice::admin()->where('asaasPaymentId', $p['id'])->update(['status' => 'CANCELED', 'canceledAt' => Carbon::now(), 'updatedAt' => Carbon::now()]);
                }
            }
            $gw->deleteSubscription($s->asaasSubscriptionId);
        }
        $openQuery = $pending ? $this->lookup->contractInvoices($s, $remoteIds)
            : PlatformInvoice::admin()->where('subscriptionId', $s->id)->whereIn('status', ['PENDING', 'OVERDUE', 'AWAITING_RISK_ANALYSIS']);
        if (! $cancelDebts && ! $pending) {
            $openQuery->where('dueDate', '>=', B::dateOf($limit));
        }
        $open = $openQuery->get();
        foreach ($open as $inv) {
            if (Js::truthy($inv->asaasPaymentId) && SubscriptionGateway::inEnvironment($platform(), $inv->asaasPaymentId)) {
                $remote = B::arr($platform()->getPayment($inv->asaasPaymentId));
                if ($remote && B::isPaid($remote['status'] ?? null)) {
                    $this->gateway->applyRemotePayment($remote);

                    continue;
                }
                if (! $cancelDebts && ! $pending && $remote && empty($remote['deleted']) && strcmp((string) $remote['dueDate'], $limit) < 0) {
                    $this->invoices->upsertInvoiceFromPayment($s, $remote);

                    continue;
                }
                $platform()->deletePayment($inv->asaasPaymentId);
            }
            PlatformInvoice::admin()->findOrFail($inv->id)->update(['status' => 'CANCELED', 'canceledAt' => Carbon::now()]);
        }
        // Contratação que não chegou a valer devolve o uso do cupom, como na desistência. O preço dele sai junto: valeria na próxima.
        $before = $s->status === 'PENDING_PAYMENT' ? $this->lookup->checkoutStart($s)?->before : null;
        $coupon = $s->status === 'PENDING_PAYMENT' && $s->customPrice !== null && B::money2($s->customPrice) !== (is_array($before) ? ($before['customPrice'] ?? null) : null);
        Db::adminTx(function () use ($s, $reason, $open, $coupon) {
            if ($coupon) {
                $this->coupons->release($s->tenantId, $s->customPrice);
            }
            SubscriptionRows::saveSub($s->id, [
                'status' => 'CANCELED', 'canceledAt' => Carbon::now(), 'cancelAt' => null, 'cancelReason' => $reason,
                'asaasStatus' => Js::truthy($s->asaasSubscriptionId) ? 'INACTIVE' : null, 'lastAsaasOpAt' => Carbon::now(),
            ] + ($coupon ? ['customPrice' => null] : []) + SubscriptionRows::PENDING_CLEAR);
            $this->lifecycle->transition($s->tenantId, 'CANCELED', 'SUBSCRIPTION_CANCELED', ['reason' => $reason, 'strict' => false]);
            $this->audit->log([
                'action' => 'subscription.cancel', 'entity' => 'Subscription', 'entityId' => $s->id, 'tenantId' => $s->tenantId, 'before' => ['status' => $s->status],
                'after' => ['when' => 'NOW', 'status' => 'CANCELED', 'invoicesCanceled' => $open->count()], 'reason' => $reason,
            ]);
        });
    }

    /** Efetiva um cancelamento agendado (cancelAt atingido) ou da régua. */
    public function applyCancellation(string $subscriptionId, string $reason): void
    {
        $s = $this->lookup->loadById($subscriptionId);
        $this->lock->withLock($s->tenantId, function () use ($s, $reason) {
            $current = $this->lookup->load($s->tenantId);
            if ($current->status === 'CANCELED') {
                return;
            }
            $this->cancelNow($current, $reason, Js::truthy($current->asaasSubscriptionId) ? $this->gateway->asaas()->platform() : null, ! $current->cancelAt);
        });
    }

    /** Desfaz o cancelamento agendado (REATIVAR antes de cancelAt). */
    public function undoCancel(string $tenantId, ?string $expectedVersion = null): array
    {
        return $this->lock->withLock($tenantId, function () use ($tenantId, $expectedVersion) {
            $s = $this->lookup->load($tenantId);
            if (Js::truthy($expectedVersion) && SubscriptionRows::iso($s->updatedAt) !== $expectedVersion) {
                throw Errors::conflict('PREVIEW_CHANGED', 'A assinatura mudou. Confira uma nova prévia antes de confirmar.');
            }
            if ($s->status === 'CANCELED') {
                throw Errors::conflict('CANCEL_ALREADY_EFFECTIVE', 'O cancelamento já foi efetivado. Contrate novamente um plano.');
            }
            if (! $s->cancelAt) {
                throw Errors::conflict('NOT_SCHEDULED', 'Não há cancelamento agendado.');
            }
            if (self::reached($s->cancelAt)) {
                throw Errors::conflict('CANCEL_ALREADY_EFFECTIVE', 'A data do cancelamento já foi atingida. Aguarde a conclusão para solicitar uma nova contratação.');
            }
            $value = B::subscriptionValue($s, $s->plan);
            $recurring = Js::truthy($s->asaasSubscriptionId) && $value > 0;
            $gw = $recurring ? $this->gateway->asaas()->platform() : null;
            // Assinatura de outro ambiente: o cancelamento valeu só no Orvya e é desfeito só nele.
            if (SubscriptionGateway::inEnvironment($gw, $s->asaasSubscriptionId)) {
                try {
                    // A mudança agendada já tinha levado ao provedor o valor e o ciclo novos, e o cancelamento a descartou:
                    // a recorrência volta com as condições do plano atual, não com as que estavam gravadas lá.
                    $gw->updateSubscription($s->asaasSubscriptionId, [
                        'status' => 'ACTIVE', 'billingType' => B::hostedBillingType($s->billingType), 'nextDueDate' => B::isoOf($s->currentPeriodEnd) ?? B::addDaysIso(B::todaySP(), 1),
                        'value' => $value, 'cycle' => $s->cycle, 'description' => SubscriptionRows::description($s->plan, $s->cycle),
                    ]);
                } catch (AppError $e) {
                    throw $e;
                } catch (Throwable $e) {
                    throw Errors::upstream($e->getMessage());
                }
            }
            Db::adminTx(function () use ($s, $tenantId, $recurring) {
                SubscriptionRows::saveSub($s->id, ['cancelAt' => null, 'cancelReason' => null, 'asaasStatus' => $recurring ? 'ACTIVE' : $s->asaasStatus, 'lastAsaasOpAt' => Carbon::now()]);
                $this->audit->log(['action' => 'subscription.cancel.undo', 'entity' => 'Subscription', 'entityId' => $s->id, 'tenantId' => $tenantId, 'before' => ['cancelAt' => $s->cancelAt]]);
            });

            return $this->views->subscriptionView($this->lookup->load($tenantId));
        });
    }
}
