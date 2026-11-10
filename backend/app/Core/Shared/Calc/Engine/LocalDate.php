<?php

namespace App\Core\Shared\Calc\Engine;

/** Datas civis 'YYYY-MM-DD', sem fuso horário (engine/local-date.ts). Comparações de datas usam `strcmp`. */
final class LocalDate
{
    public const MIN_YEAR = 1900;

    public const MAX_YEAR = 2199;

    private const RE = '/^(\d{4})-(\d{2})-(\d{2})$/D';

    /** @return array{y: int, m: int, d: int} */
    public static function ymd(string $d): array
    {
        return ['y' => (int) substr($d, 0, 4), 'm' => (int) substr($d, 5, 2), 'd' => (int) substr($d, 8, 2)];
    }

    public static function daysInMonthYM(int $y, int $m): int
    {
        return (int) gmdate('t', gmmktime(0, 0, 0, $m, 1, $y));
    }

    public static function isValidLocalDate(string $s): bool
    {
        if (! preg_match(self::RE, $s, $m)) {
            return false;
        }
        [$y, $mo, $d] = [(int) $m[1], (int) $m[2], (int) $m[3]];

        return $y >= self::MIN_YEAR && $y <= self::MAX_YEAR && $mo >= 1 && $mo <= 12 && $d >= 1 && $d <= self::daysInMonthYM($y, $mo);
    }

    public static function toEpochDay(string $d): int
    {
        $p = self::ymd($d);

        return intdiv(gmmktime(0, 0, 0, $p['m'], $p['d'], $p['y']), 86400);
    }

    public static function fromEpochDay(int $n): string
    {
        return gmdate('Y-m-d', $n * 86400);
    }

    public static function plusDays(string $d, int $n): string
    {
        return self::fromEpochDay(self::toEpochDay($d) + $n);
    }

    public static function daysBetween(string $a, string $b): int
    {
        return self::toEpochDay($b) - self::toEpochDay($a);
    }

    public static function daysInMonth(string $d): int
    {
        $p = self::ymd($d);

        return self::daysInMonthYM($p['y'], $p['m']);
    }

    /** Competência: ano × 12 + (mês − 1). */
    public static function comp(string $d): int
    {
        $p = self::ymd($d);

        return $p['y'] * 12 + ($p['m'] - 1);
    }

    public static function compToDate(int $c, int $day = 1): string
    {
        return sprintf('%04d-%02d-%02d', intdiv($c, 12), ($c % 12) + 1, $day);
    }

    /** 'YYYY-MM' da competência. */
    public static function compToYm(int $c): string
    {
        return substr(self::compToDate($c), 0, 7);
    }

    public static function firstOfMonth(string $d): string
    {
        return substr($d, 0, 8).'01';
    }

    public static function lastOfMonth(string $d): string
    {
        $p = self::ymd($d);

        return self::compToDate(self::comp($d), self::daysInMonthYM($p['y'], $p['m']));
    }

    public static function nextMonthStart(string $d): string
    {
        return self::compToDate(self::comp($d) + 1, 1);
    }

    public static function plusMonthsClamped(string $d, int $n): string
    {
        $p = self::ymd($d);
        $c = self::comp($d) + $n;

        return self::compToDate($c, min($p['d'], self::daysInMonthYM(intdiv($c, 12), ($c % 12) + 1)));
    }

    /** Dia da semana ISO: 1 = segunda … 6 = sábado, 7 = domingo. */
    public static function isoWeekday(string $d): int
    {
        return (int) gmdate('N', self::toEpochDay($d) * 86400);
    }

    public static function maxDate(string $a, string $b): string
    {
        return strcmp($a, $b) > 0 ? $a : $b;
    }

    public static function minDate(string $a, string $b): string
    {
        return strcmp($a, $b) < 0 ? $a : $b;
    }
}
