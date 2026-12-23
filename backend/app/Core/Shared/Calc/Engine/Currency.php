<?php

namespace App\Core\Shared\Calc\Engine;

/** Reformas monetárias (engine/currency.ts). */
final class Currency
{
    /** [início da nova moeda, divisor, símbolo da moeda que ela substituiu]. */
    public const CURRENCY_REFORMS = [
        ['1942-11-01', 1000, 'Rs'],
        ['1967-02-13', 1000, 'Cr$'],
        ['1970-05-15', 1, 'NCr$'],
        ['1986-02-28', 1000, 'Cr$'],
        ['1989-01-16', 1000, 'Cz$'],
        ['1990-03-16', 1, 'NCz$'],
        ['1993-08-01', 1000, 'Cr$'],
        ['1994-07-01', 2750, 'CR$'],
    ];

    /** Símbolo da moeda vigente na data da parcela. */
    public static function currencySymbol(string $itemDate): string
    {
        foreach (self::CURRENCY_REFORMS as [$start, , $before]) {
            if (strcmp($itemDate, $start) < 0) {
                return $before;
            }
        }

        return 'R$';
    }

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
