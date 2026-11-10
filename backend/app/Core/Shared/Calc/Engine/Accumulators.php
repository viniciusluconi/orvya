<?php

namespace App\Core\Shared\Calc\Engine;

/** Busca binária usada pelos acumuladores (engine/accumulators.ts). */
final class Accumulators
{
    /** Primeiro índice i com sorted[i] >= key (datas ISO e 'YYYY-MM' comparam como texto). @param list<string> $sorted */
    public static function lowerBound(array $sorted, string $key): int
    {
        $lo = 0;
        $hi = count($sorted);
        while ($lo < $hi) {
            $mid = ($lo + $hi) >> 1;
            if (strcmp($sorted[$mid], $key) < 0) {
                $lo = $mid + 1;
            } else {
                $hi = $mid;
            }
        }

        return $lo;
    }
}
