<?php

namespace App\Modules\Subscription;

use App\Core\Support\Js;
use App\Modules\Asaas\AsaasGateway;
use App\Modules\Asaas\AsaasService;
use App\Modules\Asaas\TenantAsaasService;
use App\Modules\Asaas\WebhooksService;
use App\Modules\Subscription\BillingUtil as B;

/**
 * Conversa da assinatura com o provedor de cobrança, extraída de SubscriptionService sem alteração de comportamento:
 * resolução do gateway, verificação de ambiente e reaproveitamento do próprio pipeline de webhooks para aplicar uma
 * cobrança lida do provedor, na mesma ordem de eventos e com a mesma ingestão `inline => await`.
 */
class SubscriptionGateway
{
    public function asaas(): AsaasService
    {
        return app(AsaasService::class);
    }

    private function webhooks(): WebhooksService
    {
        return app(WebhooksService::class);
    }

    /** @param array<string, mixed> $p */
    public function applyRemotePayment(array $p): void
    {
        $this->webhooks()->ingest(['scope' => 'PLATFORM', 'provider' => 'ASAAS_RECONCILE', 'payload' => TenantAsaasService::simulatedPayload('PAYMENT_UPDATED', $p, 'evt_sub_sync')], ['inline' => 'await']);
        $status = ! empty($p['deleted']) ? 'CANCELED' : B::mapRemoteStatus($p['status'] ?? null);
        if ($status && $status !== 'PENDING') {
            $this->webhooks()->ingest(['scope' => 'PLATFORM', 'provider' => 'ASAAS_RECONCILE', 'payload' => TenantAsaasService::simulatedPayload(B::eventForStatus($status), $p, 'evt_sub_sync')], ['inline' => 'await']);
        }
    }

    /** O id (assinatura ou cobrança) existe na conta do gateway: `sim_…` só no simulado; os demais, só com a chave real. */
    public static function inEnvironment(?AsaasGateway $gw, ?string $id): bool
    {
        return $gw !== null && Js::truthy($id) && AsaasService::sameEnvironment($gw, (string) $id);
    }
}
