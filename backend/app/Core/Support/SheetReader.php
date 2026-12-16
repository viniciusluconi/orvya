<?php

namespace App\Core\Support;

use App\Core\Errors\Errors;
use App\Core\Http\UploadFile;
use Normalizer;
use PhpOffice\PhpSpreadsheet\Cell\Coordinate;
use PhpOffice\PhpSpreadsheet\IOFactory;
use PhpOffice\PhpSpreadsheet\Reader\IReadFilter;
use Throwable;

/**
 * Planilhas de importação (contatos, processos): CSV (separador `;` ou `,`, UTF-8 ou Latin-1, campos entre aspas com
 * quebra de linha) e XLSX (primeira aba). Devolve o cabeçalho e as linhas com o número da linha no arquivo, para o
 * relatório de erros e a reimportação só das linhas rejeitadas.
 */
final class SheetReader
{
    public const MAX_ROWS = 5000;

    /** Colunas lidas da planilha: o bastante para qualquer cadastro, sem ler a aba inteira. */
    public const MAX_COLUMNS = 60;

    /** @return array{header: list<string>, rows: list<array{line: int, cells: list<string>}>, format: string} */
    public static function read(?UploadFile $file, string $what = 'registros'): array
    {
        if (! $file) {
            throw Errors::field('file', 'Selecione a planilha (.csv ou .xlsx).');
        }
        $xlsx = str_ends_with(mb_strtolower($file->originalname), '.xlsx') || str_starts_with($file->buffer, "PK\x03\x04");
        $lines = $xlsx ? self::xlsx($file->buffer) : self::csv($file->buffer);
        $lines = array_values(array_filter($lines, static fn ($l) => implode('', $l['cells']) !== ''));
        if (count($lines) < 2) {
            throw Errors::field('file', 'A planilha está vazia.');
        }
        if (count($lines) > self::MAX_ROWS + 1) {
            throw Errors::field('file', 'Importe no máximo '.number_format(self::MAX_ROWS, 0, ',', '.')." $what por vez.");
        }
        $header = array_map(static fn ($h) => Js::trim($h), $lines[0]['cells']);

        return ['header' => $header, 'rows' => array_slice($lines, 1), 'format' => $xlsx ? 'xlsx' : 'csv'];
    }

    /** Cabeçalho comparável: minúsculas, sem acento, espaços e hífens como `_`. */
    public static function norm(string $s): string
    {
        $plain = Js::trim(mb_strtolower((string) preg_replace('/[\x{0300}-\x{036f}]/u', '', (string) Normalizer::normalize($s, Normalizer::FORM_D))));

        return (string) preg_replace('/[\s\-\/]+/', '_', $plain);
    }

    /**
     * Coluna de cada campo: o mapeamento escolhido na tela (campo → índice da coluna) ou, sem ele, o cabeçalho que bate
     * com um dos nomes aceitos do campo.
     *
     * @param  list<string>  $header
     * @param  array<string, list<string>>  $aliases  campo → nomes de cabeçalho aceitos
     * @param  array<string, mixed>|null  $mapping
     * @return array<string, int>
     */
    public static function columns(array $header, array $aliases, ?array $mapping): array
    {
        $out = [];
        if ($mapping !== null) {
            foreach ($aliases as $field => $_) {
                $index = $mapping[$field] ?? null;
                if (is_int($index) || (is_string($index) && ctype_digit($index))) {
                    $index = (int) $index;
                    if ($index >= 0 && $index < count($header)) {
                        $out[$field] = $index;
                    }
                }
            }

            return $out;
        }
        $normalized = array_map([self::class, 'norm'], $header);
        foreach ($aliases as $field => $names) {
            foreach ($names as $name) {
                $index = array_search(self::norm($name), $normalized, true);
                if ($index !== false) {
                    $out[$field] = $index;
                    break;
                }
            }
        }

        return $out;
    }

    /**
     * Linhas de volta em CSV (com o cabeçalho), para corrigir e reenviar só as rejeitadas.
     *
     * @param  list<string>  $header
     * @param  list<list<string>>  $rows
     */
    public static function toCsv(array $header, array $rows): string
    {
        // Vírgula também vai entre aspas: o separador volta a ser reconhecido como `;` na reimportação.
        $line = static fn (array $cells) => implode(';', array_map(static fn ($c) => preg_match('/[;,"\r\n]/', (string) $c) ? '"'.str_replace('"', '""', (string) $c).'"' : (string) $c, $cells));

        return implode("\n", [$line($header), ...array_map($line, $rows)])."\n";
    }

