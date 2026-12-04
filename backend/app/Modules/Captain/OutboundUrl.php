<?php

namespace App\Modules\Captain;

use App\Core\Errors\Errors;
use Illuminate\Http\Client\PendingRequest;
use Illuminate\Support\Facades\Http;

/**
 * Chamadas do servidor para endereços cadastrados no Captain (documentos por URL e ferramentas HTTP): só https, sem
 * usuário e senha na URL, e o nome tem de resolver para IPs públicos. A conexão fica presa ao IP conferido
 * (CURLOPT_RESOLVE), sem redirecionamento: um DNS que muda entre a conferência e a conexão não leva à rede interna.
 */
final class OutboundUrl
{
    public const MAX_BYTES = 2_000_000;

    /** @return array{host: string, port: int, ip: string} */
    public static function check(string $url): array
    {
        $p = parse_url($url);
        if (! is_array($p) || ($p['scheme'] ?? '') !== 'https' || empty($p['host']) || isset($p['user']) || isset($p['pass'])) {
            throw Errors::field('url', 'Use um endereço https válido.');
        }
        $host = strtolower(trim($p['host'], '[]'));
        $port = (int) ($p['port'] ?? 443);
        $ips = filter_var($host, FILTER_VALIDATE_IP) ? [$host] : self::resolve($host);
        if ($ips === []) {
            throw Errors::field('url', 'O endereço não foi encontrado.');
        }
        foreach ($ips as $ip) {
            if (! filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE)) {
                throw Errors::field('url', 'Endereços internos não são aceitos.');
            }
        }

        return ['host' => $host, 'port' => $port, 'ip' => $ips[0]];
    }

    /** @return list<string> */
    private static function resolve(string $host): array
    {
        $out = [];
        foreach ([DNS_A, DNS_AAAA] as $type) {
            foreach (@dns_get_record($host, $type) ?: [] as $r) {
                $ip = $r['ip'] ?? $r['ipv6'] ?? null;
                if (is_string($ip)) {
                    $out[] = $ip;
                }
            }
        }

        return array_values(array_unique($out));
    }

    /** Cliente HTTP preso ao IP conferido, sem redirecionamento, com prazo curto. */
    public static function client(string $url, int $timeout = 15): PendingRequest
    {
        $t = self::check($url);
        $ip = str_contains($t['ip'], ':') ? '['.$t['ip'].']' : $t['ip'];

        return Http::timeout($timeout)->connectTimeout(5)->withoutRedirecting()
            ->withHeaders(['User-Agent' => 'OrvyaCaptain/1.0'])
            ->withOptions(['curl' => [CURLOPT_RESOLVE => ["{$t['host']}:{$t['port']}:{$ip}"]]]);
    }
}
