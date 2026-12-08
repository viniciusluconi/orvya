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

    // ------------------------------------------------------------------------------------------------------------
    // E.164. `User.phone` continua com os 11 dígitos sem DDI.

    /**
     * Dígitos com o DDI (E.164 sem o "+"), ou null quando o número não é válido. Sem "+" (ou "00") na frente, o número
     * é brasileiro: DDD + 8 ou 9 dígitos ganham o 55 (o 0 da discagem nacional sai).
     */
    public static function e164(?string $input): ?string
    {
        $raw = trim((string) $input);
        if ($raw === '') {
            return null;
        }
        $international = str_starts_with($raw, '+') || str_starts_with($raw, '00');
        $digits = (string) preg_replace('/\D+/', '', $raw);
        if (str_starts_with($raw, '00')) {
            $digits = substr($digits, 2);
        }
        if (! $international) {
            $digits = ltrim($digits, '0');
            if (strlen($digits) === 10 || strlen($digits) === 11) {
                $digits = '55'.$digits;
            }
        }
        if (str_starts_with($digits, '55') && strlen($digits) >= 12) {
            // DDD de 11 a 99 + 8 dígitos (fixo ou celular antigo) ou 9 dígitos começando com 9 (celular).
            return preg_match('/^[1-9][1-9](\d{8}|9\d{8})$/D', substr($digits, 2)) ? $digits : null;
        }

        // Outro país só com "+" (ou "00") na frente; sem ele, o número tinha de ser brasileiro.
        return $international && preg_match('/^[1-9]\d{7,14}$/D', $digits) ? $digits : null;
    }
}
