<?php

namespace App\Modules\Documents;

use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use Illuminate\Support\Str;
use ZipArchive;

/**
 * Documento limpo, pronto para protocolo (Partes 1.2 e 11.4 da base jurídica do Assistente): antes de gerar DOCX ou PDF
 * da peça que o Assistente escreve, o texto não pode ter pendências. O documento feito de modelo do escritório sai como
 * está; no chat, as pendências dele viram aviso.
 *
 * Bloqueiam: colchetes de pendência ([A CONFIRMAR], [PREENCHER], [CONFERIR]...), campos entre colchetes ([NOME],
 * [CPF], [DATA], [●], [ ], [COMARCA]...), variáveis `${...}` e `{{...}}`, marcadores "XX" ("mov. XX", "evento XX",
 * "XX.X"), "R$ 0,00 (zero)", parágrafos que começam com NOTA:, OBS:, OBSERVAÇÃO:, COMENTÁRIO:, PENDÊNCIA: ou ATENÇÃO:,
 * "NÃO PROTOCOLAR", "CONFERIR ANTES DO PROTOCOLO" e "MINUTA" ou "RASCUNHO" no começo de parágrafo.
 *
 * Passam: "[...]" das supressões em citação, colchetes em minúsculas ("[sic]"), o inciso XX de um artigo e o século XX.
 * A peça só sai com campos quando a pessoa pede expressamente um modelo em branco.
 *
 * {@see cleanDocx()} também limpa os metadados do .docx (título, assunto, descrição, palavras-chave e comentários do
 * Word; autor = o escritório).
 */
final class CleanDocument
{
    private const MAX = 8;

    /** Tamanho máximo de cada parte do .docx aberta na memória, já descompactada (um Word de 500 páginas fica bem abaixo). */
    private const PART_MAX_BYTES = 25 * 1024 * 1024;

    private const PENDING_WORDS = ['A CONFIRMAR', 'CONFIRMAR', 'INSERIR', 'PREENCHER', 'CONFERIR', 'COMPLETAR', 'VERIFICAR', 'INFORMAR', 'PENDENTE', 'NOTA', 'OBS', 'COMENTARIO', 'ATENCAO', 'TODO', 'REVISAR', 'AJUSTAR', 'DEFINIR'];

    private const FIELDS = ['NOME', 'CPF', 'CNPJ', 'RG', 'ENDERECO', 'DATA', 'VALOR', 'NO', 'N', 'NUMERO', 'PROCESSO', 'PARTE', '●', ''];

    /**
     * As pendências do texto, cada uma com o trecho onde aparece.
     *
     * @return list<array{trecho: string, motivo: string}>
     */
    public static function problems(string $text): array
    {
        $text = str_replace(["\r\n", "\r", "\u{00A0}"], ["\n", "\n", ' '], $text);
        $found = [];
        $add = static function (int $offset, int $length, string $reason) use ($text, &$found): void {
            if (count($found) >= self::MAX) {
                return;
            }
            $start = max(0, $offset - 25);
            $excerpt = trim((string) preg_replace('/\s+/u', ' ', substr($text, $start, $length + 50)));
            $excerpt = mb_convert_encoding($excerpt, 'UTF-8', 'UTF-8');
            foreach ($found as $f) {
                if ($f['trecho'] === $excerpt) {
                    return;
                }
            }
            $found[] = ['trecho' => ($start > 0 ? '…' : '').$excerpt.'…', 'motivo' => $reason, 'at' => $offset];
        };

        if (preg_match_all('/\[([^\[\]\n]{0,120})\]/u', $text, $m, PREG_OFFSET_CAPTURE) > 0) {
            foreach ($m[1] as $i => [$inner, $offset]) {
                $reason = self::bracketReason($inner);
                if ($reason !== null) {
                    $add((int) $m[0][$i][1], strlen($m[0][$i][0]), $reason);
                }
            }
        }
        $patterns = [
            '/\$\{[^}\n]{0,120}\}/u' => 'variável de modelo ${...}',
            '/\{\{[^}\n]{0,120}\}\}/u' => 'variável {{...}}',
            '/\b(?:movs?\.|eventos?|itens|item|fls\.|id|p[áa]g(?:ina)?\.?)\s*XX\b/iu' => 'marcador "XX" no lugar do dado real',
            '/\bXX\.X+\b/u' => 'marcador "XX.X" no lugar do dado real',
            '/R\$\s*0,00\s*\(zero\)/iu' => '"R$ 0,00 (zero)"',
            '/N[ÃA]O\s+PROTOCOLAR/iu' => 'ressalva "não protocolar"',
            '/CONFERIR\s+ANTES\s+DO\s+PROTOCOLO/iu' => 'ressalva "conferir antes do protocolo"',
            '/^[ \t>*_#-]*(?:NOTAS?\s+PARA\b|NOTAS?\s*:|OBS\.?\s*:|OBSERVA[ÇC][ÃA]O\s*:|COMENT[ÁA]RIO\s*:|PEND[ÊE]NCIA\s*:|ATEN[ÇC][ÃA]O\s*:)/imu' => 'parágrafo de nota ou observação',
            '/^[ \t>*_#-]*(?:MINUTA|RASCUNHO)\b/imu' => '"minuta" ou "rascunho" no começo do parágrafo',
        ];
        foreach ($patterns as $re => $reason) {
            if (preg_match_all($re, $text, $mm, PREG_OFFSET_CAPTURE) > 0) {
                foreach ($mm[0] as [$hit, $offset]) {
                    $add((int) $offset, strlen($hit), $reason);
                }
            }
        }
        // "XX" sozinho: marcador, salvo o inciso XX de um artigo ("art. 5º, XX") e o século XX.
        if (preg_match_all('/(?<![A-Za-z0-9])XX(?![A-Za-z0-9.])/u', $text, $mm, PREG_OFFSET_CAPTURE) > 0) {
            foreach ($mm[0] as [$hit, $offset]) {
                $before = substr($text, max(0, (int) $offset - 40), min(40, (int) $offset));
                if (preg_match('/(?:art\.?\s*\d+[ºo°]?(?:-[A-Z])?,(?:\s*[IVXLC]+,)*\s*|incisos?\s+(?:[IVXLC]+\s*(?:,|e|a)\s*)*|s[ée]culo\s+)$/iu', $before) === 1) {
                    continue;
                }
                $add((int) $offset, 2, 'marcador "XX" no lugar do dado real');
            }
        }

        usort($found, static fn (array $a, array $b) => $a['at'] <=> $b['at']);

        return array_map(static fn (array $f) => ['trecho' => $f['trecho'], 'motivo' => $f['motivo']], $found);
    }

