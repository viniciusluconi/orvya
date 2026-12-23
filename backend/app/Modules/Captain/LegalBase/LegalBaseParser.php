<?php

namespace App\Modules\Captain\LegalBase;

use Illuminate\Support\Carbon;

/**
 * Divide a base jurídica do assistente (um arquivo .md) em trechos, um por título "##".
 *
 * - O texto de cada trecho é o do arquivo, do título "##" até o próximo, sem mudança no conteúdo: só as linhas em
 *   branco e as réguas "---" do fim saem (elas separam as partes no arquivo).
 * - Títulos dentro de blocos de código (```) não contam: os exemplos de peça usam "# 1. TÍTULO" como marcação.
 * - O texto de uma parte antes do primeiro "##" (a introdução da Parte 7, por exemplo, com o cabeçalho padrão das
 *   petições) vira um trecho próprio, com o número "Parte N".
 * - O cabeçalho do arquivo (título e quadro da versão) vira o trecho "Apresentação".
 * - "(verificar)" conta também as variantes "(verificar o texto)", "(verificar a redação)" etc.
 * - Núcleo: as Partes 0 e 1, a seção 5.7 e o Anexo D, que vão em toda pergunta ({@see isCore()}).
 */
final class LegalBaseParser
{
    /** Caracteres por token medidos na versão 1 com a contagem oficial da Anthropic (115.102 tokens, 249.673 caracteres). */
    public const CHARS_PER_TOKEN = 2.17;

    public const CORE_PARTS = ['0', '1'];

    public const CORE_SECTIONS = ['5.7', 'Anexo D'];

    /**
     * @return array{label: string|null, baseDate: string|null, sections: list<array{position: int, partNumber: string, partTitle: string, number: string, title: string, content: string, verifyCount: int, isCore: bool, tokens: int}>}
     */
    public static function parse(string $markdown): array
    {
        $markdown = str_replace(["\r\n", "\r"], "\n", $markdown);
        if (str_starts_with($markdown, "\u{FEFF}")) {
            $markdown = substr($markdown, 3);
        }
        $lines = explode("\n", $markdown);
        $fence = false;
        $partNumber = 'Apresentação';
        $partTitle = 'Apresentação';
        /** @var list<array{partNumber: string, partTitle: string, number: string, title: string, lines: list<string>}> $blocks */
        $blocks = [];
        $current = ['partNumber' => $partNumber, 'partTitle' => $partTitle, 'number' => 'Apresentação', 'title' => 'Apresentação da base', 'lines' => []];
        foreach ($lines as $line) {
            if (str_starts_with($line, '```')) {
                $fence = ! $fence;
            }
            if (! $fence && preg_match('/^# (?!#)(.+)$/u', $line, $m) === 1) {
                // O título do arquivo fica no trecho "Apresentação"; cada parte depois dele fecha o que vinha antes.
                if ($blocks === [] && $current['number'] === 'Apresentação' && $current['lines'] === []) {
                    $current['lines'][] = $line;

                    continue;
                }
                $blocks[] = $current;
                [$partNumber, $partTitle] = self::part(trim($m[1]));
                $current = ['partNumber' => $partNumber, 'partTitle' => $partTitle, 'number' => self::partLabel($partNumber), 'title' => $partTitle, 'lines' => [$line]];

                continue;
            }
            if (! $fence && preg_match('/^## (?!#)(.+)$/u', $line, $m) === 1) {
                $blocks[] = $current;
                [$number, $title] = self::section(trim($m[1]));
                $current = ['partNumber' => $partNumber, 'partTitle' => $partTitle, 'number' => $number, 'title' => $title, 'lines' => [$line]];

                continue;
            }
            $current['lines'][] = $line;
        }
        $blocks[] = $current;

        $sections = [];
        foreach ($blocks as $b) {
            $content = self::trimEnd(implode("\n", $b['lines']));
            // Introdução de parte que só tem o título (as partes que começam direto num "##") não vira trecho.
            if ($content === '' || preg_match('/\A# [^\n]+\z/u', $content) === 1) {
                continue;
            }
            $sections[] = [
                'position' => count($sections) + 1,
                'partNumber' => $b['partNumber'],
                'partTitle' => $b['partTitle'],
                'number' => $b['number'],
                'title' => $b['title'],
                'content' => $content,
                'verifyCount' => self::verifyCount($content),
                'isCore' => self::isCore($b['partNumber'], $b['number']),
                'tokens' => self::tokens($content),
            ];
        }

        return ['label' => self::label($markdown), 'baseDate' => self::baseDate($markdown), 'sections' => $sections];
    }

