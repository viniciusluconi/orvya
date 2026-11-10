<?php

namespace App\Core\Shared;

use App\Core\Support\Js;

/** Política de senha: mínimo de 6 caracteres, sem exigência de complexidade (packages/shared/src/password.ts). */
final class Password
{
    public const PASSWORD_MIN_LENGTH = 6;

    public const PASSWORD_MIN_MESSAGE = 'A senha deve ter pelo menos 6 caracteres.';

    public static function passwordProblem(?string $password, ?string $email = null): ?string
    {
        if ($password === null || $password === '' || Js::length($password) < self::PASSWORD_MIN_LENGTH) {
            return self::PASSWORD_MIN_MESSAGE;
        }

        return null;
    }
}