    /** Por que um colchete bloqueia, ou null se ele pode ficar ("[...]", "[sic]", "[grifo nosso]"). */
    private static function bracketReason(string $inner): ?string
    {
        $plain = trim($inner);
        if ($plain === '' || $plain === '●' || preg_match('/^[\s_.●]*$/u', $plain) === 1 && ! str_contains($plain, '...') && ! str_contains($plain, '…')) {
            return 'campo em branco entre colchetes';
        }
        if (preg_match('/^(?:\.\.\.|…)$/u', $plain) === 1) {
            return null;
        }
        $key = Str::upper(Str::ascii($plain));
        $key = trim((string) preg_replace('/[^A-Z0-9 ]+/', ' ', $key));
        foreach (self::PENDING_WORDS as $w) {
            if (preg_match('/(?:^|\s)'.preg_quote($w, '/').'(?:\s|$)/', $key) === 1) {
                return 'colchete de pendência';
            }
        }
        if (in_array($key, self::FIELDS, true)) {
            return 'campo a preencher entre colchetes';
        }
        // Campo em caixa alta ([COMARCA], [UF], [NOME DO RÉU]): orientação de modelo, nunca vai para a peça.
        $letters = (string) preg_replace('/[^\p{L}]/u', '', $plain);
        if (mb_strlen($letters) >= 2 && mb_strtoupper($letters) === $letters) {
            return 'campo a preencher entre colchetes';
        }

        return null;
    }

    /** Texto de um HTML do editor, um parágrafo por linha. */
    public static function htmlText(string $html): string
    {
        $html = (string) preg_replace('#<(?:br|/p|/div|/li|/h[1-6]|/tr|/blockquote)\b[^>]*>#iu', "\n", $html);

        return html_entity_decode(strip_tags($html), ENT_QUOTES | ENT_HTML5, 'UTF-8');
    }

    /** Uma parte do .docx, conferindo o tamanho antes de trazê-la para a memória. */
    public static function part(ZipArchive $zip, string $name): ?string
    {
        $stat = $zip->statName($name);
        if ($stat === false) {
            return null;
        }
        if ($stat['size'] > self::PART_MAX_BYTES) {
            throw Errors::rule('DOCUMENT_TOO_LARGE', 'O texto deste arquivo Word é grande demais para ser lido.');
        }
        $data = $zip->getFromName($name);

        return is_string($data) ? $data : null;
    }

    /** Texto de um .docx, um parágrafo por linha (comentários do Word fora). */
    public static function docxText(string $bytes): string
    {
        $path = tempnam(sys_get_temp_dir(), 'docx');
        if ($path === false) {
            return '';
        }
        try {
            file_put_contents($path, $bytes);
            $zip = new ZipArchive;
            if ($zip->open($path) !== true) {
                return '';
            }
            $out = [];
            foreach (['word/document.xml', 'word/header1.xml', 'word/header2.xml', 'word/header3.xml', 'word/footer1.xml', 'word/footer2.xml', 'word/footer3.xml'] as $part) {
                $xml = self::part($zip, $part);
                if ($xml === null) {
                    continue;
                }
                $xml = (string) preg_replace('#</w:p>#', "\n", $xml);
                $xml = (string) preg_replace('#<w:(?:tab|br)\b[^>]*/>#', ' ', $xml);
                $out[] = html_entity_decode(strip_tags($xml), ENT_QUOTES | ENT_XML1, 'UTF-8');
            }
            $zip->close();

            return implode("\n", $out);
        } finally {
            @unlink($path);
        }
    }

