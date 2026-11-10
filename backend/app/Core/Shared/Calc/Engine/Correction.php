<?php

namespace App\Core\Shared\Calc\Engine;

use Closure;

/** Correção monetária (engine/correction.ts). */
final class Correction
{
    /** R-012: "Sem correção" só em reais. */
    public const NONE_FIRST_DATE = '1994-07-01';

    /** R-014: a série precisa cobrir até DF − 1 dia. */
    public static function assertCorrectionCoverage(IndexProvider $p, string $index, string $updateDate): void
    {
        if ($index === 'NONE') {
            return;
        }
        $df = LocalDate::firstOfMonth($updateDate);
        $coveredThrough = $p->coverage($index)['coveredThrough'];
        if (strcmp($coveredThrough, LocalDate::plusDays($df, -1)) < 0) {
            throw new CalcError('INDEX_NOT_AVAILABLE', [
                'index' => $index,
                'coveredThrough' => $coveredThrough,
                'maxUpdateDate' => LocalDate::lastOfMonth(LocalDate::plusDays($coveredThrough, 1)),
            ]);
        }
    }

    /**
     * Prepara o fator de correção F de um cálculo. Pré-condição: assertCorrectionCoverage.
     * Implementação por produto acumulado do fim (DF) para o início: mesmo resultado de
     * Π_{c = comp(dataParcela)}^{comp(DF) − 1} (1 + v_c/100), com consulta O(1) por parcela.
     *
     * @return Closure(string, bool): Dec
     */
    public static function makeCorrection(IndexProvider $p, string $index, string $updateDate): Closure
    {
        $df = LocalDate::firstOfMonth($updateDate); // R-001
        $finish = static function (Dec $product, string $itemDate, bool $deflate) use ($df): Dec {
            $f = $product->lt(1) && ! $deflate ? Dec::one() : $product; // R-010: trava ANTES da moeda

            return $f->div(Currency::currencyDivisor($itemDate, $df)); // R-007
        };
        if ($index === 'NONE') {
            // R-012
            return static function (string $itemDate, bool $deflate) use ($index): Dec {
                if (strcmp($itemDate, self::NONE_FIRST_DATE) < 0) {
                    throw new CalcError('ITEM_BEFORE_INDEX_START', ['index' => $index, 'firstDate' => self::NONE_FIRST_DATE]);
                }

                return Dec::one();
            };
        }
        $firstDate = $p->coverage($index)['firstDate'];
        if (in_array($index, Types::MONTHLY_INDEXES, true)) {
            // R-002, R-003
            $c0 = LocalDate::comp($firstDate);
            $cEnd = LocalDate::comp($df);
            $pcts = [];
            for ($c = $c0; $c < $cEnd; $c++) {
                $v = $p->monthlyPct($index, $c);
                if ($v === null) {
                    throw new CalcError('INDEX_GAP', ['index' => $index, 'competence' => $c]); // falha de carga
                }
                $pcts[] = $v;
            }
            $acc = new SuffixProduct($pcts);

            return static function (string $itemDate, bool $deflate) use ($acc, $c0, $index, $firstDate, $finish): Dec {
                if (LocalDate::comp($itemDate) < $c0) {
                    throw new CalcError('ITEM_BEFORE_INDEX_START', ['index' => $index, 'firstDate' => $firstDate]); // R-015
                }

                return $finish($acc->from(LocalDate::comp($itemDate) - $c0), $itemDate, $deflate);
            };
        }
        $rows = $p->dailyPct('CDI_DIARIO', $firstDate, $df); // R-011: dias em [data, DF)
        $dates = array_map(static fn ($r) => $r['date'], $rows);
        $acc = new SuffixProduct(array_map(static fn ($r) => $r['pct'], $rows));

        return static function (string $itemDate, bool $deflate) use ($acc, $dates, $index, $firstDate, $finish): Dec {
            if (strcmp($itemDate, $firstDate) < 0) {
                throw new CalcError('ITEM_BEFORE_INDEX_START', ['index' => $index, 'firstDate' => $firstDate]); // R-015
            }

            return $finish($acc->from(Accumulators::lowerBound($dates, $itemDate)), $itemDate, $deflate);
        };
    }
}
