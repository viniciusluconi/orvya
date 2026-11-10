<?php

namespace App\Core\Support;

use App\Core\Services\EngineClient;
use DateTimeInterface;
use Illuminate\Support\Carbon;
use PhpOffice\PhpSpreadsheet\Cell\Coordinate;
use PhpOffice\PhpSpreadsheet\Shared\Date as ExcelDate;
use PhpOffice\PhpSpreadsheet\Spreadsheet;
use PhpOffice\PhpSpreadsheet\Writer\Xlsx;

/** Relatórios XLSX (PhpSpreadsheet) e PDF (mesmo gerador do original, no serviço especializado). */
final class Reports
{
    /**
     * @param list<array{header: string, key: string, width?: int, type?: string}> $columns
     * @param list<array<string, mixed>> $rows
     */
    public static function buildXlsx(string $sheetName, array $columns, array $rows): string
    {
        $book = new Spreadsheet;
        $book->getProperties()->setCreator('Orvya');
        $sheet = $book->getActiveSheet();
        $sheet->setTitle(mb_substr(str_replace(['*', ':', '/', '\\', '?', '[', ']'], ' ', $sheetName), 0, 31));
        foreach ($columns as $i => $column) {
            $letter = Coordinate::stringFromColumnIndex($i + 1);
            $sheet->setCellValue($letter.'1', $column['header']);
            $sheet->getColumnDimension($letter)->setWidth($column['width'] ?? 22);
        }
        $sheet->getStyle('1:1')->getFont()->setBold(true);
        foreach ($rows as $r => $row) {
            foreach ($columns as $i => $column) {
                $coordinate = Coordinate::stringFromColumnIndex($i + 1).($r + 2);
                $value = $row[$column['key']] ?? null;
                $type = $column['type'] ?? 'text';
                if ($value === null) {
                    $sheet->setCellValueExplicit($coordinate, '', \PhpOffice\PhpSpreadsheet\Cell\DataType::TYPE_STRING);
                } elseif ($type === 'money' || $type === 'number') {
                    $sheet->setCellValue($coordinate, (float) Js::number($value));
                } elseif ($type === 'date' || $type === 'datetime') {
                    $date = $value instanceof DateTimeInterface ? $value : Carbon::parse((string) $value);
                    $sheet->setCellValue($coordinate, ExcelDate::dateTimeToExcel($date));
                } else {
                    $sheet->setCellValueExplicit($coordinate, (string) $value, \PhpOffice\PhpSpreadsheet\Cell\DataType::TYPE_STRING);
                }
            }
        }
        foreach ($columns as $i => $column) {
            $format = ['money' => '"R$" #,##0.00', 'date' => 'dd/mm/yyyy', 'datetime' => 'dd/mm/yyyy hh:mm'][$column['type'] ?? ''] ?? null;
            if ($format) {
                $letter = Coordinate::stringFromColumnIndex($i + 1);
                $sheet->getStyle($letter.'2:'.$letter.max(2, count($rows) + 1))->getNumberFormat()->setFormatCode($format);
            }
        }
        ob_start();
        (new Xlsx($book))->save('php://output');

        return (string) ob_get_clean();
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
        return \App\Core\Shared\Money::formatBRL($value ?? 0);
    }

    public static function htmlToText(?string $html): string
    {
        $text = preg_replace('/<br\s*\/?>/i', "\n", $html ?? '');
        $text = preg_replace('/<\/p>/i', "\n", $text);
        $text = preg_replace('/<[^>]+>/', '', $text);

        return trim(str_replace(['&nbsp;', '&amp;', '&lt;', '&gt;'], [' ', '&', '<', '>'], $text));
    }
}