    /** @return array{0: string, 1: string} número e título da parte ("0", "CONFIGURAÇÃO, ..."; "Anexos", "ANEXOS") */
    private static function part(string $heading): array
    {
        if (preg_match('/^PARTE\s+(\d+)\s*[—–-]\s*(.+)$/iu', $heading, $m) === 1) {
            return [$m[1], trim($m[2])];
        }
        if (preg_match('/^ANEXOS?\b/iu', $heading) === 1) {
            return ['Anexos', 'ANEXOS'];
        }

        return ['Apresentação', $heading];
    }

    private static function partLabel(string $partNumber): string
    {
        return ctype_digit($partNumber) ? 'Parte '.$partNumber : $partNumber;
    }

    /** @return array{0: string, 1: string} número e título da seção ("5.7", "Preferências ..."; "Anexo D", "Prompt ...") */
    private static function section(string $heading): array
    {
        if (preg_match('/^(\d+(?:\.[0-9A-Z]+)*)\.?\s+(.+)$/u', $heading, $m) === 1) {
            return [$m[1], trim($m[2])];
        }
        if (preg_match('/^(Anexo\s+[A-Z])\s*[—–-]\s*(.+)$/u', $heading, $m) === 1) {
            return [$m[1], trim($m[2])];
        }

        return ['', $heading];
    }

    private static function trimEnd(string $text): string
    {
        return (string) preg_replace('/(?:\s*\n---\s*)+\s*\z/u', '', rtrim($text));
    }

    public static function verifyCount(string $text): int
    {
        return preg_match_all('/\(verificar\b[^)]*\)/iu', $text);
    }

    public static function isCore(string $partNumber, string $number): bool
    {
        return in_array($partNumber, self::CORE_PARTS, true) || in_array($number, self::CORE_SECTIONS, true);
    }

    public static function tokens(string $text): int
    {
        return (int) ceil(mb_strlen($text) / self::CHARS_PER_TOKEN);
    }

    /** A versão escrita no quadro do cabeçalho ("| Versão | 1.0, de 11/12/2026 |"). */
    private static function label(string $markdown): ?string
    {
        return preg_match('/^\|\s*Vers[ãa]o\s*\|\s*([0-9][^,|]*)/miu', $markdown, $m) === 1 ? trim($m[1]) : null;
    }

    /** A data da base no quadro do cabeçalho, em AAAA-MM-DD. */
    private static function baseDate(string $markdown): ?string
    {
        if (preg_match('/^\|\s*Vers[ãa]o\s*\|[^|\n]*?(\d{2})\/(\d{2})\/(\d{4})/miu', $markdown, $m) !== 1) {
            return null;
        }
        if (! checkdate((int) $m[2], (int) $m[1], (int) $m[3])) {
            return null;
        }

        return Carbon::create((int) $m[3], (int) $m[2], (int) $m[1])?->format('Y-m-d');
    }

    /**
     * Avisos da importação: dados que parecem de pessoas (CPF, CNPJ, e-mail, telefone) não podem ir para a base
     * comum. Números zerados de exemplo ("000.000.000-00") não contam.
     *
     * @param  list<array{number: string, content: string}>  $sections
     * @return list<string>
     */
    public static function warnings(array $sections): array
    {
        $out = [];
        $patterns = [
            'CPF' => '/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/u',
            'CNPJ' => '/\b[0-9A-Z]{2}\.[0-9A-Z]{3}\.[0-9A-Z]{3}\/[0-9A-Z]{4}-\d{2}\b/u',
            'e-mail' => '/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}/u',
            'telefone' => '/\(\d{2}\)\s?9?\d{4}-\d{4}/u',
        ];
        foreach ($sections as $s) {
            foreach ($patterns as $kind => $re) {
                if (preg_match_all($re, $s['content'], $m) > 0) {
                    // Exemplo zerado ("00.000.000/0001-00") tem no máximo dois algarismos diferentes de zero.
                    $real = array_filter($m[0], static fn (string $v) => preg_match_all('/[1-9]/', $v) > 2 && ! str_contains($v, 'exemplo'));
                    if ($real !== []) {
                        $out[] = 'Possível '.$kind.' de pessoa em '.($s['number'] !== '' ? $s['number'] : 'um trecho').': '.implode(', ', array_slice(array_values($real), 0, 3)).'.';
                    }
                }
            }
        }

        return $out;
    }
}
