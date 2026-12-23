<?php

namespace App\Modules\Publications;

use App\Core\Errors\Errors;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use Illuminate\Support\Carbon;
use Normalizer;
use Throwable;

/** Importação de publicações: leitura de CSV e de datas (funções de publication.provider.ts). */
final class PublicationCsv
{
    private const COLS = [
        'publishedAt' => ['data', 'date', 'publishedat', 'data de publicacao', 'data publicacao', 'disponibilizacao'],
        'journal' => ['diario', 'journal', 'jornal', 'fonte', 'orgao'],
        'content' => ['conteudo', 'content', 'texto', 'publicacao', 'teor'],
        'cnjNumber' => ['cnj', 'numero', 'numero cnj', 'processo', 'cnjnumber', 'numero do processo'],
    ];

    /**
     * Parser CSV mínimo (RFC 4180): separador detectado (`;` ou `,`), aspas duplas e quebras de linha dentro de campos. Só abre
     * aspas o campo que começa com elas: no meio do texto (5") são texto, e as que ficam abertas até o fim recusam o arquivo, em
     * vez de juntar as linhas seguintes num campo só. O campo sem as aspas dobradas que começa por uma citação ("Autor" x "Réu")
     * fica com as dela. $lines recebe a linha do arquivo em que cada registro começa: o cabeçalho, as linhas em branco e as
     * quebras dentro das aspas também contam, como no editor em que a pessoa vai corrigir.
     *
     * @param-out list<int> $lines
     *
     * @return list<list<string>>
     */
    public static function parseCsv(string $text, ?array &$lines = null): array
    {
        $src = (string) preg_replace('/^\x{FEFF}/u', '', $text);
        $firstLine = preg_split('/\r?\n/', $src, 2)[0];
        $sep = substr_count($firstLine, ';') >= substr_count($firstLine, ',') ? ';' : ',';
        $rows = [];
        $row = [];
        $cur = '';
        $quoted = false;
        // Linha em que se abriram as aspas do campo atual, linha da leitura e linha em que o registro começa.
        $openedAt = null;
        // Posições no campo das aspas que o abriram e fecharam, e se elas são de uma citação no começo do texto.
        $opener = $closer = 0;
        $cited = null;
        $field = static function () use (&$cur, &$cited, &$opener, &$closer): string {
            return $cited ? substr($cur, 0, $opener).'"'.($closer === null ? substr($cur, $opener) : substr($cur, $opener, $closer - $opener).'"'.substr($cur, $closer)) : $cur;
        };
        $lines = [];
        $line = $start = 1;
        $blank = static fn (array $cells) => array_filter($cells, static fn (string $c) => Js::trim($c) !== '') === [];
        $length = strlen($src);
        for ($i = 0; $i < $length; $i++) {
            $ch = $src[$i];
            if ($quoted) {
                if ($ch === '"') {
                    if (($src[$i + 1] ?? '') === '"') {
                        $cur .= '"';
                        $i++;
                    } else {
                        $quoted = false;
                        // Seguida de mais texto, não fecha o campo: é a citação dentro dele, sem as aspas dobradas.
                        if (! in_array($src[$i + 1 + strspn($src, " \t", $i + 1)] ?? '', [$sep, "\r", "\n", ''], true)) {
                            // Fecha uma palavra ("SENTENÇA" Vistos) ou abre outra (Intimação de "Fulano").
                            $cited ??= strlen($cur) > $opener && trim(substr($cur, -1)) !== '' && preg_match('/[\s[:punct:]]/', $src[$i + 1]) === 1;
                            $cur .= '"';
                        } else {
                            $closer = strlen($cur);
                        }
                    }
                } else {
                    $cur .= $ch;
                    $line += $ch === "\n" || ($ch === "\r" && ($src[$i + 1] ?? '') !== "\n") ? 1 : 0;
                }
            } elseif ($ch === '"' && ($openedAt !== null || strspn($cur, " \t") === strlen($cur))) {
                $quoted = true;
                if ($openedAt === null) {
                    [$openedAt, $opener, $closer, $cited] = [$line, strlen($cur), null, null];
                } else {
                    $cur .= '"';
                }
            } elseif ($ch === $sep) {
                $row[] = $field();
                $cur = '';
                $openedAt = $cited = null;
            } elseif ($ch === "\n" || $ch === "\r") {
                if ($ch === "\r" && ($src[$i + 1] ?? '') === "\n") {
                    $i++;
                }
                $row[] = $field();
                if (! $blank($row)) {
                    $rows[] = $row;
                    $lines[] = $start;
                }
                $start = ++$line;
                $row = [];
                $cur = '';
                $openedAt = $cited = null;
            } else {
                $cur .= $ch;
            }
        }
        if ($quoted) {
            throw Errors::field('csv', 'Campo entre aspas não foi fechado (linha '.$openedAt.').');
        }
        $row[] = $field();
        if (! $blank($row)) {
            $rows[] = $row;
            $lines[] = $start;
        }

        return $rows;
    }

