<?php

namespace App\Core\Support;

use RuntimeException;

/**
 * AES-256-GCM para segredos em repouso, no formato do Orvya original (v1:<iv>:<tag>:<cifra> em base64):
 * valores cifrados pela aplicação anterior continuam legíveis com a mesma ENCRYPTION_KEY.
 */
final class Crypto
{
    private static function key(string $raw): string
    {
        return hash('sha256', (string) base64_decode(strtr($raw, '-_', '+/')), true);
    }

    public static function encrypt(string $plain): string
    {
        $iv = random_bytes(12);
        $tag = '';
        $cipher = openssl_encrypt($plain, 'aes-256-gcm', self::key((string) config('orvya.encryption_key')), OPENSSL_RAW_DATA, $iv, $tag, '', 16);

        return implode(':', ['v1', base64_encode($iv), base64_encode($tag), base64_encode((string) $cipher)]);
    }

    public static function decrypt(string $payload): string
    {
        $keys = array_filter([config('orvya.encryption_key'), config('orvya.encryption_key_previous')]);
        $parts = explode(':', $payload);
        if (count($parts) >= 4) {
            [, $iv, $tag, $data] = $parts;
            foreach ($keys as $key) {
                $plain = openssl_decrypt((string) base64_decode($data), 'aes-256-gcm', self::key((string) $key), OPENSSL_RAW_DATA, (string) base64_decode($iv), (string) base64_decode($tag));
                if ($plain !== false) {
                    return $plain;
                }
            }
        }
        throw new RuntimeException('Falha ao decifrar segredo');
    }

    public static function encryptBuffer(string $buffer): string
    {
        $iv = random_bytes(12);
        $tag = '';
        $cipher = openssl_encrypt($buffer, 'aes-256-gcm', self::key((string) config('orvya.encryption_key')), OPENSSL_RAW_DATA, $iv, $tag, '', 16);

        return $iv.$tag.$cipher;
    }

    /** Conteúdo cifrado por `encryptBuffer` (iv de 12 bytes, tag de 16 e a cifra); tenta também a chave anterior. */
    public static function decryptBuffer(string $payload): string
    {
        if (strlen($payload) < 28) {
            throw new RuntimeException('Falha ao decifrar arquivo');
        }
        $iv = substr($payload, 0, 12);
        $tag = substr($payload, 12, 16);
        $cipher = substr($payload, 28);
        foreach (array_filter([config('orvya.encryption_key'), config('orvya.encryption_key_previous')]) as $key) {
            $plain = openssl_decrypt($cipher, 'aes-256-gcm', self::key((string) $key), OPENSSL_RAW_DATA, $iv, $tag);
            if ($plain !== false) {
                return $plain;
            }
        }
        throw new RuntimeException('Falha ao decifrar arquivo');
    }

    public static function sha256(string $value): string
    {
        return hash('sha256', $value);
    }

    /** Token aleatório em base64url, sem preenchimento. */
    public static function token(int $bytes = 32): string
    {
        return rtrim(strtr(base64_encode(random_bytes($bytes)), '+/', '-_'), '=');
    }

    public static function hmac(string $secret, string $value): string
    {
        return hash_hmac('sha256', $value, $secret);
    }

    public static function safeEqual(string $a, string $b): bool
    {
        return hash_equals($a, $b);
    }

    /** Máscara de segredo para exibição: ••••ab12 */
    public static function mask(?string $value): ?string
    {
        return $value ? '••••'.mb_substr($value, -4) : null;
    }
}
