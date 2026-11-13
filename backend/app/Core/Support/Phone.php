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
    // E.164 e WhatsApp (Cloud API da Meta). `User.phone` continua com os 11 dígitos sem DDI; número de outro país só
    // existe no atendimento (contato e conversa).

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

    /**
     * Número como vai para a Cloud API: celular brasileiro sem o 9 inicial (55 11 99234-5678 → 55 11 9234-5678), o
     * formato que o WhatsApp usa para contas brasileiras. Os demais seguem como estão.
     */
    public static function whatsapp(?string $digits): string
    {
        $d = (string) preg_replace('/\D+/', '', (string) $digits);

        return preg_match('/^55([1-9][1-9])9(\d{8})$/D', $d, $m) ? '55'.$m[1].$m[2] : $d;
    }

    /**
     * E.164 a partir do wa_id recebido da Meta: celular brasileiro antigo, que a Meta devolve sem o 9
     * (55 11 8765-4321), ganha o 9; fixo (começa com 2 a 5) e outros países ficam como vieram.
     */
    public static function fromWaId(?string $waId): string
    {
        $d = (string) preg_replace('/\D+/', '', (string) $waId);

        return preg_match('/^55([1-9][1-9])([6-9]\d{7})$/D', $d, $m) ? '55'.$m[1].'9'.$m[2] : $d;
    }

    /**
     * Formas de um celular brasileiro para casar com o cadastro (`User.phone`): os 11 dígitos com o 9 e os 10 sem ele.
     * Aceita E.164, o wa_id da Meta ou os dígitos nacionais. Número de outro país não tem cadastro: lista vazia.
     *
     * @return list<string>
     */
    public static function variants(?string $number): array
    {
        $d = self::fromWaId(self::e164($number) ?? '');
        if (! preg_match('/^55([1-9][1-9])9(\d{8})$/D', $d, $m)) {
            return [];
        }

        return [$m[1].'9'.$m[2], $m[1].$m[2]];
    }

    /** "5545999991234" → "+55 45 99999-1234"; outros países: "+" e os dígitos. */
    public static function formatE164(?string $digits): string
    {
        $d = (string) preg_replace('/\D+/', '', (string) $digits);
        if ($d === '') {
            return '';
        }
        if (str_starts_with($d, '55') && in_array(strlen($d), [12, 13], true)) {
            $local = substr($d, 4);

            return '+55 '.substr($d, 2, 2).' '.substr($local, 0, -4).'-'.substr($local, -4);
        }

        return '+'.$d;
    }

    /** Número parcialmente oculto, para e-mails e registros: "+55 45 •••••-1234". */
    public static function maskE164(?string $digits): string
    {
        $d = (string) preg_replace('/\D+/', '', (string) $digits);
        if (strlen($d) < 8) {
            return '';
        }
        if (str_starts_with($d, '55') && in_array(strlen($d), [12, 13], true)) {
            return '+55 '.substr($d, 2, 2).' '.str_repeat('•', strlen($d) - 8).'-'.substr($d, -4);
        }

        return '+'.substr($d, 0, 2).' '.str_repeat('•', strlen($d) - 6).substr($d, -4);
    }
}
