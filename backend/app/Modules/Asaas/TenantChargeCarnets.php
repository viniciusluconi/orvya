<?php

namespace App\Modules\Asaas;

use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Support\Js;
use App\Models\Bill;
use App\Models\FinancialAccount;
use App\Models\FinancialEntry;
use App\Modules\Charges\ChargeGatewayUtils;
use App\Modules\Subscription\BillingUtil;

/**
 * Painel do provedor para uma cobrança ou um carnê (provedores com detalhe, hoje a Efí): detalhe, parcelas e totais do
 * carnê, baixa manual, mudança de vencimento, cancelamento do carnê, anotação no histórico e reenvio por e-mail.
 */
class TenantChargeCarnets
{
    public function __construct(
        private TenantAsaasService $tenantAsaas,
        private AuditService $audit,
        private TenantChargeCache $cache,
        private TenantChargeAccount $accounts,
        private TenantChargeViews $views,
        private TenantChargeRules $rules,
        private TenantChargeProviderData $data,
    ) {}

    /**
     * Boleto, link ou parcela de carnê: dados da cobrança e do cliente, histórico, itens e links do provedor.
     *
     * @return array<string, mixed>
     */
    public function detail(string $id, string $accountId): array
    {
        [$account, $gw] = $this->accounts->credentialed($accountId);
        $d = $this->rules->withDetails($gw)->chargeDetail($id);
        if (! $d || (Js::truthy($d['payment']['deleted'] ?? null) && ($d['history'] ?? []) === [])) {
            throw Errors::notFound('Cobrança não encontrada no provedor da conta.');
        }
        $cus = $this->data->customers($account, $gw, [$d['payment']['customer'] ?? '']);

        return ['provider' => $gw->provider, 'charge' => $this->views->view($d['payment'], $cus, []), 'customer' => $d['customer'] ?? null, 'history' => $d['history'] ?? null, 'items' => $d['items'] ?? null, 'links' => $d['links'] ?? null, 'carnet' => $d['carnet'] ?? null, 'createdAt' => $d['createdAt'] ?? null];
    }

    /**
     * Carnê: parcelas, totais, cliente, histórico e itens.
     *
     * @return array<string, mixed>
     */
    public function carnet(string $carnetId, string $accountId): array
    {
        [$account, $gw] = $this->accounts->credentialed($accountId);
        $c = $this->rules->withDetails($gw)->carnetDetail($carnetId);
        if (! $c) {
            throw Errors::notFound('Carnê não encontrado no provedor da conta.');
        }
        $source = $c['parcels'] ?? [];
        $deleted = [];
        foreach ($source as $x) {
            $deleted[(string) $x['id']] ??= Js::truthy($x['deleted'] ?? null);
        }
        $cus = $this->data->customers($account, $gw, array_values(array_unique(array_map(static fn ($p) => $p['customer'] ?? '', $source))));
        $parcels = array_map(fn ($p) => array_merge($this->views->view($p, $cus, []), ['links' => $p['links'] ?? null]), $source);
        $live = array_values(array_filter($parcels, static fn ($p) => ! ($deleted[(string) $p['id']] ?? false)));
        $open = array_values(array_filter($live, static fn ($p) => TenantChargeFormat::isEditable($p['status'])));
        usort($open, static fn ($a, $b) => strcmp((string) $a['dueDate'], (string) $b['dueDate']));
        $paid = count(array_filter($live, static fn ($p) => TenantChargeFormat::isPaid($p['status'])));
        $status = ($c['status'] ?? null) === 'canceled' ? 'CANCELED' : TenantChargeViews::carnetStatus(array_column($live, 'status'));

        return [
            'provider' => $gw->provider, 'id' => $c['id'], 'status' => $status, 'statusLabel' => TenantChargeViews::carnetStatusLabel($status), 'value' => TenantChargeFormat::fix2($c['value'] ?? 0), 'createdAt' => $c['createdAt'] ?? null,
            'parcelsCount' => count($parcels), 'paid' => $paid, 'nextDueDate' => $open[0]['dueDate'] ?? null, 'customer' => $c['customer'] ?? null, 'history' => $c['history'] ?? null, 'items' => $c['items'] ?? null, 'links' => $c['links'] ?? null,
            'parcels' => array_map(static fn ($p) => array_merge($p, ['canceled' => $deleted[(string) $p['id']] ?? false]), $parcels),
        ];
    }

