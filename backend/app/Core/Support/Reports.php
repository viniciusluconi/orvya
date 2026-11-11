<?php

namespace App\Core\Support;

use App\Core\Services\EngineClient;
use App\Core\Shared\Money;
use DateTimeInterface;
use Illuminate\Support\Carbon;

/** Relatórios XLSX (gravados em streaming) e PDF (mesmo gerador do original, no serviço especializado). */
final class Reports
{
    /**
     * Planilha com cabeçalho em negrito, larguras e formatos por coluna. Gravada linha a linha (`XlsxStream`): `$rows`
     * pode ser um gerador, para que a exportação não carregue todas as linhas de uma vez.
     *
     * @param  list<array{header: string, key: string, width?: int, type?: string}>  $columns
     * @param  iterable<array<string, mixed>>  $rows
     */
    public static function buildXlsx(string $sheetName, array $columns, iterable $rows): string
    {
        return XlsxStream::build($sheetName, $columns, $rows);
    }

    /** @param array{title: string, subtitle?: string, office?: string, blocks: list<array<string, mixed>>} $options */
    public static function buildPdf(array $options): string
    {
        return app(EngineClient::class)->binary('/v1/reports/pdf', $options);
    }

    /** Apresentação por fichas para a central de relatórios. @param list<array<string, mixed>> $blocks @return list<array<string, mixed>> */
    public static function recordBlocks(array $blocks): array
    {
        $out = [];
        foreach ($blocks as $block) {
            if ($block['kind'] === 'fields') {
                $out[] = ['kind' => 'record'] + $block;
                $out[count($out) - 1]['kind'] = 'record';
            } elseif ($block['kind'] === 'table') {
                foreach ($block['rows'] as $row) {
                    $items = [];
                    foreach ($block['columns'] as $i => $column) {
                        $items[] = [$column['header'], $row[$i] ?? null];
                    }
                    $out[] = ['kind' => 'record', 'items' => $items];
                }
            } else {
                $out[] = $block;
            }
        }

        return $out;
    }

    public static function fmtDate(DateTimeInterface|string|null $date): string
    {
        return $date ? Carbon::parse($date)->utc()->format('d/m/Y') : '';
    }

    public static function fmtDateTime(DateTimeInterface|string|null $date): string
    {
        return $date ? Carbon::parse($date)->setTimezone('America/Sao_Paulo')->format('d/m/Y, H:i') : '';
    }

    public static function fmtMoney(mixed $value): string
    {
        return Money::formatBRL($value ?? 0);
    }

    public static function htmlToText(?string $html): string
    {
        $text = preg_replace('/<br\s*\/?>/i', "\n", $html ?? '');
        $text = preg_replace('/<\/p>/i', "\n", $text);
        $text = preg_replace('/<[^>]+>/', '', $text);

        return trim(str_replace(['&nbsp;', '&amp;', '&lt;', '&gt;'], [' ', '&', '<', '>'], $text));
    }
}
