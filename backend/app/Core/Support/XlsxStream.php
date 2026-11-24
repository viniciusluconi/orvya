<?php

namespace App\Core\Support;

use DateTimeInterface;
use Illuminate\Support\Carbon;
use PhpOffice\PhpSpreadsheet\Shared\Date as ExcelDate;
use RuntimeException;
use ZipArchive;

/**
 * Planilha XLSX gravada linha a linha num arquivo temporário (§10.7 da revisão funcional): o PhpSpreadsheet mantinha a
 * planilha inteira em objetos e a exportação de 20.000 contatos chegava perto do `memory_limit` do PHP-FPM. Mesmo
 * resultado do `Reports::buildXlsx` anterior: cabeçalho em negrito, larguras por coluna, texto sempre como texto (nunca
 * fórmula), números como número e datas como data do Excel com formato pt-BR.
 */
final class XlsxStream
{
    /** Índices em `styles.xml`: 0 padrão, 1 cabeçalho, 2 data, 3 data e hora, 4 moeda. */
    private const STYLE_OF = ['date' => 2, 'datetime' => 3, 'money' => 4];

    /**
     * @param  list<array{header: string, key: string, width?: int|float, type?: string}>  $columns
     * @param  iterable<array<string, mixed>>  $rows
     */
    public static function build(string $sheetName, array $columns, iterable $rows, string $creator = 'Orvya'): string
    {
        $sheetPath = tempnam(sys_get_temp_dir(), 'xlsx-sheet');
        $zipPath = tempnam(sys_get_temp_dir(), 'xlsx');
        try {
            $out = fopen($sheetPath, 'wb');
            if ($out === false) {
                throw new RuntimeException('Não foi possível criar a planilha temporária.');
            }
            fwrite($out, '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'."\n".'<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><cols>');
            foreach ($columns as $i => $column) {
                $width = (float) ($column['width'] ?? 22);
                fwrite($out, sprintf('<col min="%d" max="%d" width="%s" customWidth="1"/>', $i + 1, $i + 1, self::num($width)));
            }
            fwrite($out, '</cols><sheetData>');
            $letters = array_map(static fn (int $i) => self::letter($i + 1), array_keys($columns));
            // Tabela de strings compartilhadas, como o PhpSpreadsheet gravava: leitores por biblioteca recebem texto simples.
            $strings = [];
            $text = static function (string $ref, string $value, int $style) use (&$strings): string {
                $value = self::clean($value);
                $index = $strings[$value] ??= count($strings);

                return sprintf('<c r="%s" t="s"%s><v>%d</v></c>', $ref, $style ? " s=\"$style\"" : '', $index);
            };
            $cells = '';
            foreach ($columns as $i => $column) {
                $cells .= $text($letters[$i].'1', (string) $column['header'], 1);
            }
            fwrite($out, '<row r="1">'.$cells.'</row>');
            $r = 1;
            foreach ($rows as $row) {
                $r++;
                $cells = '';
                foreach ($columns as $i => $column) {
                    $ref = $letters[$i].$r;
                    $value = $row[$column['key']] ?? null;
                    $type = $column['type'] ?? 'text';
                    $style = self::STYLE_OF[$type] ?? 0;
                    if ($value === null) {
                        $cells .= $text($ref, '', $style);
                    } elseif ($type === 'money' || $type === 'number') {
                        $cells .= sprintf('<c r="%s"%s><v>%s</v></c>', $ref, $style ? " s=\"$style\"" : '', self::num((float) Js::number($value)));
                    } elseif ($type === 'date' || $type === 'datetime') {
                        $date = $value instanceof DateTimeInterface ? $value : Carbon::parse((string) $value);
                        $cells .= sprintf('<c r="%s" s="%d"><v>%s</v></c>', $ref, $style, self::num((float) ExcelDate::dateTimeToExcel($date)));
                    } else {
                        $cells .= $text($ref, (string) $value, $style);
                    }
                }
                fwrite($out, '<row r="'.$r.'">'.$cells.'</row>');
            }
            fwrite($out, '</sheetData><pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/></worksheet>');
            fclose($out);

            $zip = new ZipArchive;
            if ($zip->open($zipPath, ZipArchive::OVERWRITE) !== true) {
                throw new RuntimeException('Não foi possível montar a planilha.');
            }
            $zip->addFromString('[Content_Types].xml', self::contentTypes());
            $zip->addFromString('_rels/.rels', self::rootRels());
            $zip->addFromString('docProps/core.xml', self::core($creator));
            $zip->addFromString('docProps/app.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'."\n".'<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Orvya</Application></Properties>');
            $zip->addFromString('xl/workbook.xml', self::workbook($sheetName));
            $zip->addFromString('xl/_rels/workbook.xml.rels', self::workbookRels());
            $zip->addFromString('xl/styles.xml', self::styles());
            $zip->addFile($sheetPath, 'xl/worksheets/sheet1.xml');
            $zip->addFromString('xl/sharedStrings.xml', self::sharedStrings($strings));
            if (! $zip->close()) {
                throw new RuntimeException('Não foi possível gravar a planilha.');
            }

            return (string) file_get_contents($zipPath);
        } finally {
            @unlink($sheetPath);
            @unlink($zipPath);
        }
    }

