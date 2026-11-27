<?php

namespace App\Modules\Alerts;

use OpenSSLAsymmetricKey;
use RuntimeException;

/**
 * Cliente do APNs (notificações push da Apple) com autenticação por token: JWT ES256 assinado com a chave .p8 da conta.
 * Fica como singleton (AlertsModule): no worker, o handle do curl mantém a conexão HTTP/2 aberta entre os jobs e o JWT
 * vale por {@see self::JWT_TTL} segundos (a Apple recusa tokens com mais de 1 hora e limita a troca a uma a cada 20 min).
 */
class ApnsClient
{
    public const HOSTS = ['production' => 'https://api.push.apple.com', 'sandbox' => 'https://api.sandbox.push.apple.com'];

    private const JWT_TTL = 40 * 60;

    private ?\CurlHandle $curl = null;

    /** @var array{token: string, at: int}|null */
    private ?array $jwt = null;

    private OpenSSLAsymmetricKey|false|null $key = null;

    /** Chave, equipe e tópico definidos (config/orvya.php › apns). Sem eles, o push fica desligado sem erro. */
    public function configured(): bool
    {
        $c = (array) config('orvya.apns');

        return ! empty($c['key_id']) && ! empty($c['team_id']) && ! empty($c['topic']) && $this->privateKey() !== false;
    }

    /**
     * Envia uma notificação a um aparelho. Não lança erro por resposta do APNs: quem chama decide (token inválido sai,
     * 429 e 5xx voltam à fila).
     *
     * @param  array<string, mixed>  $payload
     * @return array{status: int, reason: ?string}
     */
    public function send(string $environment, string $token, array $payload, ?string $collapseId = null): array
    {
        $host = self::HOSTS[$environment] ?? throw new RuntimeException("Ambiente do APNs desconhecido: $environment");
        $headers = [
            'authorization: bearer '.$this->jwt(),
            'apns-topic: '.config('orvya.apns.topic'),
            'apns-push-type: alert',
            'apns-priority: 10',
        ];
        if ($collapseId !== null && $collapseId !== '') {
            // Até 64 bytes; o id do aviso (cuid) cabe com folga.
            $headers[] = 'apns-collapse-id: '.substr($collapseId, 0, 64);
        }
        $body = json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
        $response = $this->request("$host/3/device/$token", $headers, $body);
        $reason = null;
        if ($response['status'] !== 200 && $response['body'] !== '') {
            $decoded = json_decode($response['body'], true);
            $reason = is_array($decoded) && is_string($decoded['reason'] ?? null) ? $decoded['reason'] : null;
        }
        if ($reason === 'ExpiredProviderToken' || $reason === 'InvalidProviderToken') {
            $this->jwt = null; // a próxima tentativa assina outro
        }

        return ['status' => $response['status'], 'reason' => $reason];
    }

    /**
     * POST HTTP/2. Sobrescrito nos testes (cliente HTTP falso).
     *
     * @param  list<string>  $headers
     * @return array{status: int, body: string}
     */
    protected function request(string $url, array $headers, string $body): array
    {
        if ($this->curl === null) {
            $this->curl = curl_init() ?: throw new RuntimeException('curl indisponível');
        } else {
            curl_reset($this->curl); // mantém a conexão do handle
        }
        curl_setopt_array($this->curl, [
            CURLOPT_URL => $url,
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => $body,
            CURLOPT_HTTPHEADER => [...$headers, 'content-type: application/json'],
            CURLOPT_HTTP_VERSION => CURL_HTTP_VERSION_2TLS,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_CONNECTTIMEOUT => 5,
            CURLOPT_TIMEOUT => 15,
        ]);
        $out = curl_exec($this->curl);
        if ($out === false) {
            $error = curl_error($this->curl);
            curl_close($this->curl);
            $this->curl = null;
            throw new RuntimeException("APNs indisponível: $error");
        }

        return ['status' => (int) curl_getinfo($this->curl, CURLINFO_RESPONSE_CODE), 'body' => (string) $out];
    }

    private function jwt(): string
    {
        $now = time();
        if ($this->jwt !== null && $now - $this->jwt['at'] < self::JWT_TTL) {
            return $this->jwt['token'];
        }
        $key = $this->privateKey();
        if ($key === false) {
            throw new RuntimeException('Chave do APNs ausente ou inválida (APNS_KEY_P8).');
        }
        $input = self::b64(json_encode(['alg' => 'ES256', 'kid' => (string) config('orvya.apns.key_id')], JSON_THROW_ON_ERROR))
            .'.'.self::b64(json_encode(['iss' => (string) config('orvya.apns.team_id'), 'iat' => $now], JSON_THROW_ON_ERROR));
        if (! openssl_sign($input, $der, $key, OPENSSL_ALGO_SHA256)) {
            throw new RuntimeException('Falha ao assinar o token do APNs.');
        }
        $token = $input.'.'.self::b64(self::derToRaw($der));
        $this->jwt = ['token' => $token, 'at' => $now];

        return $token;
    }

    private function privateKey(): OpenSSLAsymmetricKey|false
    {
        if ($this->key !== null) {
            return $this->key;
        }
        $raw = trim((string) config('orvya.apns.key_p8'));
        if ($raw === '') {
            return false; // sem cache: a configuração pode chegar depois (testes)
        }
        if (! str_contains($raw, '-----BEGIN')) {
            $raw = (string) base64_decode($raw, true);
        }
        // Variáveis de ambiente de uma linha só costumam trazer as quebras como "\n" literal.
        $pem = str_replace('\n', "\n", $raw);

        return $this->key = openssl_pkey_get_private($pem);
    }

    /**
     * Assinatura ECDSA do OpenSSL (DER: SEQUENCE { INTEGER r, INTEGER s }) no formato do JWS: r‖s, cada um com `$size`
     * bytes (32 no P-256), sem o zero de sinal e completados à esquerda.
     */
    public static function derToRaw(string $der, int $size = 32): string
    {
        $pos = 0;
        $byte = static function () use ($der, &$pos): int {
            if ($pos >= strlen($der)) {
                throw new RuntimeException('Assinatura DER truncada.');
            }

            return ord($der[$pos++]);
        };
        if ($byte() !== 0x30) {
            throw new RuntimeException('Assinatura DER inválida.');
        }
        $length = $byte();
        if ($length & 0x80) {
            $pos += $length & 0x7F;
        }
        $out = '';
        for ($i = 0; $i < 2; $i++) {
            if ($byte() !== 0x02) {
                throw new RuntimeException('Assinatura DER inválida.');
            }
            $length = $byte();
            $int = ltrim(substr($der, $pos, $length), "\x00");
            $pos += $length;
            if (strlen($int) > $size) {
                throw new RuntimeException('Assinatura DER maior que a curva.');
            }
            $out .= str_pad($int, $size, "\x00", STR_PAD_LEFT);
        }

        return $out;
    }

    private static function b64(string $data): string
    {
        return rtrim(strtr(base64_encode($data), '+/', '-_'), '=');
    }
}
