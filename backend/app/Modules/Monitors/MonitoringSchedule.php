<?php

namespace App\Modules\Monitors;

use App\Core\Errors\AppError;
use Illuminate\Support\Carbon;
use Throwable;

/** Adiamentos e novas tentativas da coleta (monitoring-schedule.ts). */
final class MonitoringSchedule
{
    public const APP_TIMEZONE = 'America/Sao_Paulo';

    public const MONITORING_DAILY_QUOTA_MESSAGE = 'Limite diário de consultas judiciais atingido.';

    public const MONITORING_COURT_DAILY_LIMIT_MESSAGE = 'Limite diário de consultas do conector atingido.';

    public const MONITORING_COURT_BUSY_MESSAGE = 'Consultas ao tribunal adiadas pela capacidade do conector.';

    public const MONITORING_DAILY_DEFERRAL_MESSAGES = [self::MONITORING_DAILY_QUOTA_MESSAGE, self::MONITORING_COURT_DAILY_LIMIT_MESSAGE];

    public const MONITORING_DEFERRAL_MESSAGES = [...self::MONITORING_DAILY_DEFERRAL_MESSAGES, self::MONITORING_COURT_BUSY_MESSAGE];

    public const MONITORING_DEFERRAL_CODES = ['JUSBR_QUOTA', 'COURT_CAPACITY'];

    private const THIRTY_MINUTES_MS = 30 * 60_000;

    public static function isMonitoringDeferral(Throwable $error): bool
    {
        return $error instanceof AppError && in_array($error->errorCode, self::MONITORING_DEFERRAL_CODES, true);
    }

    public static function isDeferralMessage(?string $message): bool
    {
        return $message !== null && $message !== '' && in_array($message, self::MONITORING_DEFERRAL_MESSAGES, true);
    }

    public static function dateKeyInTimezone(Carbon $date): string
    {
        return $date->copy()->setTimezone(self::APP_TIMEZONE)->format('Y-m-d');
    }

    /** Início do dia seguinte em São Paulo, em UTC. */
    public static function nextDayStart(?Carbon $date = null): Carbon
    {
        return ($date ?? Carbon::now())->copy()->setTimezone(self::APP_TIMEZONE)->addDay()->startOfDay()->utc();
    }

    public static function monitoringRetryAt(Throwable $error, ?Carbon $now = null): Carbon
    {
        $now ??= Carbon::now();
        if ($error instanceof AppError && $error->errorCode === 'JUSBR_QUOTA') {
            return self::nextDayStart($now);
        }
        if ($error instanceof AppError && $error->errorCode === 'COURT_CAPACITY' && ($error->details['daily'] ?? null) === true) {
            return self::nextDayStart($now);
        }
        $retryAfterMs = $error instanceof AppError ? ($error->details['retryAfterMs'] ?? null) : null;
        $delay = (is_int($retryAfterMs) || is_float($retryAfterMs)) && is_finite((float) $retryAfterMs) && $retryAfterMs > 0
            ? max(self::THIRTY_MINUTES_MS, (int) $retryAfterMs) : self::THIRTY_MINUTES_MS;

        return $now->copy()->addMilliseconds($delay);
    }
}
