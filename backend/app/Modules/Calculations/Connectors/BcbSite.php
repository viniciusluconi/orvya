<?php

namespace App\Modules\Calculations\Connectors;

use App\Core\Shared\Calc\Engine\Dec;
use App\Core\Shared\Calc\Engine\LocalDate;
use App\Core\Support\Js;
use RuntimeException;

/** Banco Central fora da SGS: fontes alternativas da SELIC e das metas do Copom (connectors/bcb-site.ts). */
final class BcbSite
{
    private const SELIC_URL = 'https://www3.bcb.gov.br/novoselic/rest/taxaSelicApurada/pub/search';

    private const SELIC_PAGE_SIZE = 1000;

    private const SELIC_WINDOW_MONTHS = 12;

    private const COPOM_URL = 'https://www.bcb.gov.br/api/servico/sitebcb/historicotaxasjuros';

    private static function brDate(string $d): string
    {
        return substr($d, 8, 2).'/'.substr($d, 5, 2).'/'.substr($d, 0, 4);
    }

    /** Uma página da SELIC apurada: dias úteis com `% a.d.` e o total do período. @return array{rows: list<array{date: string, value: string}>, total: int|float} */
    public static function parseSelicApurada(string $body): array
    {
        $parsed = json_decode($body, false, 512, JSON_THROW_ON_ERROR);
        if (! is_object($parsed) && ! is_array($parsed)) {
            throw new RuntimeException('Resposta inesperada da SELIC apurada.');
        }
        $object = is_object($parsed) ? $parsed : (object) [];
        $registros = $object->registros ?? null;
        $rows = [];
        foreach (is_array($registros) ? $registros : [] as $item) {
            if (! is_object($item)) {
                continue;
            }
            $dataCotacao = $item->dataCotacao ?? null;
            if (! is_string($dataCotacao)) {
                continue;
            }
            $hasDate = preg_match('/^(\d{2})\/(\d{2})\/(\d{4})$/D', Js::trim($dataCotacao), $m) === 1;
            $factor = SourceHttp::jsonDecimalText($item->fatorDiario ?? null);
            // O dia corrente vem antes da apuração com tudo zerado (`fatorDiario: 0`, `qtdOperacoes: 0`).
            $operations = $item->qtdOperacoes ?? null;
            if (! $hasDate || $factor === null || ! Dec::of($factor)->gt(1) || ((is_int($operations) || is_float($operations)) && $operations == 0)) {
                continue;
            }
            $date = "{$m[3]}-{$m[2]}-{$m[1]}";
            if (! LocalDate::isValidLocalDate($date)) {
                continue;
            }
            $rows[] = ['date' => $date, 'value' => Dec::of($factor)->sub(1)->mul(100)->toFixed()];
        }
        $total = $object->totalItems ?? null;

        return ['rows' => $rows, 'total' => is_int($total) || is_float($total) ? $total : 0];
    }

    /**
     * SELIC diária (% a.d.) dos dias úteis entre `from` e `to` (inclusive), em janelas de 1 ano.
     *
     * @return array{rows: list<array{date: string, value: string}>, requestUrl: string, payloadSha256: string, sourceRef: string}
     */
    public static function fetchSelicApurada(string $from, string $to): array
    {
        $rows = [];
        $bodies = [];
        $requestUrl = '';
        for ($start = $from; strcmp($start, $to) <= 0;) {
            $end = LocalDate::minDate(LocalDate::plusDays(LocalDate::plusMonthsClamped($start, self::SELIC_WINDOW_MONTHS), -1), $to);
            for ($page = 1; ; $page++) {
                $url = self::SELIC_URL.'?parametrosOrdenacao=%5B%5D&page='.$page.'&pageSize='.self::SELIC_PAGE_SIZE;
                if ($requestUrl === '') {
                    $requestUrl = $url;
                }
                $response = SourceHttp::fetchText($url, ['jsonBody' => ['dataInicial' => self::brDate($start), 'dataFinal' => self::brDate($end)]]);
                if ($response['status'] >= 400) {
                    throw new SourceRejected($url);
                }
                $bodies[] = $response['body'];
                $parsed = self::parseSelicApurada($response['body']);
                array_push($rows, ...$parsed['rows']);
                if ($parsed['rows'] === [] || $page * self::SELIC_PAGE_SIZE >= $parsed['total']) {
                    break;
                }
            }
            $start = LocalDate::plusDays($end, 1);
        }
        usort($rows, static fn ($a, $b) => strcmp($a['date'], $b['date']));

        return ['rows' => $rows, 'requestUrl' => $requestUrl, 'payloadSha256' => SourceHttp::sha256(implode("\n", $bodies)), 'sourceRef' => 'BCB:SELIC_APURADA'];
    }

