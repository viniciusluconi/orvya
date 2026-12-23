<?php

namespace App\Modules\Calculations;

use App\Core\Shared\Calc\Engine\Dec;
use App\Core\Shared\Calc\Engine\LocalDate;

/** Funções puras de derivação e cobertura (derive.ts); a orquestração fica em Sync. */
final class Derive
{
    /**
     * Taxa Legal do mês m, em % a.m. (Res. CMN 5.171/2024), a partir da SELIC diária de TODOS os dias úteis do mês m−1
     * e do IPCA-15 (= IPCA-E) do mês m−1. Usada no retroativo (03/1995 a 07/2024) e na conferência do SGS 29543.
     *
     * @param  list<Dec>  $selicDailyPctPrevMonth
     */
    public static function legalRatePct(array $selicDailyPctPrevMonth, Dec $ipcaEPctPrevMonth): Dec
    {
        $one = Dec::one();
        $product = $one;
        foreach ($selicDailyPctPrevMonth as $r) {
            $product = $product->mul($one->add($r->div(100)));
        }
        $fatorSelic = Dec::roundHalfEven($product, 8);
        $fatorIpca = Dec::roundHalfEven($one->add($ipcaEPctPrevMonth->div(100)), 4);
        $tl = $fatorSelic->div($fatorIpca)->sub($one);

        return Dec::roundHalfEven(($tl->isNeg() ? Dec::zero() : $tl)->mul(100), 6); // taxa negativa = 0 (art. 406, §3º, CC)
    }

    /** CDI mensal (% a.m.) = (Π(1 + CDI_d/100) − 1) × 100 dos dias úteis do mês, sem arredondar. @param list<Dec> $cdiDailyPctOfMonth */
    public static function cdiMonthlyPct(array $cdiDailyPctOfMonth): Dec
    {
        $one = Dec::one();
        $product = $one;
        foreach ($cdiDailyPctOfMonth as $r) {
            $product = $product->mul($one->add($r->div(100)));
        }

        return $product->sub($one)->mul(100);
    }

    /**
     * Último dia coberto por uma série diária: a última cotação e os dias seguintes sem expediente (fim de semana e
     * feriado nacional), até a véspera de hoje. Dia útil sem cotação encerra a cobertura.
     */
    public static function dailyCoveredThrough(string $lastObservation, string $today): string
    {
        $yesterday = LocalDate::plusDays($today, -1);
        $covered = $lastObservation;
        while (strcmp($covered, $yesterday) < 0) {
            $next = LocalDate::plusDays($covered, 1);
            if (Sync::businessDays($next, $next) !== []) {
                break;
            }
            $covered = $next;
        }

        return $covered;
    }
}
