<?php

namespace App\Modules\Messages;

use App\Models\AuditLog;
use App\Models\Contact;
use App\Models\ContactMessage;

/**
 * Descadastro das mensagens do escritório ao cliente. O link do rodapé e o cabeçalho `List-Unsubscribe` levam um token
 * assinado com o id da mensagem (`ContactMessage`): o descadastro vale para o contato atual dela, que a mescla de
 * contatos move para o contato mantido. Confirmar grava `Contact.messagesOptOutAt`, e o escritório não envia mais
 * e-mails a ele por aqui. Tokens antigos, com o id do contato, seguem a mescla pela auditoria `contact.merge`. Usa a rota pública dos demais descadastros (`/email/unsubscribe`), com outra assinatura, para um token não
 * valer pelo outro.
 */
final class MessageUnsubscribe
{
    /** Token antigo: id do contato. */
    private const PREFIX = 'message|';

    /** Token atual: id da mensagem. */
    private const MESSAGE_PREFIX = 'msg|';

    public static function token(string $messageId): string
    {
        $payload = self::b64(self::MESSAGE_PREFIX.$messageId);

        return $payload.'.'.self::sign($payload);
    }

    /** Id do contato que o descadastro alcança hoje, ou null para token inválido, alterado ou de mensagem que não existe. */
    public static function parse(string $token): ?string
    {
        $parts = explode('.', $token);
        if (count($parts) !== 2 || ! hash_equals(self::sign($parts[0]), $parts[1])) {
            return null;
        }
        $raw = base64_decode(strtr($parts[0], '-_', '+/'), true);
        if (! is_string($raw)) {
            return null;
        }
        foreach ([self::MESSAGE_PREFIX => true, self::PREFIX => false] as $prefix => $isMessage) {
            if (! str_starts_with($raw, $prefix)) {
                continue;
            }
            $id = substr($raw, strlen($prefix));
            if (! preg_match('/^[A-Za-z0-9_-]{8,64}$/', $id)) {
                return null;
            }
            $contactId = $isMessage ? ContactMessage::admin()->where('id', $id)->value('contactId') : $id;

            return is_string($contactId) ? self::current($contactId) : null;
        }

        return null;
    }

    /** Contato mesclado em outro: o descadastro vale para o mantido (cadeia de mesclas, com proteção contra laço). */
    private static function current(string $contactId): string
    {
        for ($i = 0; $i < 5; $i++) {
            $c = Contact::admin()->where('id', $contactId)->first(['id', 'tenantId', 'deletedAt']);
            if (! $c || $c->deletedAt === null) {
                break;
            }
            $keep = AuditLog::admin()->where('tenantId', $c->tenantId)->where('action', 'contact.merge')
                ->whereJsonContains('before->mergeIds', $contactId)->orderByDesc('createdAt')->value('entityId');
            if (! is_string($keep) || $keep === $contactId) {
                break;
            }
            $contactId = $keep;
        }

        return $contactId;
    }

    public static function url(string $messageId): string
    {
        return rtrim((string) config('app.url'), '/').'/api/v1/email/unsubscribe?t='.rawurlencode(self::token($messageId));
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
