<?php

namespace App\Modules\Auth;

/** Chat do suporte (Chatwoot) dentro do app dos escritórios e do Super Admin: o `supportChat` do /auth/me. */
final class SupportChat
{
    /**
     * A caixa do Chatwoot (SUPPORT_CHATWOOT_*) e o HMAC do id do usuário, o `identifier_hash` de lá. Sem os três valores,
     * null: o app não carrega o chat.
     *
     * @return array{baseUrl: string, websiteToken: string, identifier: string, identifierHash: string}|null
     */
    public static function for(string $userId): ?array
    {
        $chatwoot = config('orvya.support_chatwoot');
        if (! $chatwoot['url'] || ! $chatwoot['website_token'] || ! $chatwoot['hmac_token']) {
            return null;
        }

        return [
            'baseUrl' => $chatwoot['url'],
            'websiteToken' => $chatwoot['website_token'],
            'identifier' => $userId,
            'identifierHash' => hash_hmac('sha256', $userId, $chatwoot['hmac_token']),
        ];
    }
}
