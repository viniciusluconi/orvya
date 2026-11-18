<?php

namespace App\Core\Shared\Calc\Presentation;

use App\Core\Shared\Calc\Engine\LocalDate;

/** Gerador de datas das parcelas (porte de presentation/date-generator.ts, que saiu do frontend por falta de uso). */
final class DateGenerator
{
    public const PERIODICITIES = ['MONTHLY', 'WEEKLY', 'DAILY', 'YEARLY'];

    /** Datas das parcelas 1..count, sempre calculadas a partir da data inicial (conferência GEN-01 a GEN-03). @return list<string> */
    public static function generateDates(string $start, int $count, string $periodicity): array
    {
        $out = [];
        for ($i = 0; $i < $count; $i++) {
            $out[] = match ($periodicity) {
                'MONTHLY' => LocalDate::plusMonthsClamped($start, $i), // 31/01 → 28/02 → 31/03 → 30/04
                'YEARLY' => LocalDate::plusMonthsClamped($start, 12 * $i), // 29/02/2024 → 28/02/2025
                'WEEKLY' => LocalDate::plusDays($start, 7 * $i),
                'DAILY' => LocalDate::plusDays($start, $i),
            };
        }

        return $out;
    }
}