    /** Nome de aba válido no Excel (mesma limpeza do gerador anterior). */
    public static function sheetName(string $name): string
    {
        $clean = mb_substr(str_replace(['*', ':', '/', '\\', '?', '[', ']'], ' ', $name), 0, 31);

        return $clean === '' ? 'Planilha' : $clean;
    }

    private static function letter(int $index): string
    {
        $letter = '';
        while ($index > 0) {
            $mod = ($index - 1) % 26;
            $letter = chr(65 + $mod).$letter;
            $index = intdiv($index - 1, 26);
        }

        return $letter;
    }

    /** Remove o que não é válido em XML 1.0 (caracteres de controle e UTF-8 inválido; o PhpSpreadsheet também os descartava). */
    private static function clean(string $value): string
    {
        return (string) preg_replace('/[^\x{9}\x{A}\x{D}\x{20}-\x{D7FF}\x{E000}-\x{FFFD}\x{10000}-\x{10FFFF}]/u', '', mb_convert_encoding($value, 'UTF-8', 'UTF-8'));
    }

    private static function xml(string $value): string
    {
        return htmlspecialchars(self::clean($value), ENT_XML1 | ENT_QUOTES, 'UTF-8');
    }

    /** Texto vai para a tabela de strings: nunca é interpretado como fórmula, número ou data. @param array<string, int> $strings */
    private static function sharedStrings(array $strings): string
    {
        $out = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'."\n".'<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="'.count($strings).'" uniqueCount="'.count($strings).'">';
        foreach (array_keys($strings) as $value) {
            $out .= '<si><t xml:space="preserve">'.htmlspecialchars((string) $value, ENT_XML1 | ENT_QUOTES, 'UTF-8').'</t></si>';
        }

        return $out.'</sst>';
    }

    private static function num(float $value): string
    {
        if (! is_finite($value)) {
            return '0';
        }
        $text = rtrim(rtrim(sprintf('%.15F', $value), '0'), '.');

        return $text === '-0' || $text === '' ? '0' : $text;
    }

    private static function contentTypes(): string
    {
        return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'."\n".'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            .'<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
            .'<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
            .'<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
            .'<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>'
            .'<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
            .'<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>'
            .'<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>';
    }

    private static function rootRels(): string
    {
        return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'."\n".'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            .'<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
            .'<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>'
            .'<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>';
    }

    private static function core(string $creator): string
    {
        $now = gmdate('Y-m-d\TH:i:s\Z');

        return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'."\n".'<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
            .'<dc:creator>'.self::xml($creator).'</dc:creator><cp:lastModifiedBy>'.self::xml($creator).'</cp:lastModifiedBy>'
            .'<dcterms:created xsi:type="dcterms:W3CDTF">'.$now.'</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">'.$now.'</dcterms:modified></cp:coreProperties>';
    }

    private static function workbook(string $sheetName): string
    {
        return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'."\n".'<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
            .'<sheets><sheet name="'.self::xml(self::sheetName($sheetName)).'" sheetId="1" r:id="rId1"/></sheets></workbook>';
    }

    private static function workbookRels(): string
    {
        return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'."\n".'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            .'<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
            .'<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
            .'<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>';
    }

    private static function styles(): string
    {
        return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'."\n".'<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
            .'<numFmts count="3"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/><numFmt numFmtId="165" formatCode="dd/mm/yyyy hh:mm"/><numFmt numFmtId="166" formatCode="&quot;R$&quot; #,##0.00"/></numFmts>'
            .'<fonts count="2"><font><sz val="11"/><name val="Akzidenz-Grotesk BE"/></font><font><b/><sz val="11"/><name val="Akzidenz-Grotesk BE"/></font></fonts>'
            .'<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>'
            .'<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
            .'<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
            .'<cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
            .'<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>'
            .'<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'
            .'<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'
            .'<xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>'
            .'<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
    }
}
