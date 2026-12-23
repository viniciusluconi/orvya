<?php

namespace App\Modules\Email;

use App\Models\User;
use App\Models\UserPreference;
use App\Modules\Auth\AuthService;

/**
 * Descadastro em um clique dos avisos por e-mail: o link do rodapé (e o cabeçalho `List-Unsubscribe` no envio por SMTP)
 * leva um token assinado com o usuário e a chave da preferência. Confirmar desliga só aquele aviso por e-mail
 * (`notificationPrefs.email.<chave> = false`), sem mexer na área de notificações nem no celular.
 */
final class Unsubscribe
{
    /** Marcador do link no rodapé dos modelos com preferências (MailTemplates), trocado no envio (MailService). */
    public const PLACEHOLDER = '%%ORVYA_UNSUBSCRIBE_URL%%';

    /** Na tela, os três avisos da agenda são uma opção só, e o descadastro de um desliga os três. */
    private const AGENDA = 'Eventos da agenda (eventos, audiências e prazos)';

    /** Nome de cada aviso, como na tela Meu perfil › Notificações. */
    public const LABELS = [
        'movements' => 'Andamentos', 'events' => self::AGENDA, 'hearings' => self::AGENDA, 'deadlines' => self::AGENDA,
        'publications' => 'Publicações', 'financial' => 'Financeiro', 'billPaid' => 'Pagamentos de boletos',
        'odsign' => 'Assinatura digital (ODSign)', 'overdueTasks' => 'Tarefas atrasadas', 'tasks' => 'Tarefas delegadas',
        'clientViewed' => 'Cliente visualizou', 'consultationWaiting' => 'Atendimento aguardando o cliente',
        'comments' => 'Comentários e menções',
    ];

    /** Avisos que o rodapé desliga juntos, como na tela (Eventos da agenda reúne eventos, audiências e prazos). */
    private const GROUPS = ['events' => ['events', 'hearings', 'deadlines'], 'hearings' => ['events', 'hearings', 'deadlines'], 'deadlines' => ['events', 'hearings', 'deadlines']];

    public static function token(string $userId, string $prefKey): string
    {
        $payload = self::b64($userId.'|'.$prefKey);

        return $payload.'.'.self::b64(substr(hash_hmac('sha256', 'unsubscribe|'.$payload, self::key(), true), 0, 18));
    }

    /** @return array{userId: string, prefKey: string}|null */
    public static function parse(string $token): ?array
    {
        $parts = explode('.', $token);
        if (count($parts) !== 2) {
            return null;
        }
        $expected = self::b64(substr(hash_hmac('sha256', 'unsubscribe|'.$parts[0], self::key(), true), 0, 18));
        if (! hash_equals($expected, $parts[1])) {
            return null;
        }
        $raw = base64_decode(strtr($parts[0], '-_', '+/'), true);
        if (! is_string($raw) || ! str_contains($raw, '|')) {
            return null;
        }
        [$userId, $prefKey] = explode('|', $raw, 2);

        return $userId !== '' && preg_match('/^[A-Za-z]{2,40}$/', $prefKey) ? ['userId' => $userId, 'prefKey' => $prefKey] : null;
    }

    public static function url(string $userId, string $prefKey): string
    {
        return rtrim((string) config('app.url'), '/').'/api/v1/email/unsubscribe?t='.rawurlencode(self::token($userId, $prefKey));
    }

    public static function preferencesUrl(): string
    {
        return rtrim((string) config('app.url'), '/').'/app/profile/notifications';
    }

    public static function label(string $prefKey): string
    {
        return self::LABELS[$prefKey] ?? 'este tipo de aviso';
    }

    /** Desliga o aviso por e-mail. Devolve o usuário (null: token de usuário que não existe mais). */
    public static function apply(string $userId, string $prefKey): ?User
    {
        $user = User::admin()->where('id', $userId)->first(['id', 'email', 'name']);
        if (! $user) {
            return null;
        }
        $pref = UserPreference::admin()->where('userId', $userId)->first()
            ?? UserPreference::upsertOne(['userId' => $userId], AuthService::defaultPreferences($userId), ['userId' => $userId], 'admin');
        $prefs = is_array($pref->notificationPrefs) ? $pref->notificationPrefs : [];
        $email = is_array($prefs['email'] ?? null) ? $prefs['email'] : [];
        foreach (self::GROUPS[$prefKey] ?? [$prefKey] as $key) {
            $email[$key] = false;
        }
        $prefs['email'] = $email;
        $pref->update(['notificationPrefs' => $prefs]);

        return $user;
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
