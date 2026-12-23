<?php

namespace App\Modules\Subscription;

use App\Core\Errors\Errors;
use App\Core\Support\Js;
use App\Models\Plan;
use App\Models\PlatformInvoice;
use App\Models\Subscription;
use App\Modules\Subscription\BillingUtil as B;
use Illuminate\Support\Carbon;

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
            'value' => B::fixed2(B::invoiceValue($p)),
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
            $moved = B::ms($existing->dueDate) !== B::ms($data['dueDate']);
            $slipChanged = B::fixed2($existing->value) !== $data['value'] || $moved || $existing->asaasPaymentId !== $p['id'];
            if ($moved && ! $existing->originalDueDate) {
                $data['originalDueDate'] = $existing->dueDate;
            }
            // A emissão que estava em verificação chegou. Se a fatura já tinha sido dada como não emitida, a cobrança existe e volta a valer.
            if (! Js::truthy($existing->asaasPaymentId) && empty($p['deleted'])) {
                $data['failureReason'] = null;
                if ($existing->status === 'CANCELED') {
                    $data += ['status' => 'PENDING', 'canceledAt' => null];
                }
            }
            // Na recorrência, a descrição acompanha a do provedor: a mudança agendada troca o plano da renovação já emitida.
            if ($existing->kind === 'SUBSCRIPTION' && Js::truthy($p['description'] ?? null)) {
                $data['description'] = $p['description'];
            }
            $existing->update($data + ['asaasPaymentId' => $p['id']] + ($slipChanged ? ['identificationField' => null] : []));

            return $existing;
        }

        $cycle = $kind === 'SUBSCRIPTION' ? B::g($sub, 'cycle') : null;
        if ($kind === 'SUBSCRIPTION' && $sub instanceof Subscription && self::afterScheduledChange($sub, $data['dueDate'])) {
            $cycle = $sub->pendingCycle ?? $cycle;
            $description = SubscriptionRows::description(Plan::admin()->find($sub->pendingPlanId ?? $sub->planId), $cycle);
        }

        return PlatformInvoice::admin()->create($data + [
            'subscriptionId' => $subId, 'tenantId' => $subTenant, 'kind' => $kind, 'cycle' => $cycle,
            'description' => $description ?? ($p['description'] ?? null), 'asaasPaymentId' => $p['id'], 'status' => 'PENDING',
        ]);
    }

    /** A cobrança desta data já é a da mudança agendada (plano, ciclo e preço novos), e não a do plano atual. */
    public static function afterScheduledChange(Subscription $sub, Carbon $due): bool
    {
        return $sub->pendingChangeAt !== null && $due->gte($sub->pendingChangeAt);
    }
}
