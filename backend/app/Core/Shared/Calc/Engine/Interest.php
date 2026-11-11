<?php

namespace App\Core\Shared\Calc\Engine;

use Closure;

/**
 * Juros (engine/interest.ts). O excesso de juros é devolvido como FJ − 1 = num / den, exato:
 * calcule J = roundInternal(A × num / den), multiplicando antes de dividir (R-020).
 */
final class Interest
{
    public const TEMA1368_FIRST_DATE = '1995-03-01'; // DV-04

    public const RATE_6_12_FIRST_DATE = '1964-10-01';

    public const DEFAULT_CUTOVER_12 = '2003-02-12'; // DV-12

    public const DEFAULT_LEGAL_RATE_START = '2024-08-30';

    public const SAVINGS_FIRST_DATE = '1991-02-01'; // DV-06

    public const SAVINGS_NEW_RULE_DATE = '2012-05-04';

    // Taxas diárias exatas (R-025, R-026): taxa % com até 6 casas ÷ 100 ÷ dias do período (28, 29, 30, 31 ou 365).
    // Numerador inteiro sobre o denominador comum mmc(28, 29, 30, 31, 365) × 10⁸ → soma sem erro de arredondamento.
    private const LCM_DAYS = 27_563_340;

    /** @return array{num: Dec, den: Dec} */
    private static function excess(Dec $fj): array
    {
        return ['num' => $fj->sub(1), 'den' => Dec::one()];
    }

    private static function dayRateDen(): Dec
    {
        return Dec::of(self::LCM_DAYS)->mul(100_000_000);
    }

    private static function perDayNumerator(Dec $pct, int $daysInPeriod): Dec
    {
        return $pct->mul(1_000_000)->mul(intdiv(self::LCM_DAYS, $daysInPeriod));
    }

    /** R-029: a série precisa cobrir até t1 − 1 dia. */
    private static function assertRateCoverage(IndexProvider $p, string $series, string $t1): void
    {
        $coveredThrough = $p->coverage($series)['coveredThrough'];
        if (strcmp($coveredThrough, LocalDate::plusDays($t1, -1)) < 0) {
            $next = LocalDate::plusDays($coveredThrough, 1);
            throw new CalcError('RATE_NOT_AVAILABLE', ['series' => $series, 'date' => $next, 'maxUpdateDate' => $next]);
        }
    }

    /** Verifica, antes do laço das parcelas, se a série de juros cobre a data de atualização (t1). @param array<string, mixed> $rule */
    public static function assertInterestCoverage(IndexProvider $p, array $rule, string $t1): void
    {
        switch ($rule['kind']) {
            case 'LEGAL_RATE_TEMA1368':
                self::assertRateCoverage($p, 'TAXA_LEGAL', $t1);
                break;
            case 'LEGAL_RATE_12_6':
                if (strcmp($t1, $rule['legalRateStartDate'] ?? self::DEFAULT_LEGAL_RATE_START) > 0) {
                    self::assertRateCoverage($p, 'TAXA_LEGAL', $t1);
                }
                break;
            case 'SAVINGS':
                self::assertRateCoverage($p, 'SELIC_META', $t1);
                break;
            case 'SELIC_DAILY':
                self::assertRateCoverage($p, 'SELIC_DIARIA', $t1);
                break;
            default:
                break;
        }
    }

    /** Taxa da poupança (% a.m.) no aniversário `date` (R-027). */
    public static function savingsRatePct(IndexProvider $p, string $date): Dec
    {
        if (strcmp($date, self::SAVINGS_NEW_RULE_DATE) < 0) {
            return Dec::of('0.5');
        }
        $target = $p->selicTargetAt($date);
        if ($target === null) {
            throw new CalcError('RATE_NOT_AVAILABLE', ['series' => 'SELIC_META', 'date' => $date]);
        }
        if ($target->gt('8.5')) {
            return Dec::of('0.5');
        }
        $one = Dec::one();

        return Dec::roundSavingsRate($one->add($target->mul('0.7')->div(100))->pow($one->div(12))->sub(1)->mul(100));
    }

