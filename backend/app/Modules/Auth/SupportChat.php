<?php

namespace App\Modules\Auth;

use App\Models\User;
use App\Modules\SupportMcp\AtendeIdentity;

/**
 * Chat do suporte (Libredesk, atende.orvya.net) dentro do app dos escritórios e do Super Admin: o `supportChat` do
 * /auth/me. Até 10/12/2026 era o Chatwoot, com o HMAC do usuário.
 */
final class SupportChat
{
    /** Validade do JWT do usuário: o /auth/me renova a cada carregamento do app. */
    private const JWT_TTL = 86400;

    /**
     * O endereço (LIBREDESK_URL) e a caixa (SUPPORT_LIBREDESK_INBOX_ID) do Libredesk. Com o segredo da caixa (Libredesk › Caixas de entrada ›
     * Segurança), vai junto o JWT do usuário (HS256), que o Libredesk confere para abrir a conversa já identificada; sem
     * ele, o chat abre como visitante. Sem o endereço ou a caixa, null: o app não carrega o chat.
     *
     * @return array{baseUrl: string, inboxId: string, userJwt: string|null}|null
     */
    public static function for(User $user): ?array
    {
        $libredesk = config('orvya.support_libredesk');
        if (! $libredesk['url'] || ! $libredesk['inbox_id']) {
            return null;
        }

        return [
            'baseUrl' => $libredesk['url'],
            'inboxId' => $libredesk['inbox_id'],
            'userJwt' => $libredesk['secret'] ? self::jwt($user, $libredesk['secret']) : null,
        ];
    }

    /**
     * Os campos que o Libredesk lê do token (cmd/chat.go, `Claims`): id externo, e-mail e nome. O id vai assinado: é por ele
     * que as ferramentas do atendimento reconhecem quem está logado.
     */
    private static function jwt(User $user, string $secret): string
    {
        $name = trim((string) $user->name);
        [$first, $last] = array_pad(preg_split('/\s+/', $name, 2) ?: [], 2, '');
        $now = time();
        $claims = array_filter([
            'external_user_id' => AtendeIdentity::externalIdFor($user->id),
            'email' => $user->email,
            'first_name' => $first,
            'last_name' => $last,
            'iat' => $now,
            'exp' => $now + self::JWT_TTL,
        ], static fn ($value) => $value !== '' && $value !== null);

        $encode = static fn (string $data): string => rtrim(strtr(base64_encode($data), '+/', '-_'), '=');
        $unsigned = $encode(json_encode(['alg' => 'HS256', 'typ' => 'JWT'], JSON_THROW_ON_ERROR)).'.'
            .$encode(json_encode($claims, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));

        return $unsigned.'.'.$encode(hash_hmac('sha256', $unsigned, $secret, true));
    }
}
