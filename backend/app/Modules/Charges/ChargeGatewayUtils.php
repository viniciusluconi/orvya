<?php

namespace App\Modules\Charges;

/**
 * Funções de charge-gateway.ts. Como no original, as capacidades opcionais são reconhecidas pelo método que o gateway
 * oferece, e não por herança.
 */
final class ChargeGatewayUtils
{
    public static function isSimulatable(object $gw): bool
    {
        return ($gw->mode ?? null) === 'SIMULATED' && method_exists($gw, 'simulate');
    }

    public static function hasDetails(object $gw): bool
    {
        return method_exists($gw, 'chargeDetail');
    }

    public static function hasMirror(object $gw): bool
    {
        return method_exists($gw, 'listCreated');
    }

    /**
     * Hosts do provedor: o próprio domínio ou um subdomínio dele, sempre em https.
     *
     * @param  list<string>  $hosts
     */
    public static function isProviderHost(string $url, array $hosts): bool
    {
        $parts = parse_url($url);
        if (! is_array($parts) || strtolower((string) ($parts['scheme'] ?? '')) !== 'https') {
            return false;
        }
        $hostname = strtolower((string) ($parts['host'] ?? ''));
        foreach ($hosts as $h) {
            if ($hostname === $h || str_ends_with($hostname, ".$h")) {
                return true;
            }
        }

        return false;
    }
}