    /** Lança o erro da geração com as pendências (até 8, com o trecho de cada uma). */
    public static function assertClean(string $text, string $what = 'O documento'): void
    {
        $problems = self::problems($text);
        if ($problems === []) {
            return;
        }
        throw self::error($problems, $what);
    }

    /** @param list<array{trecho: string, motivo: string}> $problems */
    public static function error(array $problems, string $what = 'O documento'): AppError
    {
        $lines = array_map(static fn (array $p) => '• '.$p['motivo'].': '.$p['trecho'], $problems);

        return Errors::rule('DOCUMENT_NOT_CLEAN', $what.' tem pendências e não foi gerado. Corrija o texto (ou peça os dados ao Assistente) e gere de novo:'."\n".implode("\n", $lines), ['problems' => $problems]);
    }

    /**
     * Metadados limpos no .docx: título, assunto, descrição, palavras-chave e categoria vazios; autor e "modificado
     * por" = o escritório; comentários do Word removidos. Arquivo que não abre volta como veio.
     */
    public static function cleanDocx(string $bytes, string $author): string
    {
        $path = tempnam(sys_get_temp_dir(), 'docx');
        if ($path === false) {
            return $bytes;
        }
        try {
            file_put_contents($path, $bytes);
            $zip = new ZipArchive;
            if ($zip->open($path) !== true) {
                return $bytes;
            }
            $author = htmlspecialchars(mb_substr(trim($author), 0, 200), ENT_XML1 | ENT_QUOTES, 'UTF-8');
            $core = self::part($zip, 'docProps/core.xml');
            if (is_string($core)) {
                foreach (['dc:title', 'dc:subject', 'dc:description', 'cp:keywords', 'cp:category', 'cp:contentStatus'] as $tag) {
                    $core = (string) preg_replace('#<'.$tag.'(\s[^>]*)?>[\s\S]*?</'.$tag.'>|<'.$tag.'(\s[^>]*)?/>#', '', $core);
                }
                foreach (['dc:creator', 'cp:lastModifiedBy'] as $tag) {
                    $core = (string) preg_replace('#<'.$tag.'(\s[^>]*)?>[\s\S]*?</'.$tag.'>|<'.$tag.'(\s[^>]*)?/>#', '', $core);
                    $core = str_replace('</cp:coreProperties>', '<'.$tag.'>'.$author.'</'.$tag.'></cp:coreProperties>', $core);
                }
                $zip->addFromString('docProps/core.xml', $core);
            }
            $app = self::part($zip, 'docProps/app.xml');
            if (is_string($app)) {
                $app = (string) preg_replace('#<(Company|Manager)>[\s\S]*?</\1>#', '<$1>'.$author.'</$1>', $app);
                $zip->addFromString('docProps/app.xml', $app);
            }
            // Comentários do Word: as marcas no texto e o arquivo dos comentários.
            $doc = self::part($zip, 'word/document.xml');
            if (is_string($doc) && str_contains($doc, 'comment')) {
                $doc = (string) preg_replace('#<w:commentRange(?:Start|End)\b[^>]*/>#', '', $doc);
                $doc = (string) preg_replace('#<w:r\b[^>]*>(?:(?!</w:r>)[\s\S])*?<w:commentReference\b[^>]*/>(?:(?!</w:r>)[\s\S])*?</w:r>#', '', $doc);
                $doc = (string) preg_replace('#<w:commentReference\b[^>]*/>#', '', $doc);
                $zip->addFromString('word/document.xml', $doc);
            }
            foreach (['word/comments.xml', 'word/commentsExtended.xml', 'word/commentsIds.xml', 'word/commentsExtensible.xml'] as $part) {
                if ($zip->locateName($part) !== false) {
                    $zip->deleteName($part);
                }
            }
            $rels = self::part($zip, 'word/_rels/document.xml.rels');
            if (is_string($rels) && str_contains($rels, 'comments')) {
                $zip->addFromString('word/_rels/document.xml.rels', (string) preg_replace('#<Relationship\b[^>]*Target="comments[^"]*"[^>]*/>#', '', $rels));
            }
            $types = self::part($zip, '[Content_Types].xml');
            if (is_string($types) && str_contains($types, 'comments')) {
                $zip->addFromString('[Content_Types].xml', (string) preg_replace('#<Override\b[^>]*PartName="/word/comments[^"]*"[^>]*/>#', '', $types));
            }
            $zip->close();

            return (string) file_get_contents($path);
        } finally {
            @unlink($path);
        }
    }
}
