<?php

namespace App\Modules\Reports;

use App\Core\Support\Reports;
use DateTimeZone;
use PhpOffice\PhpSpreadsheet\Cell\Cell;
use PhpOffice\PhpSpreadsheet\Cell\Coordinate;
use PhpOffice\PhpSpreadsheet\IOFactory;
use PhpOffice\PhpSpreadsheet\Shared\Date as ExcelDate;

/** Reutiliza os mesmos dados das exportações, respeitando datas, moeda e textos completos (report-data.ts). */
final class ReportData
{
    /**
     * Fichas a partir de uma planilha XLSX, ou de um CSV com separador `;` quando `$csv` é verdadeiro.
     *
     * @return list<array{kind: string, items: list<array{0: string, 1: string}>}>
     */
    public static function spreadsheetRecords(string $source, bool $csv = false): array
    {
        return $csv ? self::csvRecords($source) : self::xlsxRecords($source);
    }

    private static function csvRecords(string $source): array
    {
        $text = (string) preg_replace('/^\x{FEFF}/u', '', $source);
        $handle = fopen('php://memory', 'r+');
        fwrite($handle, $text);
        rewind($handle);
        $headers = null;
        $blocks = [];
        while (($row = fgetcsv($handle, null, ';', '"', '')) !== false) {
            if ($row === [null]) {
                continue;
            }
            if ($headers === null) {
                $headers = array_map(static fn ($h) => (string) $h, $row);

                continue;
            }
            $items = [];
            foreach ($headers as $i => $header) {
                $items[] = [$header, (string) ($row[$i] ?? '')];
            }
            $blocks[] = ['kind' => 'record', 'items' => $items];
        }
        fclose($handle);

        return $blocks;
    }

    private static function xlsxRecords(string $source): array
    {
        $file = tempnam(sys_get_temp_dir(), 'xlsx');
        file_put_contents($file, $source);
        try {
            $reader = IOFactory::createReader('Xlsx');
            $book = $reader->load($file);
        } finally {
            @unlink($file);
        }
        $sheet = $book->getSheet(0);
        if ($sheet->getHighestDataRow() < 2) {
            return [];
        }
        $columnCount = Coordinate::columnIndexFromString($sheet->getHighestDataColumn());
        $headers = [];
        for ($c = 1; $c <= $columnCount; $c++) {
            $headers[] = (string) $sheet->getCell([$c, 1])->getFormattedValue();
        }
        $blocks = [];
        foreach ($sheet->getRowIterator(2) as $row) {
            $rowIndex = $row->getRowIndex();
            $items = [];
            $hasValue = false;
            foreach ($headers as $i => $header) {
                $cell = $sheet->getCell([$i + 1, $rowIndex]);
                $value = self::cellText($cell);
                $hasValue = $hasValue || $cell->getValue() !== null;
                $items[] = [$header, $value];
            }
            if ($hasValue) {
                $blocks[] = ['kind' => 'record', 'items' => $items];
            }
        }

        return $blocks;
    }

    private static function cellText(Cell $cell): string
    {
        $value = $cell->getValue();
        $format = (string) $cell->getStyle()->getNumberFormat()->getFormatCode();
        if ((is_int($value) || is_float($value)) && ExcelDate::isDateTime($cell)) {
            $date = ExcelDate::excelToDateTimeObject($value, new DateTimeZone('UTC'));

            return preg_match('/hh/i', $format) ? Reports::fmtDateTime($date) : Reports::fmtDate($date);
        }
        if ((is_int($value) || is_float($value)) && str_contains($format, 'R$')) {
            return Reports::fmtMoney($value);
        }

        return (string) $cell->getFormattedValue();
    }
}
