<?php

namespace App\Modules\Subscription;

use App\Core\Errors\Errors;
use App\Models\PlatformInvoice;
use App\Models\Subscription;
use App\Modules\Subscription\BillingUtil as B;

/**
 * Escrita da fatura da plataforma a partir de uma cobrança do provedor, extraída de SubscriptionService sem
 * alteração de comportamento. A idempotência continua a mesma: a fatura é localizada por `asaasPaymentId` ou pela
 * referência externa `inv:`, uma fatura de outra assinatura gera INVOICE_OWNER_MISMATCH e uma já paga é devolvida
 * sem alteração. Não abre transação: continua rodando dentro da transação de quem chama.
 */
class PlatformInvoiceWrites
{
    /**
     * Grava/atualiza a PlatformInvoice a partir de uma cobrança do Asaas (idempotente por asaasPaymentId).
     * Usa a conexão administrativa: dentro de `Db::adminTx` participa da transação de quem chama.
     *
     * @param  Subscription|array{id: string, tenantId: string, cycle?: ?string}  $sub
     * @param  array<string, mixed>  $p
     */
    public function upsertInvoiceFromPayment(Subscription|array $sub, array $p, ?string $kind = null, ?string $description = null): PlatformInvoice
    {
        $kind ??= 'SUBSCRIPTION';
        $subId = B::g($sub, 'id');
        $subTenant = B::g($sub, 'tenantId');
        $net = $p['netValue'] ?? null;
        $data = [
            'value' => B::fixed2($p['value'] ?? null),
            'netValue' => $net !== null ? B::fixed2($net) : null,
            'dueDate' => B::dateOf((string) $p['dueDate']),
            'billingType' => $p['billingType'] ?? null,
            'invoiceUrl' => $p['invoiceUrl'] ?? null,
            'bankSlipUrl' => $p['bankSlipUrl'] ?? null,
        ];
        $ref = (string) ($p['externalReference'] ?? '');
        $existing = PlatformInvoice::admin()->where('asaasPaymentId', $p['id'])->first()
            ?? (str_starts_with($ref, 'inv:') ? PlatformInvoice::admin()->find(substr($ref, 4)) : null);
        if ($existing) {
            if ($existing->subscriptionId !== $subId || $existing->tenantId !== $subTenant) {
                throw Errors::conflict('INVOICE_OWNER_MISMATCH', 'A cobrança pertence a outra assinatura.');
            }
            if (B::isPaid($existing->status)) {
                return $existing;
            }
            $slipChanged = B::fixed2($existing->value) !== $data['value'] || B::ms($existing->dueDate) !== B::ms($data['dueDate']) || $existing->asaasPaymentId !== $p['id'];
            $existing->update($data + ['asaasPaymentId' => $p['id']] + ($slipChanged ? ['identificationField' => null] : []));

            return $existing;
        }

        return PlatformInvoice::admin()->create($data + [
            'subscriptionId' => $subId, 'tenantId' => $subTenant, 'kind' => $kind, 'cycle' => $kind === 'SUBSCRIPTION' ? B::g($sub, 'cycle') : null,
            'description' => $description ?? ($p['description'] ?? null), 'asaasPaymentId' => $p['id'], 'status' => 'PENDING',
        ]);
    }
}