    /**
     * R-023: juros de contagem. Simples: fração exata; composta: potência (FJ não é arredondado, R-024).
     *
     * @param  array<string, mixed>  $rule
     * @return array{num: Dec, den: Dec}
     */
    private static function countingExcess(array $rule, string $t0, string $t1): array
    {
        $one = Dec::one();
        $r = Dec::of($rule['ratePct'])->div(100);
        $nDays = LocalDate::daysBetween($t0, $t1); // R-005
        $nMonths = LocalDate::comp($t1) - LocalDate::comp($t0);
        if (! $rule['compound']) {
            if ($rule['period'] === 'DAY') {
                return ['num' => $r->mul($nDays), 'den' => $one];
            }
            if ($rule['period'] === 'MONTH') {
                return $rule['proRata'] ? ['num' => $r->mul($nDays), 'den' => Dec::of(30)] : ['num' => $r->mul($nMonths), 'den' => $one];
            }

            return $rule['proRata'] ? ['num' => $r->mul($nDays), 'den' => Dec::of(360)] : ['num' => $r->mul($nMonths), 'den' => Dec::of(12)]; // YEAR
        }
        $base = $r->add(1);
        if ($rule['period'] === 'DAY') {
            return self::excess($base->pow($nDays));
        }
        if ($rule['period'] === 'MONTH') {
            return self::excess($base->pow($rule['proRata'] ? Dec::of($nDays)->div(30) : Dec::of($nMonths)));
        }

        return self::excess($base->pow($rule['proRata'] ? Dec::of($nDays)->div(360) : Dec::of($nMonths)->div(12))); // YEAR (DV-02)
    }

    /**
     * Segmentos [início, fim) de valor diário constante em [origin, t1), cortados em cada mês e nas datas de `breaks`.
     *
     * @param  list<string>  $breaks
     * @param  Closure(string): Dec  $perDay
     * @return list<array{start: string, end: string, perDay: Dec}>
     */
    private static function segments(string $origin, string $t1, array $breaks, Closure $perDay): array
    {
        $out = [];
        for ($d = $origin; strcmp($d, $t1) < 0;) {
            $end = LocalDate::minDate(LocalDate::nextMonthStart($d), $t1);
            foreach ($breaks as $b) {
                if (strcmp($b, $d) > 0 && strcmp($b, $end) < 0) {
                    $end = $b;
                }
            }
            $out[] = ['start' => $d, 'end' => $end, 'perDay' => $perDay($d)];
            $d = $end;
        }

        return $out;
    }

    /** Numerador diário da Taxa Legal: TL[mês(d)] ÷ 100 ÷ diasNoMês(d) (R-025). */
    private static function legalRatePerDay(IndexProvider $p, string $d): Dec
    {
        $tl = $p->monthlyPct('TAXA_LEGAL', LocalDate::comp($d));
        if ($tl === null) {
            throw new CalcError('RATE_NOT_AVAILABLE', ['series' => 'TAXA_LEGAL', 'date' => $d]);
        }

        return self::perDayNumerator($tl, LocalDate::daysInMonth($d));
    }