    /**
     * Marcar como pago (baixa manual no provedor); lançamentos/faturas de origem recebem a baixa pelo pipeline.
     *
     * @return array<string, mixed>
     */
    public function settle(string $id, string $accountId): array
    {
        [$account, $gw] = $this->accounts->credentialed($accountId);
        $p = $this->rules->payment($gw, $id);
        if (! TenantChargeFormat::isEditable($p['status'] ?? null)) {
            throw Errors::conflict('CHARGE_NOT_EDITABLE', 'Somente cobranças aguardando pagamento ou vencidas podem ser marcadas como pagas.');
        }
        $this->rules->withDetails($gw)->settle($id);
        $after = $gw->getPayment($id);
        if ($after) {
            $this->tenantAsaas->ingestRemoteState($account, $gw->provider, $after, ['eventId' => "settle_$id"]);
        }
        $this->cache->invalidate($account->id);
        $this->audit->log(['action' => 'financial.charge.settle', 'entity' => 'Charge', 'entityId' => $id, 'before' => ['status' => $p['status'] ?? null], 'after' => ['status' => $after['status'] ?? null]]);

        return $this->detail($id, $accountId);
    }

    /**
     * Novo vencimento de uma cobrança ou parcela (a Efí exige data posterior a hoje), também no lançamento ou na fatura
     * que a gerou. Sem painel de detalhe no provedor, a resposta traz só a cobrança.
     *
     * @return array<string, mixed>
     */
    public function changeDueDate(string $id, array $input): array
    {
        [$account, $gw] = $this->accounts->credentialed($input['accountId']);
        $p = $this->rules->payment($gw, $id);
        if (! TenantChargeFormat::isEditable($p['status'] ?? null)) {
            throw Errors::conflict('CHARGE_NOT_EDITABLE', 'Somente cobranças aguardando pagamento ou vencidas podem ter o vencimento alterado.');
        }
        if (strcmp($input['dueDate'], TenantChargeFormat::todaySP()) <= 0) {
            throw Errors::field('dueDate', 'O novo vencimento deve ser posterior a hoje.');
        }
        $updated = $gw->updatePayment($id, ['dueDate' => $input['dueDate']]);
        $this->cache->invalidate($account->id);
        $this->audit->log(['action' => 'financial.charge.dueDate', 'entity' => 'Charge', 'entityId' => $id, 'before' => ['dueDate' => $p['dueDate'] ?? null], 'after' => ['dueDate' => $input['dueDate']]]);
        $this->moveOrigin($gw, $id, $p, $updated, $input['dueDate']);
        if (ChargeGatewayUtils::hasDetails($gw)) {
            return $this->detail($id, $input['accountId']);
        }

        return ['provider' => $gw->provider, 'charge' => $this->views->view($updated, $this->data->customers($account, $gw, [$updated['customer'] ?? '']), []), 'customer' => null, 'history' => [], 'items' => [], 'links' => ['view' => $updated['invoiceUrl'] ?? null, 'pdf' => $updated['bankSlipUrl'] ?? null], 'carnet' => null, 'createdAt' => $updated['dateCreated'] ?? null];
    }

