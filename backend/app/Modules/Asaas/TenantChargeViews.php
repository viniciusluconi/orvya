<?php

namespace App\Modules\Asaas;

use App\Core\Support\Js;
use App\Modules\Charges\ChargeGatewayUtils;

/**
 * Linhas da aba Cobranças: a cobrança do provedor virada em linha da listagem, o agrupamento das parcelas de carnê
 * numa linha só (Efí) e a expansão de `carnet:<id>` nas parcelas em aberto. Extraídos de TenantChargesService sem
 * alteração de comportamento; os valores passam por TenantChargeFormat::fix2, como já passavam.
 */
class TenantChargeViews
{
    /** A cancelada pelo escritório vem marcada como removida; a que só passou do prazo de pagamento, não. */
    private static function statusLabel(array $p, ?string $status): ?string
    {
        return $status === 'CANCELED' ? (Js::truthy($p['deleted'] ?? null) ? 'Cancelada' : 'Expirada') : (Schemas::CHARGE_STATUS_LABEL[$status] ?? $status);
    }

    /** @return array<string, mixed> */
    public function view(array $p, array $cus, array $inv): array
    {
        $payer = $p['payer'] ?? null;
        $c = $cus[$p['customer'] ?? ''] ?? (Js::truthy($payer) ? ['name' => $payer['name'] ?? null, 'email' => $payer['email'] ?? null, 'contactId' => $p['contactId'] ?? null] : null);
        $origin = TenantChargeFormat::originOf($p);
        $status = $p['status'] ?? null;
        $billingType = $p['billingType'] ?? null;
        $invoice = $inv[$p['id']] ?? null;
        $fine = $p['fine'] ?? null;
        $interest = $p['interest'] ?? null;
        $discount = $p['discount'] ?? null;

        return [
            'id' => $p['id'],
            'customerId' => $p['customer'] ?? null,
            'customerName' => $c['name'] ?? 'Cliente não identificado',
            'customerEmail' => $c['email'] ?? null,
            'contactId' => $c['contactId'] ?? null,
            'value' => TenantChargeFormat::fix2($p['value'] ?? 0),
            'netValue' => ($p['netValue'] ?? null) === null ? null : TenantChargeFormat::fix2($p['netValue']),
            'description' => $p['description'] ?? null,
            'billingType' => $billingType,
            'billingTypeLabel' => Schemas::CHARGE_BILLING_TYPE_LABEL[$billingType] ?? $billingType,
            'status' => $status,
            'statusLabel' => self::statusLabel($p, $status),
            'group' => TenantChargeFormat::GROUP_OF[$status] ?? null,
            'dueDate' => $p['dueDate'] ?? null,
            'paymentDate' => $p['clientPaymentDate'] ?? $p['paymentDate'] ?? null,
            'dateCreated' => $p['dateCreated'] ?? null,
            'invoiceUrl' => $p['invoiceUrl'] ?? null,
            'bankSlipUrl' => $p['bankSlipUrl'] ?? null,
            'installment' => $p['installment'] ?? null,
            'installmentNumber' => $p['installmentNumber'] ?? null,
            'postalService' => Js::truthy($p['postalService'] ?? null),
            'fine' => Js::truthy($fine) ? ['value' => TenantChargeFormat::num($fine['value'] ?? 0), 'type' => $fine['type'] ?? 'PERCENTAGE'] : null,
            'interestPct' => Js::truthy($interest) ? TenantChargeFormat::num($interest['value'] ?? 0) : null,
            'discount' => Js::truthy($discount) ? ['value' => TenantChargeFormat::num($discount['value'] ?? 0), 'type' => $discount['type'] ?? 'PERCENTAGE', 'dueDateLimitDays' => $discount['dueDateLimitDays'] ?? 0] : null,
            'origin' => $origin['kind'] ?? null,
            'originId' => $origin['id'] ?? null,
            'source' => TenantChargeFormat::sourceOf($p),
            'editable' => TenantChargeFormat::isEditable($status) && ! $origin,
            'removable' => TenantChargeFormat::isEditable($status),
            'printable' => Js::truthy($p['bankSlipUrl'] ?? null) && ! TenantChargeFormat::isPaid($status),
            'invoice' => Js::truthy($invoice) ? ['id' => $invoice['id'], 'status' => $invoice['status'], 'number' => $invoice['number'] ?? null, 'pdfUrl' => $invoice['pdfUrl'] ?? null] : null,
            'kind' => 'CHARGE',
            'carnet' => null,
        ];
    }