    /** @return list<array{line: int, cells: list<string>}> */
    private static function xlsx(string $buffer): array
    {
        $path = tempnam(sys_get_temp_dir(), 'imp');
        file_put_contents($path, $buffer);
        // Célula além do limite não é lida, mas marca a planilha: dados depois de uma linha vazia não somem calados.
        $filter = new class(self::MAX_ROWS + 1, self::MAX_COLUMNS) implements IReadFilter
        {
            public bool $beyond = false;

            public function __construct(private int $rows, private int $columns) {}

            public function readCell(string $columnAddress, int $row, string $worksheetName = ''): bool
            {
                if ($row > $this->rows) {
                    $this->beyond = true;

                    return false;
                }

                return Coordinate::columnIndexFromString($columnAddress) <= $this->columns;
            }
        };
        try {
            $reader = IOFactory::createReader('Xlsx');
            $reader->setReadDataOnly(false);
            // Só a primeira aba, e só até uma linha além do limite e a coluna 60: arquivo pequeno com milhares de
            // células (ou outras abas grandes) não estoura a memória antes da validação.
            $first = $reader->listWorksheetNames($path)[0] ?? null;
            if ($first !== null) {
                $reader->setLoadSheetsOnly([$first]);
            }
            $reader->setReadFilter($filter);
            $sheet = $reader->load($path)->getSheet(0);
        } catch (Throwable) {
            throw Errors::field('file', 'Não foi possível ler a planilha. Salve como .xlsx ou .csv e tente de novo.');
        } finally {
            @unlink($path);
        }
        $lastRow = $sheet->getHighestDataRow();
        if ($filter->beyond || $lastRow > self::MAX_ROWS + 1) {
            throw Errors::field('file', 'Importe no máximo '.number_format(self::MAX_ROWS, 0, ',', '.').' registros por vez.');
        }
        $lastColumn = min(Coordinate::columnIndexFromString($sheet->getHighestDataColumn()), self::MAX_COLUMNS);
        $out = [];
        for ($r = 1; $r <= $lastRow; $r++) {
            $cells = [];
            for ($c = 1; $c <= $lastColumn; $c++) {
                $cells[] = Js::trim((string) $sheet->getCell([$c, $r])->getFormattedValue());
            }
            $out[] = ['line' => $r, 'cells' => $cells];
        }

        return $out;
    }

    /** @return list<array{line: int, cells: list<string>}> */
    private static function csv(string $buffer): array
    {
        $text = $buffer;
        if (! mb_check_encoding($text, 'UTF-8') || str_contains($text, "\u{FFFD}")) {
            $text = mb_convert_encoding($buffer, 'UTF-8', 'ISO-8859-1');
        }
        $text = (string) preg_replace('/^\x{FEFF}/u', '', $text);
        // Uma linha física dentro de aspas faz parte do campo, não de outro registro.
        $records = [];
        $record = '';
        $quoted = false;
        $physicalLine = 1;
        $recordLine = 1;
        $finish = static function () use (&$record, &$records, &$recordLine) {
            if (Js::trim($record) !== '') {
                if (count($records) > self::MAX_ROWS + 1) {
                    throw Errors::field('file', 'Importe no máximo '.number_format(self::MAX_ROWS, 0, ',', '.').' registros por vez.');
                }
                $records[] = ['value' => $record, 'line' => $recordLine];
            }
            $record = '';
        };
        $length = strlen($text);
        for ($i = 0; $i < $length; $i++) {
            $ch = $text[$i];
            if ($ch === '"') {
                $record .= $ch;
                if ($quoted && ($text[$i + 1] ?? '') === '"') {
                    $record .= '"';
                    $i++;
                } else {
                    $quoted = ! $quoted;
                }
            } elseif ($ch === "\n" || $ch === "\r") {
                if ($ch === "\r" && ($text[$i + 1] ?? '') === "\n") {
                    $i++;
                }
                if ($quoted) {
                    $record .= "\n";
                } else {
                    $finish();
                }
                $physicalLine++;
                if (! $quoted) {
                    $recordLine = $physicalLine;
                }
            } else {
                $record .= $ch;
            }
        }
        if ($quoted) {
            throw Errors::field('file', "Campo entre aspas não foi fechado (linha $recordLine).");
        }
        $finish();
        if ($records === []) {
            return [];
        }
        $first = $records[0]['value'];
        // Conta só o que está fora das aspas ("Nome, completo" não é separador); no empate, `;` (o padrão no Brasil).
        $sep = self::countOutsideQuotes($first, ',') > self::countOutsideQuotes($first, ';') ? ',' : ';';

        return array_map(static fn ($r) => ['line' => $r['line'], 'cells' => self::split($r['value'], $sep)], $records);
    }

    private static function countOutsideQuotes(string $line, string $char): int
    {
        $count = 0;
        $inQuotes = false;
        $n = strlen($line);
        for ($i = 0; $i < $n; $i++) {
            if ($line[$i] === '"') {
                $inQuotes = ! $inQuotes;
            } elseif (! $inQuotes && $line[$i] === $char) {
                $count++;
            }
        }

        return $count;
    }

    /** @return list<string> */
    private static function split(string $line, string $sep): array
    {
        $out = [];
        $cur = '';
        $inQuotes = false;
        $n = strlen($line);
        for ($i = 0; $i < $n; $i++) {
            $ch = $line[$i];
            if ($inQuotes) {
                if ($ch === '"' && ($line[$i + 1] ?? '') === '"') {
                    $cur .= '"';
                    $i++;
                } elseif ($ch === '"') {
                    $inQuotes = false;
                } else {
                    $cur .= $ch;
                }
            } elseif ($ch === '"') {
                $inQuotes = true;
            } elseif ($ch === $sep) {
                $out[] = Js::trim($cur);
                $cur = '';
            } else {
                $cur .= $ch;
            }
        }
        $out[] = Js::trim($cur);

        return $out;
    }
}
