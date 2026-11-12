<?php

namespace App\Core\Support;

/** Celular brasileiro: DDD + nono dígito + oito dígitos, guardado só com os 11 dígitos (sem o DDI). */
final class Phone
{
    /** DDDs em uso no Brasil seguidos do nono dígito (o mesmo padrão de packages/shared/src/schemas/auth.ts). */
    public const MOBILE_PATTERN = '/^(1[1-9]|2[12478]|3[1-578]|4[1-9]|5[1345]|6[1-9]|7[134579]|8[1-9]|9[1-9])9\d{8}$/D';

    /** Dígitos digitados ou colados, sem o DDI +55 nem o zero de operadora (como a máscara `masks.phone`). */
    public static function digits(string $value): string
    {
        $d = ltrim((string) preg_replace('/\D/', '', $value), '0');

        return strlen($d) > 11 && str_starts_with($d, '55') ? substr($d, 2) : $d;
    }

    public static function isMobile(?string $digits): bool
    {
        return is_string($digits) && preg_match(self::MOBILE_PATTERN, $digits) === 1;
    }

    /** "45999991234" → "(45) 99999-1234". */
    public static function format(string $digits): string
    {
        return strlen($digits) === 11 ? sprintf('(%s) %s-%s', substr($digits, 0, 2), substr($digits, 2, 5), substr($digits, 7)) : $digits;
    }

    /** Final do número, para registros e auditoria sem o celular completo. */
    public static function last4(string $digits): string
    {
        return substr($digits, -4);
    }
}
