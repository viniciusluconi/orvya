<?php

namespace App\Modules\DocEditor;

/** JWT HS256 trocado com o ONLYOFFICE (configuração do editor, download, callback e Command Service). */
final class DocEditorJwt
{
    public static function encode(array $payload, string $secret): string
    {
        $head = self::b64(json_encode(['alg' => 'HS256', 'typ' => 'JWT'], JSON_THROW_ON_ERROR));
        $body = self::b64(json_encode($payload, JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE));

        return "$head.$body.".self::b64(hash_hmac('sha256', "$head.$body", $secret, true));
    }

    /** Conteúdo do token, ou null se a assinatura, o algoritmo ou a validade (`exp`) não conferem. */
    public static function decode(string $jwt, string $secret): ?array
    {
        $parts = explode('.', trim($jwt));
        if (count($parts) !== 3 || $secret === '') {
            return null;
        }
        [$head, $body, $signature] = $parts;
        $header = json_decode((string) self::unb64($head), true);
        if (! is_array($header) || ($header['alg'] ?? null) !== 'HS256') {
            return null;
        }
        if (! hash_equals(self::b64(hash_hmac('sha256', "$head.$body", $secret, true)), $signature)) {
            return null;
        }
        $payload = json_decode((string) self::unb64($body), true);
        if (! is_array($payload) || (isset($payload['exp']) && (int) $payload['exp'] < time())) {
            return null;
        }

        return $payload;
    }

    public static function b64(string $raw): string
    {
        return rtrim(strtr(base64_encode($raw), '+/', '-_'), '=');
    }

    public static function unb64(string $value): string|false
    {
        return base64_decode(strtr($value, '-_', '+/'), true);
    }
}
