<?php

namespace App\Modules\Efi;

use App\Core\Shared\Money;
use App\Core\Support\Js;

/**
 * Situações da API Cobranças da Efí → vocabulário canônico das cobranças do Orvya (o mesmo do Asaas),
 * usado pela aba Cobranças, pela baixa dos lançamentos/faturas e pela conciliação (efi.status.ts).
 */
final class EfiStatus
{
    /** Data de hoje em São Paulo (YYYY-MM-DD). */
    public static function todaySP(): string
    {
        return gmdate('Y-m-d', (int) floor(Js::now() / 1000) - 3 * 3600);
    }

    /**
     * `new`/`waiting`/`link` aguardam pagamento (vencidas após o vencimento); `identified`/`approved` foram
     * identificadas mas ainda não creditadas; `settled` é a baixa manual; `expired` passou do prazo de pagamento
     * (`days_to_write_off`) e não aceita mais pagamento, como uma cobrança cancelada.
     */
    public static function efiStatus(mixed $status, ?string $dueDate, ?string $today = null): string
    {
        $today ??= self::todaySP();

        return match ($status) {
            'paid' => 'RECEIVED',
            'settled' => 'RECEIVED_IN_CASH',
            'identified', 'approved' => 'CONFIRMED',
            'unpaid' => 'OVERDUE',
            'refunded' => 'REFUNDED',
            'contested' => 'CHARGEBACK_REQUESTED',
            'canceled', 'expired' => 'CANCELED',
            default => Js::truthy($dueDate) && strcmp((string) $dueDate, $today) < 0 ? 'OVERDUE' : 'PENDING',
        };
    }

    /** Juros mensais em % → inteiro diário da Efí (33 = 0,033% ao dia ≈ 1% ao mês; máximo 330). */
    public static function efiDailyInterest(int|float $monthlyPct): int
    {
        return (int) min(330, max(0, Money::round(($monthlyPct * 1000) / 30)));
    }

    /** Inteiro diário da Efí → juros mensais em % (duas casas). */
    public static function monthlyFromEfiInterest(int|float $daily): int|float
    {
        return self::num(Money::round((($daily * 30) / 1000) * 100) / 100);
    }

    /** Percentual → inteiro da Efí em centésimos de ponto percentual (200 = 2%). */
    public static function efiPercent(int|float $pct): int
    {
        return (int) Money::round($pct * 100);
    }

    public static function toCents(mixed $v): int
    {
        $n = Js::number($v);

        return is_float($n) && (is_nan($n) || is_infinite($n)) ? 0 : (int) Money::round($n * 100);
    }

    public static function fromCents(mixed $v): int|float
    {
        $n = Js::number($v ?? 0);
        if (is_float($n) && (is_nan($n) || is_infinite($n))) {
            return NAN;
        }

        return self::num(Money::round((float) $n) / 100);
    }

    /** Número como o JSON do original o escreveria: valor inteiro sai sem casa decimal (150, e não 150.0). */
    public static function num(int|float $n): int|float
    {
        return is_float($n) && is_finite($n) && floor($n) === $n && abs($n) <= 9007199254740991 ? (int) $n : $n;
    }
}
