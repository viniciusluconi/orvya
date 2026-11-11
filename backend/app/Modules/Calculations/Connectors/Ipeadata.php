<?php

namespace App\Modules\Calculations\Connectors;

use App\Core\Shared\Calc\Engine\Dec;
use App\Core\Shared\Calc\Engine\LocalDate;
use RuntimeException;

/** IPEA, IPEADATA (connectors/ipeadata.ts): fonte alternativa das séries da SGS. A API ignora `$filter`: a série vem inteira e o período é cortado aqui. */
final class Ipeadata
{
    private const BASE_URL = 'https://www.ipeadata.gov.br/api/odata4/ValoresSerie';

    public static function ipeadataUrl(string $series): string
    {
        return self::BASE_URL."(SERCODIGO='$series')";
    }

    /** `decimals`: arredonda (meio para cima) como a SGS publica. @return list<array{date: string, value: string}> */
    public static function parseIpeadata(string $body, ?int $decimals = null): array
    {
        $parsed = json_decode($body, false, 512, JSON_THROW_ON_ERROR);
        $items = is_object($parsed) ? ($parsed->value ?? null) : null;
        if (! is_array($items)) {
            throw new RuntimeException('Resposta inesperada do IPEADATA.');
        }
        $rows = [];
        foreach ($items as $item) {
            if (! is_object($item)) {
                continue;
            }
            $valData = $item->VALDATA ?? null;
            if (! is_string($valData)) {
                continue;
            }
            $date = substr($valData, 0, 10);
            $text = SourceHttp::jsonDecimalText($item->VALVALOR ?? null);
            if (! LocalDate::isValidLocalDate($date) || $text === null) {
                continue;
            }
            $rows[] = ['date' => $date, 'value' => $decimals === null ? $text : Dec::roundHalfUp(Dec::of($text), $decimals)->toFixed()];
        }

        return $rows;
    }

    /**
     * Lê a série `series` entre `from` e `to` (inclusive).
     *
     * @param  array{decimals?: ?int}  $options
     * @return array{rows: list<array{date: string, value: string}>, requestUrl: string, payloadSha256: string, sourceRef: string}
     */
    public static function fetchIpeadata(string $series, string $from, string $to, array $options = []): array
    {
        $url = self::ipeadataUrl($series);
        $response = SourceHttp::fetchText($url);
        if ($response['status'] >= 400) {
            throw new SourceRejected($url);
        }
        $rows = array_values(array_filter(
            self::parseIpeadata($response['body'], $options['decimals'] ?? null),
            static fn ($r) => strcmp($r['date'], $from) >= 0 && strcmp($r['date'], $to) <= 0,
        ));
        usort($rows, static fn ($a, $b) => strcmp($a['date'], $b['date']));

        return ['rows' => $rows, 'requestUrl' => $url, 'payloadSha256' => SourceHttp::sha256($response['body']), 'sourceRef' => "IPEA:$series"];
    }
}
