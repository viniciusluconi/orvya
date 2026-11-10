<?php

namespace App\Modules\Ops;

/** Acesso de baixo nível à rede das checagens HTTP: DNS e leitura do certificado TLS. Separado para os testes nunca usarem rede real. */
class OpsNetProbe
{
    /** Endereços IPv4 e IPv6 do host (inclusive /etc/hosts). Vazio quando o nome não resolve. @return list<string> */
    public function resolve(string $host): array
    {
        $found = @gethostbynamel($host) ?: [];
        $records = @dns_get_record($host, DNS_AAAA) ?: [];
        foreach ($records as $r) {
            if (isset($r['ipv6'])) {
                $found[] = $r['ipv6'];
            }
        }

        return array_values(array_unique($found));
    }

    /** Dias até a expiração do certificado; `$ip` fixa o endereço já conferido. */
    public function tlsDaysLeft(string $host, int $port, int $timeoutMs = 5000, ?string $ip = null): ?int
    {
        $address = $ip ?? $host;
        $target = filter_var($address, FILTER_VALIDATE_IP, FILTER_FLAG_IPV6) ? "[$address]" : $address;
        $ctx = stream_context_create(['ssl' => ['capture_peer_cert' => true, 'verify_peer' => false, 'verify_peer_name' => false, 'allow_self_signed' => true, 'peer_name' => $host, 'SNI_enabled' => ! filter_var($host, FILTER_VALIDATE_IP)]]);
        $socket = @stream_socket_client("ssl://$target:$port", $code, $message, $timeoutMs / 1000, STREAM_CLIENT_CONNECT, $ctx);
        if (! $socket) {
            return null;
        }
        $params = stream_context_get_params($socket);
        fclose($socket);
        $cert = $params['options']['ssl']['peer_certificate'] ?? null;
        $info = $cert ? openssl_x509_parse($cert) : false;
        if (! $info || ! isset($info['validTo_time_t'])) {
            return null;
        }

        return (int) floor(($info['validTo_time_t'] - time()) / 86400);
    }
}
