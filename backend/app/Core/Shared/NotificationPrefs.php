<?php

namespace App\Core\Shared;

/** Preferências de e-mail (packages/shared/src/notification-prefs.ts). */
final class NotificationPrefs
{
    /** E-mails que só saem com opção explícita do usuário; os demais saem até serem desligados. */
    private const EMAIL_OPT_IN_KEYS = ['movements'];

    /** @param array<string, mixed>|null $email */
    public static function emailPrefEnabled(mixed $email, string $key): bool
    {
        $value = is_array($email) ? ($email[$key] ?? null) : null;

        return in_array($key, self::EMAIL_OPT_IN_KEYS, true) ? $value === true : $value !== false;
    }
}
