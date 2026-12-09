<?php

namespace App\Modules\Subscription;

use App\Core\Database\Db;
use App\Core\Services\AuditService;
use App\Core\Support\Js;
use App\Models\AuditLog;
use App\Models\Plan;
use App\Models\Tenant;
use App\Modules\Subscription\BillingUtil as B;
use ArrayObject;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Crons de vencimento — `trial.expire` (00:30) e `limits.expire` (00:40) — extraídas de SubscriptionService sem
 * alteração de comportamento. A paginação por cursor, o lock consultivo por escritório, as guardas de
 * idempotência (a auditoria tenant.trial.expired dentro da janela) e o envio do e-mail só depois do commit
 * ficam intactos.
 */
class TrialExpiry
{
    public function __construct(
        private AuditService $audit,
        private TenantLifecycleService $lifecycle,
        private SubscriptionQuota $quota,
        private SubscriptionLookup $lookup,
    ) {}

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
}
