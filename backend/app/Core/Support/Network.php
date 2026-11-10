<?php

namespace App\Core\Support;

/** Regras de IP: listas de acesso e bloqueio de destinos internos. */
final class Network
{
    private const INTERNAL_V4 = [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]];

    private const INTERNAL_V6 = [['::', 128], ['::1', 128], ['64:ff9b::', 96], ['100::', 64], ['2001:db8::', 32], ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]];

    /** Forma binária do IP; endereço IPv4 mapeado em IPv6 vira IPv4. */
    private static function packed(string $ip): ?string
    {
        if (! filter_var($ip, FILTER_VALIDATE_IP)) {
            return null;
        }
        $bin = (string) inet_pton($ip);
        if (strlen($bin) === 16 && substr($bin, 0, 12) === "\0\0\0\0\0\0\0\0\0\0\xff\xff") {
            return substr($bin, 12);
        }

        return $bin;
    }

    private static function matches(string $ip, string $network, int $bits): bool
    {
        if (strlen($ip) !== strlen($network) || $bits > strlen($ip) * 8) {
            return false;
        }
        $bytes = intdiv($bits, 8);
        if (substr($ip, 0, $bytes) !== substr($network, 0, $bytes)) {
            return false;
        }
        $rest = $bits % 8;
        if ($rest === 0) {
            return true;
        }
        $mask = 0xFF << (8 - $rest) & 0xFF;

        return (ord($ip[$bytes]) & $mask) === (ord($network[$bytes]) & $mask);
    }

    /** IPv4, IPv6 e IPv4 mapeado em IPv6. Regra malformada nunca casa: numa lista preenchida, isso nega. */
    public static function ipInCidr(string $ip, string $cidr): bool
    {
        $parts = explode('/', $cidr);
        if (count($parts) > 2 || (isset($parts[1]) && ! ctype_digit($parts[1]))) {
            return false;
        }
        $address = self::packedRaw($parts[0]);
        $target = self::packed($ip);
        if ($address === null || $target === null) {
            return false;
        }
        $bits = isset($parts[1]) ? (int) $parts[1] : strlen($address) * 8;
        if (strlen($address) === 16 && strlen($target) === 4) {
            return false;
        }

        return self::matches($target, $address, $bits);
    }

    private static function packedRaw(string $ip): ?string
    {
        return filter_var($ip, FILTER_VALIDATE_IP) ? (string) inet_pton($ip) : null;
    }

    /** Lista vazia não restringe. Preenchida, exige um IP conhecido dentro de alguma faixa. */
    public static function ipAllowed(?string $ip, mixed $list): bool
    {
        if (! is_array($list) || $list === []) {
            return true;
        }
        if (! $ip) {
            return false;
        }
        foreach ($list as $cidr) {
            if (is_string($cidr) && self::ipInCidr($ip, $cidr)) {
                return true;
            }
        }

        return false;
    }

    /** Endereços que não são internet pública. Valor que não seja IP conta como interno. */
    public static function isInternalAddress(string $address): bool
    {
        $bin = self::packed($address);
        if ($bin === null) {
            return true;
        }
        foreach (strlen($bin) === 4 ? self::INTERNAL_V4 : self::INTERNAL_V6 as [$network, $bits]) {
            if (self::matches($bin, (string) inet_pton($network), $bits)) {
                return true;
            }
        }

        return false;
    }
}
