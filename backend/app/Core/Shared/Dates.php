<?php

namespace App\Core\Shared;

use Illuminate\Support\Carbon;

/** Datas, feriados nacionais e dias úteis (packages/shared/src/dates.ts). Sempre em datas "puras" UTC. */
final class Dates
{
    public static function toISODate(Carbon $date): string
    {
        return $date->copy()->utc()->format('Y-m-d');
    }

    public static function parseISODate(string $value): Carbon
    {
        return Carbon::parse(substr($value, 0, 10).'T00:00:00.000Z')->utc();
    }

    /** Valida o calendário, inclusive anos bissextos, sem normalizar datas inexistentes. */
    public static function isValidISODate(mixed $value): bool
    {
        if (! is_string($value) || ! preg_match('/^(?!0000)\d{4}-\d{2}-\d{2}$/D', $value)) {
            return false;
        }
        [$year, $month, $day] = array_map('intval', explode('-', $value));

        return checkdate($month, $day, $year);
    }

    public static function addDays(Carbon $date, int $days): Carbon
    {
        return $date->copy()->addDays($days);
    }

    public static function easterSunday(int $year): Carbon
    {
        $a = $year % 19;
        $b = intdiv($year, 100);
        $c = $year % 100;
        $d = intdiv($b, 4);
        $e = $b % 4;
        $f = intdiv($b + 8, 25);
        $g = intdiv($b - $f + 1, 3);
        $h = (19 * $a + $b - $d - $g + 15) % 30;
        $i = intdiv($c, 4);
        $k = $c % 4;
        $l = (32 + 2 * $e + 2 * $i - $h - $k) % 7;
        $m = intdiv($a + 11 * $h + 22 * $l, 451);
        $month = intdiv($h + $l - 7 * $m + 114, 31);
        $day = (($h + $l - 7 * $m + 114) % 31) + 1;

        return Carbon::create($year, $month, $day, 0, 0, 0, 'UTC');
    }

    /** @return list<array{date: string, name: string}> */
    public static function nationalHolidays(int $year): array
    {
        $fixed = [['01-01', 'Confraternização Universal'], ['04-21', 'Tiradentes'], ['05-01', 'Dia do Trabalho'], ['09-07', 'Independência do Brasil'], ['10-12', 'Nossa Senhora Aparecida'], ['11-02', 'Finados'], ['11-15', 'Proclamação da República'], ['11-20', 'Dia Nacional de Zumbi e da Consciência Negra'], ['12-25', 'Natal']];
        $easter = self::easterSunday($year);
        $list = array_map(static fn ($h) => ['date' => "$year-{$h[0]}", 'name' => $h[1]], $fixed);
        array_push($list,
            ['date' => self::toISODate(self::addDays($easter, -48)), 'name' => 'Carnaval (segunda-feira)'],
            ['date' => self::toISODate(self::addDays($easter, -47)), 'name' => 'Carnaval (terça-feira)'],
            ['date' => self::toISODate(self::addDays($easter, -2)), 'name' => 'Sexta-feira Santa'],
            ['date' => self::toISODate(self::addDays($easter, 60)), 'name' => 'Corpus Christi'],
        );
        usort($list, static fn ($x, $y) => strcmp($x['date'], $y['date']));

        return $list;
    }

    public static function isWeekend(Carbon $date): bool
    {
        $day = (int) $date->copy()->utc()->format('w');

        return $day === 0 || $day === 6;
    }

    /** @param array<string, true> $holidays conjunto indexado por data ISO */
    public static function isBusinessDay(Carbon $date, array $holidays): bool
    {
        return ! self::isWeekend($date) && ! isset($holidays[self::toISODate($date)]);
    }

    /** @param array<string, true> $holidays */
    public static function addBusinessDays(Carbon $start, int $n, array $holidays, bool $businessDays = true): Carbon
    {
        if (! $businessDays) {
            return self::addDays($start, $n);
        }
        $step = $n >= 0 ? 1 : -1;
        $remaining = abs($n);
        $current = $start->copy();
        while ($remaining > 0) {
            $current = self::addDays($current, $step);
            if (self::isBusinessDay($current, $holidays)) {
                $remaining--;
            }
        }

        return $current;
    }

    /**
     * Suspensão do curso dos prazos de 20 de dezembro a 20 de janeiro, inclusive (CPC, art. 220; CPP, art. 798-A).
     * Os dias continuam úteis para a publicação; só não contam no prazo.
     */
    public static function isRecessSuspension(Carbon $date): bool
    {
        $monthDay = $date->copy()->utc()->format('m-d');

        return $monthDay >= '12-20' || $monthDay <= '01-20';
    }

    /**
     * Prazo de uma intimação pelo Diário de Justiça Eletrônico. A publicação é o 1º dia útil seguinte à disponibilização
     * e a contagem começa no 1º dia útil seguinte à publicação (Lei 11.419/2006, art. 4º, §§ 3º e 4º; CPC, art. 224,
     * §§ 2º e 3º). Em dias úteis, só contam os dias úteis; em dias corridos, todos, e o vencimento em dia sem expediente
     * passa para o 1º dia útil seguinte (CPC, art. 224, § 1º). Com $suspension, os dias de 20/12 a 20/01 não contam
     * (CPC, art. 220). Com $fromPublication, a data recebida já é a da publicação (não a da disponibilização).
     *
     * @param  array<string, true>  $holidays
     * @return array{published: Carbon, start: Carbon, due: Carbon, suspended: bool}
     */
    public static function deadline(Carbon $date, int $days, array $holidays, bool $businessDays = true, bool $suspension = true, bool $fromPublication = false): array
    {
        $days = max(1, $days);
        $suspended = static fn (Carbon $d) => $suspension && self::isRecessSuspension($d);
        $workable = static fn (Carbon $d) => self::isBusinessDay($d, $holidays) && ! $suspended($d);
        $published = $fromPublication ? $date->copy() : self::addBusinessDays($date, 1, $holidays);
        $start = $published->copy();
        $crossed = false;
        do {
            $start = self::addDays($start, 1);
            $crossed = $crossed || $suspended($start);
        } while (! $workable($start));
        $due = $start->copy();
        for ($remaining = $days - 1; $remaining > 0;) {
            $due = self::addDays($due, 1);
            if ($suspended($due)) {
                $crossed = true;

                continue;
            }
            if (! $businessDays || self::isBusinessDay($due, $holidays)) {
                $remaining--;
            }
        }
        while (! $workable($due)) {
            $crossed = $crossed || $suspended($due);
            $due = self::addDays($due, 1);
        }

        return ['published' => $published, 'start' => $start, 'due' => $due, 'suspended' => $crossed];
    }

    /** @param array<string, true> $holidays */
    public static function countBusinessDays(Carbon $from, Carbon $to, array $holidays): int
    {
        $count = 0;
        for ($current = self::addDays($from, 1); $current->lte($to); $current = self::addDays($current, 1)) {
            if (self::isBusinessDay($current, $holidays)) {
                $count++;
            }
        }

        return $count;
    }
}
