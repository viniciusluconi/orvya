<?php

namespace App\Modules\Asaas;

use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Support\Js;
use App\Models\FinancialAccount;
use App\Modules\Charges\ChargeGatewayUtils;
use App\Modules\Charges\ProviderChargeMirrorService;

/**
 * Espelho local das cobranças (provedores com espelho, hoje a Efí): situação da sincronização, sincronização completa
 * sob pedido e adoção de uma cobrança do provedor por um lançamento do Orvya.
 */
class TenantChargeMirrorOps
{
    public function __construct(
        private TenantAsaasService $tenantAsaas,
        private AuditService $audit,
        private ProviderChargeMirrorService $mirror,
        private TenantChargeCache $cache,
        private TenantChargeAccount $accounts,
        private TenantChargeRules $rules,
    ) {}

    /**
     * Situação da sincronização das cobranças da conta (contas sem espelho: `supported: false`).
     *
     * @return array<string, mixed>
     */
    public function syncStatus(string $accountId): array
    {
        [$account, $gw] = $this->accounts->credentialed($accountId);
        if (! $this->mirror->supports($account) || ! ChargeGatewayUtils::hasMirror($gw)) {
            return ['supported' => false, 'syncedAt' => null, 'from' => null, 'external' => 0];
        }

        return array_merge(['supported' => true], $this->mirror->status($account));
    }

    /**
     * "Sincronizar": lista agora no provedor as cobranças dos últimos 500 dias e atualiza o espelho.
     *
     * @return array<string, mixed>
     */
    public function sync(string $accountId): array
    {
        [$account, $gw] = $this->accounts->credentialed($accountId);
        if (! $this->mirror->supports($account) || ! ChargeGatewayUtils::hasMirror($gw)) {
            throw new AppError(422, 'CHARGE_UNSUPPORTED', 'A sincronização não está disponível nas cobranças do '.TenantChargeFormat::label($gw).'.');
        }
        $r = $this->mirror->sync($account, ProviderChargeMirrorService::FULL_SYNC_DAYS);
        $this->audit->log(['action' => 'financial.charge.sync', 'entity' => 'FinancialAccount', 'entityId' => $account->id, 'after' => ['listed' => $r['listed'] ?? null, 'written' => $r['written'] ?? null]]);
        $fresh = FinancialAccount::query()->where('id', $account->id)->first();

        return array_merge(['supported' => true], $r, $this->mirror->status($fresh ?? $account));
    }

    /**
     * Vincula uma cobrança emitida fora do Orvya a um lançamento de entrada da mesma conta.
     *
     * @return array<string, mixed>
     */
    public function linkEntry(string $id, array $input): array
    {
        [$account, $gw] = $this->accounts->credentialed($input['accountId']);
        $p = $this->rules->payment($gw, $id);
        if (Js::truthy($p['externalReference'] ?? null)) {
            throw Errors::conflict('CHARGE_ALREADY_LINKED', 'Esta cobrança já pertence a um registro do Orvya.');
        }
        if (! TenantChargeFormat::isEditable($p['status'] ?? null) && ! TenantChargeFormat::isPaid($p['status'] ?? null)) {
            throw Errors::conflict('CHARGE_NOT_EDITABLE', 'Somente cobranças em aberto, vencidas ou pagas podem ser vinculadas.');
        }
        $charge = $this->tenantAsaas->adoptCharge($input['entryId'], $account, $gw, $p);
        $this->cache->invalidate($account->id);

        return $charge;
    }
}