    /**
     * Efí: as parcelas de um carnê viram uma linha só (como no painel da Efí), com parcelas pagas/total, próximo
     * vencimento e valor total; o id da linha é `carnet:<id>`. Boletos e links avulsos seguem uma linha cada.
     *
     * @return list<array<string, mixed>>
     */
    public function groupCarnets(array $rows): array
    {
        $out = [];
        $carnets = [];
        foreach ($rows as $r) {
            if ($r['billingType'] === 'CARNET' && Js::truthy($r['installment'])) {
                $carnets[(string) $r['installment']][] = $r;
            } else {
                $out[] = $r;
            }
        }
        foreach ($carnets as $id => $parcels) {
            $id = (string) $id;
            usort($parcels, static fn ($a, $b) => strcmp((string) $a['dueDate'], (string) $b['dueDate']));
            $paid = count(array_filter($parcels, static fn ($r) => TenantChargeFormat::isPaid($r['status'])));
            $open = array_values(array_filter($parcels, static fn ($r) => TenantChargeFormat::isEditable($r['status'])));
            $overdue = in_array('OVERDUE', array_column($parcels, 'status'), true);
            $status = $paid === count($parcels) ? 'PAID' : ($overdue ? 'OVERDUE' : 'UP_TO_DATE');
            $first = $parcels[0];
            $description = (string) preg_replace('/^Parcela \d+ de \d+\.\s*/', '', (string) ($first['description'] ?? ''));
            $out[] = array_merge($first, [
                'id' => "carnet:$id",
                'kind' => 'CARNET',
                'carnet' => ['id' => $id, 'parcels' => count($parcels), 'paid' => $paid, 'nextDueDate' => $open[0]['dueDate'] ?? null],
                'value' => TenantChargeFormat::fix2(array_sum(array_map(static fn ($r) => Js::number($r['value']), $parcels))),
                'netValue' => null,
                'description' => $description !== '' ? $description : null,
                'status' => $status,
                'statusLabel' => Schemas::CARNET_STATUS_LABEL[$status],
                'group' => $status === 'PAID' ? 'RECEIVED' : ($overdue ? 'OVERDUE' : 'PENDING'),
                'dueDate' => $open[0]['dueDate'] ?? $parcels[count($parcels) - 1]['dueDate'],
                'paymentDate' => null,
                'installmentNumber' => null,
                'editable' => false,
                'removable' => $open !== [],
                'printable' => in_array(true, array_column($parcels, 'printable'), true),
                'invoice' => null,
            ]);
        }

        return $out;
    }

    /**
     * Ids da listagem → cobranças: `carnet:<id>` vira as parcelas em aberto do carnê.
     *
     * @return list<string>
     */
    public function expandCarnets(object $gw, array $ids): array
    {
        $out = [];
        foreach ($ids as $id) {
            if (! str_starts_with($id, 'carnet:') || ! ChargeGatewayUtils::hasDetails($gw)) {
                $out[] = $id;

                continue;
            }
            $c = $gw->carnetDetail(substr($id, 7));
            foreach ($c['parcels'] ?? [] as $p) {
                if (! Js::truthy($p['deleted'] ?? null) && TenantChargeFormat::isEditable($p['status'] ?? null)) {
                    $out[] = $p['id'];
                }
            }
        }

        return array_values(array_unique($out));
    }
}
