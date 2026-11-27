<?php

namespace App\Core\Shared;

/** Preferências de notificação por canal: área de notificações, e-mail e celular (packages/shared/src/notification-prefs.ts). */
final class NotificationPrefs
{
    /**
     * E-mails que só saem com opção explícita do usuário; os demais saem até serem desligados. O resumo de tarefas
     * atrasadas é diário: por e-mail só para quem escolhe.
     */
    private const EMAIL_OPT_IN_KEYS = ['movements', 'overdueTasks'];

    /** Notificação na área de notificações: vale até ser desligada (`inApp.<chave> === false`). */
    public static function inAppEnabled(mixed $prefs, string $key): bool
    {
        $inApp = is_array($prefs) ? ($prefs['inApp'] ?? null) : null;

        return ! is_array($inApp) || ($inApp[$key] ?? null) !== false;
    }

    /**
     * Push no celular (app do iPhone): vale até ser desligado (`push.<chave> === false`). Só sai o push do aviso gravado,
     * então também depende de {@see self::inAppEnabled}.
     */
    public static function pushEnabled(mixed $prefs, string $key): bool
    {
        $push = is_array($prefs) ? ($prefs['push'] ?? null) : null;

        return ! is_array($push) || ($push[$key] ?? null) !== false;
    }

    /** @param array<string, mixed>|null $email */
    public static function emailPrefEnabled(mixed $email, string $key): bool
    {
        $value = is_array($email) ? ($email[$key] ?? null) : null;

        return in_array($key, self::EMAIL_OPT_IN_KEYS, true) ? $value === true : $value !== false;
    }
}