    /**
     * O lançamento e a fatura de origem acompanham o vencimento da cobrança em vigor deles, com a linha digitável, o PIX e
     * os links dela. A fatura vencida volta a ficar em aberto: a data nova é sempre posterior a hoje. Na série mensal, a
     * data do lançamento é a âncora dos meses seguintes: fica.
     */
    private function moveOrigin(object $gw, string $id, array $before, array $updated, string $dueDate): void
    {
        $origin = TenantChargeFormat::originOf($before);
        if (! $origin) {
            return;
        }
        $data = ['dueDate' => BillingUtil::dateOf($dueDate)] + TenantAsaasService::slipOf($gw, $id, $updated['billingType'] ?? null)
            + array_filter(['chargeStatus' => $updated['status'] ?? null, 'chargeUrl' => $updated['invoiceUrl'] ?? null, 'boletoUrl' => $updated['bankSlipUrl'] ?? null], Js::truthy(...));
        Db::tx(function () use ($id, $origin, $data, $dueDate) {
            $entry = FinancialEntry::query()->where('chargeExternalId', $id)->where('settled', false)->whereNull('deletedAt')
                ->where(static fn ($q) => $origin['kind'] === 'bill' ? $q->where('billId', $origin['id']) : $q->where('id', $origin['id']))->lockForUpdate()->first();
            $bill = Bill::query()->where('chargeExternalId', $id)->whereIn('status', ['OPEN', 'OVERDUE'])
                ->where('id', $origin['kind'] === 'bill' ? $origin['id'] : $entry?->billId)->lockForUpdate()->first();
            foreach (['FinancialEntry' => $entry, 'Bill' => $bill] as $entity => $row) {
                if (! $row) {
                    continue;
                }
                if ($row instanceof FinancialEntry && $row->recurringMonthly) {
                    $row->update(array_diff_key($data, ['dueDate' => true]));

                    continue;
                }
                $old = ['dueDate' => BillingUtil::isoOf($row->dueDate)];
                $row->update($entity === 'Bill' ? array_diff_key($data, ['pixExpiresAt' => true]) + ['status' => 'OPEN'] : $data);
                $this->audit->log(['action' => $entity === 'Bill' ? 'financial.bill.update' : 'financial.entry.update', 'entity' => $entity, 'entityId' => $row->id, 'before' => $old, 'after' => ['dueDate' => $dueDate]], 'pgsql');
            }
        });
    }

    public function cancelCarnetOf(FinancialAccount $account, object $gw, string $carnetId): void
    {
        $c = $this->rules->withDetails($gw)->carnetDetail($carnetId);
        if (! $c) {
            throw Errors::notFound('Carnê não encontrado no provedor da conta.');
        }
        $hasOpen = false;
        foreach ($c['parcels'] ?? [] as $p) {
            if (! Js::truthy($p['deleted'] ?? null) && TenantChargeFormat::isEditable($p['status'] ?? null)) {
                $hasOpen = true;
                break;
            }
        }
        if (! $hasOpen) {
            throw Errors::conflict('CHARGE_NOT_REMOVABLE', 'O carnê não tem parcelas em aberto para cancelar.');
        }
        $gw->cancelCarnet($carnetId);
        $this->audit->log(['action' => 'financial.charge.carnet.cancel', 'entity' => 'Charge', 'entityId' => "carnet:$carnetId", 'before' => ['accountId' => $account->id, 'value' => $c['value'] ?? null]]);
    }

    /** @return array<string, mixed> */
    public function cancelCarnet(string $carnetId, string $accountId): array
    {
        [$account, $gw] = $this->accounts->credentialed($accountId);
        try {
            $this->cancelCarnetOf($account, $gw, $carnetId);
        } finally {
            $this->cache->invalidate($account->id);
        }

        return $this->carnet($carnetId, $accountId);
    }

    /**
     * Anotação no histórico do provedor (cobrança, parcela ou carnê).
     *
     * @param  array{chargeId?: string, carnetId?: string}  $target
     * @return array<string, mixed>
     */
    public function addNote(array $target, array $input): array
    {
        [$account, $gw] = $this->accounts->credentialed($input['accountId']);
        $this->rules->withDetails($gw)->addNote($target, $input['description']);
        $this->audit->log(['action' => 'financial.charge.note', 'entity' => 'Charge', 'entityId' => isset($target['carnetId']) ? "carnet:{$target['carnetId']}" : $target['chargeId'], 'after' => ['accountId' => $account->id]]);

        return isset($target['carnetId']) ? $this->carnet($target['carnetId'], $input['accountId']) : $this->detail($target['chargeId'], $input['accountId']);
    }

    /**
     * Reenvio por e-mail pelo provedor (carnê inteiro, parcela ou boleto).
     *
     * @param  array{chargeId?: string, carnetId?: string}  $target
     * @return array{sent: true}
     */
    public function resend(array $target, array $input): array
    {
        [, $gw] = $this->accounts->credentialed($input['accountId']);
        $this->rules->withDetails($gw)->resend($target, $input['email']);
        $this->audit->log(['action' => 'financial.charge.resend', 'entity' => 'Charge', 'entityId' => isset($target['carnetId']) ? "carnet:{$target['carnetId']}" : $target['chargeId'], 'after' => ['email' => $input['email']]]);

        return ['sent' => true];
    }
}
