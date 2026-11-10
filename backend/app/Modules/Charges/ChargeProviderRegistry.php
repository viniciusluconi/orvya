<?php

namespace App\Modules\Charges;

use App\Core\Errors\AppError;
use App\Modules\Asaas\AsaasService;
use App\Modules\Efi\EfiService;

/**
 * Gateway de cobrança da conta financeira do escritório (A2), conforme o provedor credenciado.
 * Os serviços dos provedores são resolvidos no uso: o registro é dependência de quem só lê o espelho.
 */
class ChargeProviderRegistry
{
    /** Contas credenciadas antes da coluna chargeProvider são do Asaas. Aceita Model, array ou objeto. */
    public static function providerOf(mixed $a): string
    {
        return data_get($a, 'chargeProvider') ?? 'ASAAS';
    }

    /** @return ChargeGateway */
    public function forAccount(mixed $a): object
    {
        $provider = self::providerOf($a);
        if ($provider === 'ASAAS') {
            return app(AsaasService::class)->forAccount($a);
        }
        if ($provider === 'EFI') {
            return app(EfiService::class)->forAccount($a);
        }
        throw new AppError(422, 'CHARGE_PROVIDER_UNSUPPORTED', "Provedor de cobrança não suportado: $provider.");
    }

    /**
     * Gateway simulado do provedor (credenciamento em modo demonstração).
     *
     * @return ChargeGateway
     */
    public function simulatedFor(string $provider, string $accountId): object
    {
        return $provider === 'EFI' ? app(EfiService::class)->simulatedForAccount($accountId) : app(AsaasService::class)->simulatedForAccount($accountId);
    }
}
