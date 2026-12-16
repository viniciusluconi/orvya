<?php

namespace App\Modules\Messages;

/**
 * Descadastro das mensagens do escritório ao cliente. O link do rodapé e o cabeçalho `List-Unsubscribe` levam um token
 * assinado com o id do contato; confirmar grava `Contact.messagesOptOutAt`, e o escritório não envia mais e-mails a ele
 * por aqui. Usa a rota pública dos demais descadastros (`/email/unsubscribe`), com outra assinatura, para um token não
 * valer pelo outro.
 */
final class MessageUnsubscribe
{
    private const PREFIX = 'message|';

    public static function token(string $contactId): string
    {
        $payload = self::b64(self::PREFIX.$contactId);

        return $payload.'.'.self::sign($payload);
    }

    /** Id do contato, ou null para token inválido ou alterado. */
    public static function parse(string $token): ?string
    {
        $parts = explode('.', $token);
        if (count($parts) !== 2 || ! hash_equals(self::sign($parts[0]), $parts[1])) {
            return null;
        }
        $raw = base64_decode(strtr($parts[0], '-_', '+/'), true);
        if (! is_string($raw) || ! str_starts_with($raw, self::PREFIX)) {
            return null;
        }
        $id = substr($raw, strlen(self::PREFIX));

        return preg_match('/^[A-Za-z0-9_-]{8,64}$/', $id) ? $id : null;
    }

    public static function url(string $contactId): string
    {
        return rtrim((string) config('app.url'), '/').'/api/v1/email/unsubscribe?t='.rawurlencode(self::token($contactId));
    }

    private static function sign(string $payload): string
    {
        return self::b64(substr(hash_hmac('sha256', 'unsubscribe-message|'.$payload, self::key(), true), 0, 18));
    }

    private static function key(): string
    {
        $key = (string) config('app.key');

        return str_starts_with($key, 'base64:') ? (string) base64_decode(substr($key, 7)) : $key;
    }

    private static function b64(string $raw): string
    {
        return rtrim(strtr(base64_encode($raw), '+/', '-_'), '=');
    }
}
