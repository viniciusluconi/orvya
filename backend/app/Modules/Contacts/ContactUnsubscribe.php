<?php

namespace App\Modules\Contacts;

/**
 * Descadastro dos avisos ao cliente (aba Notificações do contato). O link do rodapé e o cabeçalho `List-Unsubscribe`
 * levam um token assinado com o id do cadastro. Confirmar desliga só aquele aviso (`isActive = false`), e a aba do
 * contato passa a mostrar que o cliente se descadastrou. Usa a mesma rota pública do descadastro dos usuários
 * (`/email/unsubscribe`), com outra assinatura, para um token não valer pelo outro.
 */
final class ContactUnsubscribe
{
    private const PREFIX = 'contact|';

    public static function token(string $notificationId): string
    {
        $payload = self::b64(self::PREFIX.$notificationId);

        return $payload.'.'.self::sign($payload);
    }

    /** Id do cadastro do aviso, ou null para token inválido ou alterado. */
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

    public static function url(string $notificationId): string
    {
        return rtrim((string) config('app.url'), '/').'/api/v1/email/unsubscribe?t='.rawurlencode(self::token($notificationId));
    }

    private static function sign(string $payload): string
    {
        return self::b64(substr(hash_hmac('sha256', 'unsubscribe-contact|'.$payload, self::key(), true), 0, 18));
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