    /**
     * Prepara (FJ − 1) de cada parcela para t1 = data de atualização. Pré-condição: assertInterestCoverage.
     * A função devolvida só é chamada com t0 < t1 (R-006).
     *
     * @param  array<string, mixed>  $rule
     * @return Closure(string): array{num: Dec, den: Dec}
     */
    public static function makeInterest(IndexProvider $p, array $rule, string $t1): Closure
    {
        $one = Dec::one();
        switch ($rule['kind']) {
            case 'COUNTING': // R-023
                return static fn (string $t0) => self::countingExcess($rule, $t0, $t1);
            case 'LEGAL_RATE_TEMA1368':
                // R-025
                $origin = LocalDate::maxDate(self::TEMA1368_FIRST_DATE, $p->coverage('TAXA_LEGAL')['firstDate']);
                $sum = new SegmentSum(self::segments($origin, $t1, [], static fn (string $d) => self::legalRatePerDay($p, $d)));
                $den = self::dayRateDen();

                return static function (string $t0) use ($origin, $sum, $den, $one) {
                    if (strcmp($t0, $origin) < 0) {
                        throw new CalcError('RATE_NOT_AVAILABLE', ['series' => 'TAXA_LEGAL', 'date' => $t0, 'firstDate' => $origin]);
                    }

                    return self::excess(Dec::round8($one->add($sum->from($t0)->div($den))));
                };
            case 'LEGAL_RATE_12_6':
                // R-026
                $c12 = $rule['cutover12Date'] ?? self::DEFAULT_CUTOVER_12;
                $tl0 = $rule['legalRateStartDate'] ?? self::DEFAULT_LEGAL_RATE_START;
                $six = self::perDayNumerator(Dec::of(6), 365); // 365 também em ano bissexto
                $twelve = self::perDayNumerator(Dec::of(12), 365);
                $sum = new SegmentSum(self::segments(
                    self::RATE_6_12_FIRST_DATE,
                    $t1,
                    [$c12, $tl0],
                    static fn (string $d) => strcmp($d, $c12) < 0 ? $six : (strcmp($d, $tl0) < 0 ? $twelve : self::legalRatePerDay($p, $d)),
                ));
                $den = self::dayRateDen();

                return static function (string $t0) use ($sum, $den, $one) {
                    if (strcmp($t0, self::RATE_6_12_FIRST_DATE) < 0) {
                        throw new CalcError('RATE_NOT_AVAILABLE', ['series' => 'JUROS_6_12', 'date' => $t0, 'firstDate' => self::RATE_6_12_FIRST_DATE]);
                    }

                    return self::excess(Dec::round8($one->add($sum->from($t0)->div($den))));
                };
            case 'SAVINGS':
                // R-027 (capitalização mensal)
                $rates = [];

                return static function (string $t0) use (&$rates, $p, $t1, $one) {
                    if (strcmp($t0, self::SAVINGS_FIRST_DATE) < 0) {
                        throw new CalcError('RATE_NOT_AVAILABLE', ['series' => 'POUPANCA', 'date' => $t0, 'firstDate' => self::SAVINGS_FIRST_DATE]);
                    }
                    $start = LocalDate::ymd($t0)['d'] <= 28 ? $t0 : LocalDate::compToDate(LocalDate::comp($t0) + 1, 1); // dias 29–31 → dia 1º seguinte
                    $anniversary = LocalDate::ymd($start)['d'];
                    $f = $one;
                    $end = LocalDate::comp($t1);
                    for ($c = LocalDate::comp($start); $c < $end; $c++) {
                        $date = LocalDate::compToDate($c, $anniversary);
                        $rate = $rates[$date] ??= self::savingsRatePct($p, $date);
                        $f = $f->mul($one->add($rate->div(100)));
                    }

                    return self::excess($f);
                };
            case 'SELIC_DAILY':
                // R-028: dias em [t0, t1)
                $firstDate = $p->coverage('SELIC_DIARIA')['firstDate'];
                $rows = $p->dailyPct('SELIC_DIARIA', $firstDate, $t1);
                $dates = array_map(static fn ($r) => $r['date'], $rows);
                $acc = new SuffixProduct(array_map(static fn ($r) => $r['pct'], $rows));

                return static function (string $t0) use ($firstDate, $dates, $acc) {
                    if (strcmp($t0, $firstDate) < 0) {
                        throw new CalcError('RATE_NOT_AVAILABLE', ['series' => 'SELIC_DIARIA', 'date' => $t0, 'firstDate' => $firstDate]);
                    }

                    return self::excess($acc->from(Accumulators::lowerBound($dates, $t0)));
                };
            default: // NONE
                return static fn (string $t0) => ['num' => Dec::zero(), 'den' => $one];
        }
    }
}
