<?php

namespace App\Modules\Subscription;

use App\Modules\Tenants\PlanLimitsService;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Reconciliação da cota de monitoramento depois de uma mudança de plano, extraída de SubscriptionService sem
 * alteração de comportamento: a falha é registrada e adiada, nunca derruba a operação de assinatura que a chamou.
 */
class SubscriptionQuota
{
    public function __construct(private PlanLimitsService $limits) {}

    /** Aplica o limite de monitoramentos do plano vigente (suspende excedentes ou retoma vagas). Falha não desfaz a troca: a cota é reconciliada de novo nos ciclos de monitoramento. */
    public function syncMonitoringQuota(string $tenantId): void
    {
        try {
            $this->limits->monitoringQuota($tenantId);
        } catch (Throwable $e) {
            Log::warning("Cota de monitoramento de $tenantId será reconciliada depois: ".$e->getMessage());
        }
    }
}