    private static function norm(string $s): string
    {
        return Js::trim(mb_strtolower((string) preg_replace('/[\x{0300}-\x{036f}]/u', '', (string) Normalizer::normalize($s, Normalizer::FORM_D)), 'UTF-8'));
    }

    /**
     * Converte linhas CSV (com cabeçalho) em itens de importação. Sem cabeçalho reconhecido: ordem data;diário;conteúdo;CNJ.
     *
     * @return list<array{publishedAt: string, journal: ?string, content: string, cnjNumber: ?string}>
     */
    public static function csvToItems(string $text): array
    {
        $rows = self::parseCsv($text);
        if ($rows === []) {
            return [];
        }
        $header = array_map(self::norm(...), $rows[0]);
        $idx = [];
        foreach (self::COLS as $key => $names) {
            $idx[$key] = -1;
            foreach ($header as $position => $name) {
                if (in_array($name, $names, true)) {
                    $idx[$key] = $position;
                    break;
                }
            }
        }
        $hasHeader = $idx['content'] >= 0 || $idx['publishedAt'] >= 0;
        $order = $hasHeader ? $idx : ['publishedAt' => 0, 'journal' => 1, 'content' => 2, 'cnjNumber' => 3];

        return array_map(static function (array $r) use ($order) {
            $journal = $order['journal'] >= 0 ? Js::trim($r[$order['journal']] ?? '') : '';
            $cnj = $order['cnjNumber'] >= 0 ? Validators::onlyDigits($r[$order['cnjNumber']] ?? '') : '';

            return [
                'publishedAt' => Js::trim($r[$order['publishedAt']] ?? ''),
                'journal' => $journal !== '' ? $journal : null,
                'content' => Js::trim($r[$order['content']] ?? ''),
                'cnjNumber' => $cnj !== '' ? $cnj : null,
            ];
        }, array_slice($rows, $hasHeader ? 1 : 0));
    }

    /** "DD/MM/AAAA" | "AAAA-MM-DD" | ISO → instante (datas puras às 12h de Brasília; a meia-noite UTC é uma data pura). */
    public static function parsePubDate(string $v): ?Carbon
    {
        $s = Js::trim($v);
        try {
            if (preg_match('/^(\d{2})\/(\d{2})\/(\d{4})$/D', $s, $m)) {
                return Carbon::parse("{$m[3]}-{$m[2]}-{$m[1]}T12:00:00-03:00")->utc();
            }
            if (preg_match('/^(\d{4}-\d{2}-\d{2})(?:T00:00(?::00(?:\.0+)?)?(?:Z|[+-]00:?00))?$/D', $s, $m)) {
                return Carbon::parse("{$m[1]}T12:00:00-03:00")->utc();
            }

            return Carbon::parse($s)->utc();
        } catch (Throwable) {
            return null;
        }
    }
}
