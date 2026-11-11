<?php

namespace App\Modules\Calculations\Connectors;

use App\Core\Shared\Calc\Engine\LocalDate;
use App\Core\Support\Js;
use RuntimeException;

/** Banco Central, SGS (connectors/bcb-sgs.ts). Datas e valores ficam em texto, sem conversão para número. */
final class BcbSgs
{
    private const BASE_URL = 'https://api.bcb.gov.br/dados/serie/bcdata.sgs.';

    private const DAILY_WINDOW_MONTHS = 60;

    private const MONTHLY_WINDOW_MONTHS = 120;

    private const MIN_WINDOW_MONTHS = 1;

    private static function brDate(string $d): string
    {
        return substr($d, 8, 2).'/'.substr($d, 5, 2).'/'.substr($d, 0, 4);
    }

    public static function sgsUrl(int $code, string $from, string $to): string
    {
        return self::BASE_URL.$code.'/dados?formato=json&dataInicial='.self::brDate($from).'&dataFinal='.self::brDate($to);
    }

    /** Converte a resposta; datas inválidas e valores não numéricos são ignorados (não publicados). @return list<array{date: string, value: string}> */
    public static function parseSgs(string $body): array
    {
        $parsed = json_decode($body, false, 512, JSON_THROW_ON_ERROR);
        if (! is_array($parsed)) {
            throw new RuntimeException('Resposta inesperada da SGS.');
        }
        $rows = [];
        foreach ($parsed as $item) {
            if (! is_object($item)) {
                continue;
            }
            $data = $item->data ?? null;
            $valor = $item->valor ?? null;
            if (! is_string($data) || ! is_string($valor)) {
                continue;
            }
            if (! preg_match('/^(\d{2})\/(\d{2})\/(\d{4})$/D', Js::trim($data), $m)) {
                continue;
            }
            $date = "{$m[3]}-{$m[2]}-{$m[1]}";
            $value = Js::trim($valor);
            if (! LocalDate::isValidLocalDate($date) || ! preg_match(SourceHttp::NUMERIC, $value)) {
                continue;
            }
            $rows[] = ['date' => $date, 'value' => $value];
        }

        return $rows;
    }

    /**
     * Lê a série `code` entre `from` e `to` (inclusive), em janelas de até 5 anos (diárias, reduzidas à metade quando a fonte responde 4xx)
     * ou 10 anos (mensais); 404 numa janela mínima ou mensal = sem dados.
     *
     * @param  array{daily: bool}  $options
     * @return array{rows: list<array{date: string, value: string}>, requestUrl: string, payloadSha256: string, sourceRef: string}
     */
    public static function fetchSgs(int $code, string $from, string $to, array $options): array
    {
        $rows = [];
        $bodies = [];
        $requestUrl = '';
        $windowMonths = $options['daily'] ? self::DAILY_WINDOW_MONTHS : self::MONTHLY_WINDOW_MONTHS;
        $start = $from;
        while (strcmp($start, $to) <= 0) {
            $end = LocalDate::minDate(LocalDate::plusDays(LocalDate::plusMonthsClamped($start, $windowMonths), -1), $to);
            $url = self::sgsUrl($code, $start, $end);
            if ($requestUrl === '') {
                $requestUrl = $url;
            }
            $response = SourceHttp::fetchText($url);
            if ($response['status'] >= 400) {
                if ($options['daily'] && $windowMonths > self::MIN_WINDOW_MONTHS) {
                    $windowMonths = max(self::MIN_WINDOW_MONTHS, intdiv($windowMonths, 2));

                    continue;
                }
                if ($response['status'] !== 404) {
                    throw new SourceRejected($url);
                }
            } else {
                $bodies[] = $response['body'];
                array_push($rows, ...self::parseSgs($response['body']));
            }
            $start = LocalDate::plusDays($end, 1);
        }
        usort($rows, static fn ($a, $b) => strcmp($a['date'], $b['date']));

        return ['rows' => $rows, 'requestUrl' => $requestUrl, 'payloadSha256' => SourceHttp::sha256(implode("\n", $bodies)), 'sourceRef' => "SGS:$code"];
    }
}
