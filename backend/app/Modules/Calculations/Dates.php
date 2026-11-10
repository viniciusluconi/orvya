<?php

namespace App\Modules\Calculations;

use Carbon\CarbonInterface;
use Illuminate\Support\Carbon;

/** Datas do módulo (dates.ts). */
final class Dates
{
    public const APP_TIMEZONE = 'America/Sao_Paulo';

    /** `date.toISOString().slice(0, 10)`: colunas `@db.Date` chegam como meia-noite UTC. */
    public static function dbDateToKey(CarbonInterface $date): string
    {
        return $date->copy()->utc()->format('Y-m-d');
    }

    public static function keyToDbDate(string $key): Carbon
    {
        return Carbon::parse($key.'T00:00:00.000Z')->utc();
    }

    public static function todayKey(string $zone = self::APP_TIMEZONE): string
    {
        return Carbon::now()->setTimezone($zone)->format('Y-m-d');
    }

    /** `date.toISOString()`. */
    public static function iso(CarbonInterface $date): string
    {
        return $date->copy()->utc()->format('Y-m-d\TH:i:s.v\Z');
    }

    /** Instante para gravar por query builder, que sem isto perderia os milissegundos da coluna. */
    public static function dbTimestamp(CarbonInterface $date): string
    {
        return $date->copy()->utc()->format('Y-m-d H:i:s.v');
    }
}
