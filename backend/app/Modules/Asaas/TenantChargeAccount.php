<?php

namespace App\Modules\Asaas;

use App\Core\Errors\Errors;
use App\Models\FinancialAccount;
use App\Modules\Charges\ChargeProviderRegistry;

/**
 * Conta financeira credenciada e o gateway do provedor dela, extraídos de TenantChargesService sem alteração de
 * comportamento: as duas recusas (conta inexistente, conta sem credenciamento) e a resolução do provedor pelo
 * registro por conta ficam como estavam.
 */
class TenantChargeAccount
{
    public function __construct(private ChargeProviderRegistry $charges) {}

    /** @return array{0: FinancialAccount, 1: object} */
    public function credentialed(string $accountId): array
    {
        $account = FinancialAccount::query()->where('id', $accountId)->first();
        if (! $account) {
            throw Errors::notFound('Conta não encontrada.');
        }
        if (! $account->chargeEnabled) {
            throw Errors::rule('ACCOUNT_NOT_CREDENTIALED', 'Credencie esta conta para emitir cobranças em Financeiro › Configurações › Contas.');
        }

        return [$account, $this->charges->forAccount($account)];
    }
}
