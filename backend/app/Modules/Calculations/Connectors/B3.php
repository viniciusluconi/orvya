<?php

namespace App\Modules\Calculations\Connectors;

use App\Core\Shared\Calc\Engine\Dec;
use App\Core\Shared\Calc\Engine\LocalDate;
use App\Core\Support\Js;
use RuntimeException;

/** B3, indicadores financeiros do site (connectors/b3.ts): só o último dia útil apurado, em % a.a. */
final class B3
{
    public const B3_INDICATORS_URL = 'https://sistemaswebb3-derivativos.b3.com.br/financialIndicatorsProxy/FinancialIndicators/GetFinancialIndicators/eyJsYW5ndWFnZSI6InB0LWJyIn0=';

    /** CDI em % a.d. a partir da taxa anual: `((1 + a/100)^(1/252) − 1) × 100`, com 6 casas (meio para cima). */
    public static function cdiDailyFromAnnual(string $annualPct): string
    {
        $one = Dec::one();
        $factor = $one->add(Dec::of($annualPct)->div(100))->pow($one->div(252));

        return Dec::roundHalfUp($factor->sub($one)->mul(100), 6)->toFixed();
    }

    /** Taxa CDI do último dia útil apurado, já em % a.d.; null se a resposta não a trouxer. @return array{date: string, value: string}|null */
    public static function parseB3Cdi(string $body): ?array
    {
        $parsed = json_decode($body, false, 512, JSON_THROW_ON_ERROR);
        if (! is_array($parsed)) {
            throw new RuntimeException('Resposta inesperada da B3.');
        }
        foreach ($parsed as $item) {
            if (! is_object($item)) {
                continue;
            }
            if (($item->description ?? null) !== 'TAXA CDI CETIP') {
                continue;
            }
            $rate = $item->rate ?? null;
            $lastUpdate = $item->lastUpdate ?? null;
            if (! is_string($rate) || ! is_string($lastUpdate)) {
                return null;
            }
            $annual = preg_replace('/,/', '.', Js::trim($rate), 1);
            if (! preg_match('/^(\d{2})\/(\d{2})\/(\d{4})$/D', Js::trim($lastUpdate), $m) || ! preg_match(SourceHttp::NUMERIC, $annual)) {
                return null;
            }
            $date = "{$m[3]}-{$m[2]}-{$m[1]}";

            return LocalDate::isValidLocalDate($date) ? ['date' => $date, 'value' => self::cdiDailyFromAnnual($annual)] : null;
        }

        return null;
    }

    /** CDI do último dia útil na B3 (null se não veio). @return array{date: string, value: string, body: string}|null */
    public static function fetchB3Cdi(): ?array
    {
        $response = SourceHttp::fetchText(self::B3_INDICATORS_URL, ['accept' => '*/*']);
        if ($response['status'] >= 400) {
            throw new SourceRejected(self::B3_INDICATORS_URL);
        }
        $cdi = self::parseB3Cdi($response['body']);

        return $cdi === null ? null : $cdi + ['body' => $response['body']];
    }
}
