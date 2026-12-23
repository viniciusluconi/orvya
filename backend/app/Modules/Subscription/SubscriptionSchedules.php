<?php

namespace App\Modules\Subscription;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Support\Js;
use App\Models\AuditLog;
use App\Models\Plan;
use App\Models\Subscription;
use App\Modules\Subscription\BillingUtil as B;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Agendamentos da assinatura — reprecificação na renovação e a cron `subscriptions.applyScheduled` (00:20) —
 * extraídos de SubscriptionService sem alteração de comportamento. A idempotência por runId, as guardas que
 * recusam o agendamento, a ordem entre a atualização remota e a transação local e o isolamento por escritório
 * de cada falha na cron ficam intactos.
 */
class SubscriptionSchedules
{
    public function __construct(
        private AuditService $audit,
        private SubscriptionLock $lock,
        private SubscriptionQuota $quota,
        private SubscriptionLookup $lookup,
        private SubscriptionGateway $gateway,
        private SubscriptionCancellation $cancellation,
    ) {}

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
                    // Como em MetricsService::paying: quem não paga (cortesia, suspenso) não entra na receita recorrente.
                    $deltaMrr = in_array($full->status, ['ACTIVE', 'PAST_DUE'], true) && ! $full->isComplimentary ? B::round2(($cycle === 'YEARLY' ? $value / 12 : $value) - B::monthlyValue($full, $full->plan)) : 0;
                    Db::adminTx(function () use ($full, $plan, $cycle, $value, $deltaMrr) {
                        SubscriptionRows::saveSub($full->id, [
                            'planId' => $plan->id, 'cycle' => $cycle, 'contractedPrice' => B::fixed2($value), 'planVersion' => SubscriptionRows::planVersionUp(),
                            'customPrice' => $full->pendingCustomPrice, 'lastAsaasOpAt' => Carbon::now(),
                        ] + SubscriptionRows::PENDING_CLEAR);
                        Ctx::asSystem(fn () => $this->audit->log([
                            'action' => 'subscription.plan.change', 'entity' => 'Subscription', 'entityId' => $full->id, 'tenantId' => $full->tenantId,
                            'before' => ['planCode' => $full->plan->code, 'cycle' => $full->cycle],
                            'after' => ['planCode' => $plan->code, 'cycle' => $cycle, 'when' => 'SCHEDULED', 'deltaMrr' => $deltaMrr],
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
}
