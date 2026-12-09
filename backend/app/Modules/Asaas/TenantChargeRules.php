<?php

namespace App\Modules\Asaas;

use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Support\Js;
use App\Modules\Charges\ChargeGatewayUtils;

/**
 * Guardas das cobranças do escritório, extraídas de TenantChargesService sem alteração de comportamento: o que o
 * provedor da conta não oferece é recusado antes de qualquer chamada remota, o campo não editável é recusado com a
 * lista dos bloqueados, e a cobrança que não existe (ou está apagada) no provedor vira 404. `adjustments` monta
 * multa, juros e desconto no formato do provedor, sem tocar em nenhum valor.
 */
class TenantChargeRules
{
    /** @return array{fine: array<string, mixed>, interest: array<string, mixed>, discount: array<string, mixed>} */
    public function adjustments(array $input): array
    {
        return [
            'interest' => ['value' => $input['interestPct']],
            'fine' => ['value' => $input['fine']['value'], 'type' => $input['fine']['type']],
            'discount' => ['value' => $input['discount']['value'], 'type' => $input['discount']['type'], 'dueDateLimitDays' => $input['discount']['dueDateLimitDays']],
        ];
    }

    /** Recursos que o provedor da conta não oferece são recusados antes de qualquer chamada. */
    public function requireSupported(object $gw, array $input): void
    {
        $c = $gw->capabilities;
        $label = TenantChargeFormat::label($gw);
        if (! in_array($input['billingType'], $c['billingTypes'], true)) {
            throw Errors::field('billingType', "Forma de pagamento não disponível nas cobranças do $label.");
        }
        if ($input['installmentCount'] > 1 && ! Js::truthy($c['installments'])) {
            throw Errors::field('installmentCount', "O parcelamento não está disponível nas cobranças do $label.");
        }
        if ($input['installmentCount'] > 1 && Js::truthy($c['installmentBillingTypes']) && ! in_array($input['billingType'], $c['installmentBillingTypes'], true)) {
            $types = implode(' ou ', array_map(static fn ($t) => isset(Schemas::CHARGE_BILLING_TYPE_LABEL[$t]) ? mb_strtolower(Schemas::CHARGE_BILLING_TYPE_LABEL[$t]) : $t, $c['installmentBillingTypes']));
            throw Errors::field('installmentCount', "No $label, o parcelamento é feito pelo $types.");
        }
        if ($input['billingType'] === 'CARNET' && $input['discount']['value'] > 0) {
            throw Errors::field('discount', 'O carnê não aceita desconto.');
        }
        if ($input['fine']['type'] === 'FIXED' && $input['fine']['value'] > 0 && ! Js::truthy($c['fixedFine'])) {
            throw Errors::field('fine', "No $label, a multa é somente percentual.");
        }
        if ($input['postalService'] && ! Js::truthy($c['postalService'])) {
            throw Errors::field('postalService', "O envio pelos Correios não está disponível no $label.");
        }
    }

    /** Alterações fora dos campos editáveis do provedor (na Efí, só o vencimento) são recusadas. */
    public function requireEditable(object $gw, array $p, array $input): void
    {
        $allowed = $gw->capabilities['editableFields'];
        $changed = [
            'value' => TenantChargeFormat::cents(Js::number($input['value'])) !== TenantChargeFormat::cents(Js::number($p['value'] ?? 0)),
            'billingType' => $input['billingType'] !== ($p['billingType'] ?? null),
            'description' => ($input['description'] ?? '') !== ($p['description'] ?? ''),
            'postalService' => Js::truthy($input['postalService']) !== Js::truthy($p['postalService'] ?? null),
        ];
        $blocked = [];
        foreach ($changed as $field => $diff) {
            if ($diff && ! in_array($field, $allowed, true)) {
                $blocked[] = $field;
            }
        }
        if ($blocked !== []) {
            throw new AppError(422, 'CHARGE_UNSUPPORTED', 'No '.TenantChargeFormat::label($gw).', só é possível alterar o vencimento de uma cobrança emitida.', ['fields' => $blocked]);
        }
    }

    public function requireInvoices(object $gw): void
    {
        if (! Js::truthy($gw->capabilities['invoices'] ?? null)) {
            throw new AppError(422, 'CHARGE_UNSUPPORTED', 'A nota fiscal (NFS-e) não está disponível nas cobranças do '.TenantChargeFormat::label($gw).'.');
        }
    }

    public function payment(object $gw, string $id): array
    {
        $p = $gw->getPayment($id);
        if (! $p || Js::truthy($p['deleted'] ?? null)) {
            throw Errors::notFound('Cobrança não encontrada no provedor da conta.');
        }

        return $p;
    }

    public function withDetails(object $gw): object
    {
        if (! ChargeGatewayUtils::hasDetails($gw)) {
            throw new AppError(422, 'CHARGE_UNSUPPORTED', 'O detalhamento não está disponível nas cobranças do '.TenantChargeFormat::label($gw).'.');
        }

        return $gw;
    }
}
