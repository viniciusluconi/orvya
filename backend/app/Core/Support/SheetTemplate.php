<?php

namespace App\Core\Support;

use PhpOffice\PhpSpreadsheet\Spreadsheet;
use PhpOffice\PhpSpreadsheet\Writer\Xlsx;

/** Planilha de exemplo para baixar (CSV ou XLSX), com o cabeçalho e uma linha preenchida. */
final class SheetTemplate
{
    /**
     * @param  list<string>  $header
     * @param  list<list<string>>  $rows
     */
    public static function build(string $format, array $header, array $rows): string
    {
        if ($format === 'csv') {
            // Com BOM, o Excel abre o CSV com os acentos certos.
            return "\u{FEFF}".SheetReader::toCsv($header, $rows);
        }
        $book = new Spreadsheet;
        $sheet = $book->getActiveSheet();
        $sheet->fromArray([$header, ...$rows], null, 'A1', true);
        foreach (range(1, count($header)) as $i) {
            $sheet->getColumnDimensionByColumn($i)->setAutoSize(true);
        }
        $sheet->getStyle('1:1')->getFont()->setBold(true);
        $path = tempnam(sys_get_temp_dir(), 'tpl');
        try {
            (new Xlsx($book))->save($path);

            return (string) file_get_contents($path);
        } finally {
            @unlink($path);
        }
    }
}
