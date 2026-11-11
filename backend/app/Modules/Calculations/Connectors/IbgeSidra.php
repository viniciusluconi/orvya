<?php

namespace App\Modules\Calculations\Connectors;

use App\Core\Support\Js;
use RuntimeException;

/** IBGE, SIDRA (connectors/ibge-sidra.ts). Valores não numéricos (`"..."`, `"-"`, `"X"`) = não publicado. */
final class IbgeSidra
{
    private const BASE_URL = 'https://apisidra.ibge.gov.br/values';

    private static function ym(string $d): string
    {
        return substr($d, 0, 4).substr($d, 5, 2);
    }

    /** @param array{table: int, variable: int, classification?: string} $t */
    public static function sidraUrl(array $t, string $from, string $to): string
    {
        $c = isset($t['classification']) ? '/'.$t['classification'] : '';

        return self::BASE_URL."/t/{$t['table']}/n1/all/v/{$t['variable']}/p/".self::ym($from).'-'.self::ym($to).$c;
    }

    /** @return list<array{date: string, value: string}> */
    public static function parseSidra(string $body): array
    {
        $parsed = json_decode($body, false, 512, JSON_THROW_ON_ERROR);
        if (! is_array($parsed)) {
            throw new RuntimeException('Resposta inesperada do SIDRA.');
        }
        $rows = [];
        foreach (array_slice($parsed, 1) as $item) {
            if (! is_object($item)) {
                continue;
            }
            $v = $item->V ?? null;
            $d3c = $item->D3C ?? null;
            if (! is_string($v) || ! is_string($d3c)) {
                continue;
            }
            $value = Js::trim($v);
            if (! preg_match('/^\d{6}$/D', $d3c) || ! preg_match(SourceHttp::NUMERIC, $value)) {
                continue;
            }
            $rows[] = ['date' => substr($d3c, 0, 4).'-'.substr($d3c, 4, 2).'-01', 'value' => $value];
        }

        return $rows;
    }

    /**
     * Lê uma variável mensal do SIDRA. `parts` permite usar tabelas diferentes por período; mês repetido em duas partes fica com o valor da última.
     *
     * @param  list<array{table: array<string, mixed>, from: string, to: string}>  $parts
     * @return array{rows: list<array{date: string, value: string}>, requestUrl: string, payloadSha256: string, sourceRef: string}
     */
    public static function fetchSidra(array $parts, string $sourceRef): array
    {
        $byDate = [];
        $bodies = [];
        $requestUrl = '';
        foreach ($parts as $part) {
            if (strcmp($part['from'], $part['to']) > 0) {
                continue;
            }
            $url = self::sidraUrl($part['table'], $part['from'], $part['to']);
            if ($requestUrl === '') {
                $requestUrl = $url;
            }
            $response = SourceHttp::fetchText($url);
            if ($response['status'] >= 400) {
                throw new SourceRejected($url);
            }
            $bodies[] = $response['body'];
            foreach (self::parseSidra($response['body']) as $row) {
                $byDate[$row['date']] = $row;
            }
        }
        $rows = array_values($byDate);
        usort($rows, static fn ($a, $b) => strcmp($a['date'], $b['date']));

        return ['rows' => $rows, 'requestUrl' => $requestUrl, 'payloadSha256' => SourceHttp::sha256(implode("\n", $bodies)), 'sourceRef' => $sourceRef];
    }
}
