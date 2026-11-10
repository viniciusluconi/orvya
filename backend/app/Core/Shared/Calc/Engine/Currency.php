<?php

namespace App\Core\Shared\Calc\Engine;

/** Reformas monetárias (engine/currency.ts). */
final class Currency
{
    /** [início da nova moeda, divisor]. */
    public const CURRENCY_REFORMS = [
        ['1942-11-01', 1000],
        ['1967-02-13', 1000],
        ['1970-05-15', 1],
        ['1986-02-28', 1000],
        ['1989-01-16', 1000],
        ['1990-03-16', 1],
        ['1993-08-01', 1000],
        ['1994-07-01', 2750],
    ];

    /** R-007. */
    public static function currencyDivisor(string $itemDate, string $df): Dec
    {
        $k = Dec::one();
        foreach (self::CURRENCY_REFORMS as [$start, $div]) {
            if (strcmp($itemDate, $start) < 0 && strcmp($start, $df) <= 0) {
                $k = $k->mul($div);
            }
        }

        return $k;
    }
}