    /**
     * Mudanças da meta SELIC na data em que a SGS 432 as grava: o dia seguinte à reunião ou, se vier antes, o início da vigência.
     * Reuniões que mantêm a meta ficam fora.
     *
     * @return list<array{date: string, value: string}>
     */
    public static function parseCopomHistory(string $body): array
    {
        $parsed = json_decode($body, false, 512, JSON_THROW_ON_ERROR);
        $items = is_object($parsed) ? ($parsed->conteudo ?? null) : null;
        if (! is_array($items)) {
            throw new RuntimeException('Resposta inesperada do histórico do Copom.');
        }
        $events = [];
        foreach ($items as $item) {
            if (! is_object($item)) {
                continue;
            }
            $reuniao = $item->DataReuniaoCopom ?? null;
            $vigencia = $item->DataInicioVigencia ?? null;
            if (! is_string($reuniao) || ! is_string($vigencia)) {
                continue;
            }
            $meeting = substr($reuniao, 0, 10);
            $start = substr($vigencia, 0, 10);
            $value = SourceHttp::jsonDecimalText($item->MetaSelic ?? null);
            if (! LocalDate::isValidLocalDate($meeting) || ! LocalDate::isValidLocalDate($start) || $value === null) {
                continue;
            }
            $events[] = ['date' => LocalDate::minDate(LocalDate::plusDays($meeting, 1), $start), 'value' => $value];
        }
        usort($events, static fn ($a, $b) => strcmp($a['date'], $b['date']));

        $out = [];
        foreach ($events as $i => $event) {
            if ($i === 0 || ! Dec::of($event['value'])->eq($events[$i - 1]['value'])) {
                $out[] = $event;
            }
        }

        return $out;
    }

    /**
     * Meta SELIC entre `from` e `to`: as mudanças do período e, em `to`, a meta vigente
     * (a SGS 432 publica todos os dias; sem essa linha, a cobertura voltaria para a data da última mudança).
     *
     * @return array{rows: list<array{date: string, value: string}>, requestUrl: string, payloadSha256: string, sourceRef: string}
     */
    public static function fetchCopomTargets(string $from, string $to): array
    {
        $response = SourceHttp::fetchText(self::COPOM_URL);
        if ($response['status'] >= 400) {
            throw new SourceRejected(self::COPOM_URL);
        }
        $events = array_values(array_filter(self::parseCopomHistory($response['body']), static fn ($e) => strcmp($e['date'], $to) <= 0));
        $current = $events === [] ? null : $events[count($events) - 1];
        $rows = array_values(array_filter($events, static fn ($e) => strcmp($e['date'], $from) >= 0));
        if ($current !== null && ($rows === [] || $rows[count($rows) - 1]['date'] !== $to)) {
            $rows[] = ['date' => $to, 'value' => $current['value']];
        }

        return ['rows' => $rows, 'requestUrl' => self::COPOM_URL, 'payloadSha256' => SourceHttp::sha256($response['body']), 'sourceRef' => 'BCB:COPOM'];
    }
}
