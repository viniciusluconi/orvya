<?php

namespace App\Modules\Asaas;

use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Support\Js;
use Illuminate\Support\Str;
use Throwable;

/**
 * NFS-e das cobranças, nas contas cujo provedor oferece nota fiscal: nota atual da cobrança com os padrões de emissão,
 * emissão de uma nova e consulta aos serviços municipais do provedor.
 */
class TenantChargeInvoices
{
    public function __construct(
        private AuditService $audit,
        private TenantChargeCache $cache,
        private TenantChargeAccount $accounts,
        private TenantChargeRules $rules,
        private TenantChargeProviderData $data,
    ) {}

    /** @return array<string, mixed> */
    public function invoice(string $id, string $accountId): array
    {
        [$account, $gw] = $this->accounts->credentialed($accountId);
        $this->rules->requireInvoices($gw);
        $p = $this->rules->payment($gw, $id);
        try {
            $list = $gw->listInvoices(['payment' => $id]);
        } catch (Throwable $e) {
            throw Errors::rule('ASAAS_INVOICES_UNAVAILABLE', "Notas fiscais indisponíveis nesta conta do provedor: {$e->getMessage()}");
        }
        $current = null;
        foreach ($list as $i) {
            if (TenantChargeFormat::liveInvoice($i)) {
                $current = $i;
                break;
            }
        }
        $current ??= $list[0] ?? null;
        $cus = $this->data->customers($account, $gw, [$p['customer'] ?? '']);

        return [
            'invoice' => $current ? ['id' => $current['id'], 'status' => $current['status'], 'statusDescription' => $current['statusDescription'] ?? null, 'number' => $current['number'] ?? null, 'pdfUrl' => $current['pdfUrl'] ?? null, 'xmlUrl' => $current['xmlUrl'] ?? null, 'effectiveDate' => $current['effectiveDate'] ?? null, 'value' => $current['value'] ?? null] : null,
            'canIssue' => ! $current || ! TenantChargeFormat::liveInvoice($current),
            'defaults' => ['serviceDescription' => $p['description'] ?? '', 'value' => TenantChargeFormat::fix2($p['value'] ?? 0), 'effectiveDate' => TenantChargeFormat::todaySP(), 'customerName' => $cus[$p['customer'] ?? '']['name'] ?? $p['payer']['name'] ?? null],
        ];
    }

    /** @return array<string, mixed> */
    public function issueInvoice(string $id, array $input): array
    {
        [$account, $gw] = $this->accounts->credentialed($input['accountId']);
        $this->rules->requireInvoices($gw);
        $p = $this->rules->payment($gw, $id);
        if (in_array($p['status'] ?? null, ['REFUNDED', 'REFUND_REQUESTED', 'REFUND_IN_PROGRESS'], true)) {
            throw Errors::conflict('CHARGE_REFUNDED', 'Cobranças estornadas não podem receber nota fiscal.');
        }
        try {
            $existing = $gw->listInvoices(['payment' => $id]);
        } catch (Throwable) {
            $existing = [];
        }
        foreach ($existing as $i) {
            if (TenantChargeFormat::liveInvoice($i)) {
                throw Errors::conflict('INVOICE_ALREADY_EXISTS', 'Já existe uma nota fiscal para esta cobrança.');
            }
        }
        if (strcmp($input['effectiveDate'], TenantChargeFormat::todaySP()) < 0) {
            throw Errors::field('effectiveDate', 'A data de emissão deve ser hoje ou futura.');
        }
        if (Js::number($input['deductions']) >= Js::number($input['value'])) {
            throw Errors::field('deductions', 'As deduções devem ser menores que o valor da nota.');
        }
        $invoice = $gw->createInvoice([
            'payment' => $id,
            'serviceDescription' => $input['serviceDescription'],
            'observations' => $input['observations'],
            'externalReference' => "invoice:$id:".Str::uuid(),
            'value' => Js::number($input['value']),
            'deductions' => Js::number($input['deductions']),
            'effectiveDate' => $input['effectiveDate'],
            'municipalServiceId' => $input['municipalServiceId'] ?? null,
            'municipalServiceCode' => $input['municipalServiceCode'] ?? null,
            'municipalServiceName' => $input['municipalServiceName'],
            'taxes' => $input['taxes'],
        ]);
        $this->cache->invalidate($account->id);
        $this->audit->log(['action' => 'financial.charge.invoice', 'entity' => 'Charge', 'entityId' => $id, 'after' => ['invoiceId' => $invoice['id'], 'status' => $invoice['status'] ?? null, 'value' => Js::number($input['value']), 'effectiveDate' => $input['effectiveDate']]]);

        return ['id' => $invoice['id'], 'status' => $invoice['status'] ?? null, 'number' => $invoice['number'] ?? null, 'pdfUrl' => $invoice['pdfUrl'] ?? null];
    }

    /** @return list<array<string, mixed>> */
    public function municipalServices(string $accountId, string $q): array
    {
        [, $gw] = $this->accounts->credentialed($accountId);
        $this->rules->requireInvoices($gw);
        try {
            return $gw->municipalServices($q);
        } catch (Throwable $e) {
            throw Errors::rule('ASAAS_FISCAL_INFO_MISSING', "Não foi possível consultar os serviços municipais no provedor. Verifique as informações fiscais da conta. ({$e->getMessage()})");
        }
    }
}
