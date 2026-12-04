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

    public const MONITORING_PROCESS_DAILY_MESSAGE = 'Consulta diária deste processo já realizada.';

    public const MONITORING_DAILY_DEFERRAL_MESSAGES = [self::MONITORING_DAILY_QUOTA_MESSAGE, self::MONITORING_COURT_DAILY_LIMIT_MESSAGE, self::MONITORING_PROCESS_DAILY_MESSAGE];

    public const MONITORING_DEFERRAL_MESSAGES = [...self::MONITORING_DAILY_DEFERRAL_MESSAGES, self::MONITORING_COURT_BUSY_MESSAGE];

    public const MONITORING_DEFERRAL_CODES = ['JUSBR_QUOTA', 'COURT_CAPACITY', 'PROCESS_DAILY_LIMIT'];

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
        if ($error instanceof AppError && in_array($error->errorCode, ['JUSBR_QUOTA', 'PROCESS_DAILY_LIMIT'], true)) {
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

    private const DAY_MS = 24 * 3600_000;

    /**
     * Falhas seguidas espaçam a nova tentativa: um quarto do tempo desde o último sucesso (ou desde a
     * ativação, se nunca concluiu), entre 30 min e 24 h. Só a primeira falha depois de um sucesso volta
     * em 30 min. O adiamento por cota no meio da sequência não a reinicia: antes, um processo que nunca
     * concluía alternava falha e "cota esgotada" e voltava a cada 30 min, gastando a cota do escritório.
     */
    public static function failureStreakRetryAt(Carbon $retryAt, ?string $previousError, ?Carbon $lastCompleteAt, Carbon $enabledAt, ?Carbon $now = null): Carbon
    {
        $now ??= Carbon::now();
        if ($lastCompleteAt && ($previousError === null || $previousError === '')) {
            return $retryAt;
        }
        $streakStart = $lastCompleteAt ?? $enabledAt;
        $elapsedMs = max(0, $now->getTimestampMs() - $streakStart->getTimestampMs());
        $delayMs = (int) min(self::DAY_MS, max(self::THIRTY_MINUTES_MS, intdiv($elapsedMs, 4)));
        $candidate = $now->copy()->addMilliseconds($delayMs);

        return $candidate->gt($retryAt) ? $candidate : $retryAt;
    }
}
