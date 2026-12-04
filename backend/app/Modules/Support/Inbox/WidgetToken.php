<?php

namespace App\Modules\Support\Inbox;

/**
 * Token do visitante do widget (como o `cw_conversation` do Chatwoot): o id do visitante na caixa
 * (SupportContactInbox) assinado com a chave do app. O SDK guarda no cookie do site e o widget manda em
 * `X-Widget-Token`; não vence (o `reset()` do SDK começa outro visitante).
 */
final class WidgetToken
{
    public const HEADER = 'X-Widget-Token';

    public const PATTERN = '/^v1\.[A-Za-z0-9_-]{8,40}\.[A-Za-z0-9_-]{43}$/D';

    public static function issue(string $contactInboxId): string
    {
        return 'v1.'.$contactInboxId.'.'.self::signature($contactInboxId);
    }

    /** O id do visitante, ou null quando o token não confere. */
    public static function parse(?string $token): ?string
    {
        if (! is_string($token) || ! preg_match(self::PATTERN, $token)) {
            return null;
        }
        [, $id, $signature] = explode('.', $token, 3);

        return hash_equals(self::signature($id), $signature) ? $id : null;
    }

    private static function signature(string $id): string
    {
        $key = (string) config('app.key');

        return rtrim(strtr(base64_encode(hash_hmac('sha256', 'support-widget|'.$id, $key, true)), '+/', '-_'), '=');
    }
}
