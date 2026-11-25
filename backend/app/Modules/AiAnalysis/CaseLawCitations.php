<?php

namespace App\Modules\AiAnalysis;

/**
 * Citações de jurisprudência num texto (fase 3, docs/modulos/analise-ia.md): súmulas, temas, recursos e números de
 * processo, cada uma marcada como "a conferir" e com a busca no site oficial do tribunal quando ele é conhecido.
 *
 * Não confirma nada sozinha: um número no formato certo pode não existir ou não dizer o que o texto afirma. A conferência
 * é sempre do advogado, no inteiro teor.
 */
final class CaseLawCitations
{
    private const SEARCH = [
        'STF' => 'https://jurisprudencia.stf.jus.br/pages/search?base=acordaos&queryString=',
        'STJ' => 'https://scon.stj.jus.br/SCON/pesquisar.jsp?livre=',
    ];

    private const HOME = ['TST' => 'https://jurisprudencia.tst.jus.br/', 'TSE' => 'https://sjur-servicos.tse.jus.br/sjur-servicos/'];

    /** Classes de recurso e de ação com o tribunal que as julga. */
    private const CLASSES = [
        'REsp' => 'STJ', 'AREsp' => 'STJ', 'EREsp' => 'STJ', 'RMS' => 'STJ', 'CC' => 'STJ', 'EDcl no REsp' => 'STJ',
        'AgInt no AREsp' => 'STJ', 'AgInt no REsp' => 'STJ', 'AgRg no AREsp' => 'STJ', 'AgRg no REsp' => 'STJ',
        'RE' => 'STF', 'ARE' => 'STF', 'ADI' => 'STF', 'ADC' => 'STF', 'ADPF' => 'STF', 'ADO' => 'STF', 'Rcl' => 'STF', 'AI' => 'STF',
        'RR' => 'TST', 'AIRR' => 'TST', 'Ag-AIRR' => 'TST', 'RO' => null, 'HC' => null, 'RHC' => null, 'MS' => null,
    ];

    /**
     * @return list<array{text: string, kind: string, court: ?string, searchUrl: ?string}>
     */
    public static function find(string $text): array
    {
        $found = [];
        $add = static function (string $match, string $kind, ?string $court) use (&$found): void {
            $match = trim((string) preg_replace('/\s+/u', ' ', $match), " \t.,;:");
            $key = mb_strtolower($match);
            if ($match === '' || isset($found[$key])) {
                return;
            }
            $url = $court !== null && isset(self::SEARCH[$court]) ? self::SEARCH[$court].rawurlencode($match) : ($court !== null ? (self::HOME[$court] ?? null) : null);
            $found[$key] = ['text' => $match, 'kind' => $kind, 'court' => $court, 'searchUrl' => $url];
        };
        $court = static function (?string $raw): ?string {
            $raw = $raw !== null ? strtoupper(trim($raw)) : '';

            return in_array($raw, ['STF', 'STJ', 'TST', 'TSE', 'TNU'], true) ? $raw : null;
        };

        if (preg_match_all('/S[úu]mula\s+Vinculante\s+(?:n[º°o.]*\s*)?\d{1,3}/iu', $text, $m)) {
            foreach ($m[0] as $hit) {
                $add($hit, 'SUMULA_VINCULANTE', 'STF');
            }
        }
        if (preg_match_all('/S[úu]mula\s+(?!Vinculante)(?:n[º°o.]*\s*)?\d{1,4}(?:\s*(?:do|da|deste|desta)\s+(?:Egr[ée]gio\s+|Colendo\s+)?(STF|STJ|TST|TSE|TNU)\b)?/iu', $text, $m, PREG_SET_ORDER)) {
            foreach ($m as $hit) {
                $add($hit[0], 'SUMULA', $court($hit[1] ?? null));
            }
        }
        if (preg_match_all('/Tema\s+(?:n[º°o.]*\s*)?\d{1,4}(?:\.\d{3})?(?:\s*(?:do|da)\s+(STF|STJ|TST)\b)?/iu', $text, $m, PREG_SET_ORDER)) {
            foreach ($m as $hit) {
                $add($hit[0], 'TEMA', $court($hit[1] ?? null));
            }
        }
        $classes = implode('|', array_map(static fn (string $c) => preg_quote($c, '/'), array_keys(self::CLASSES)));
        if (preg_match_all('/(?<![\p{L}-])('.$classes.')\s+(?:n[º°o.]*\s*)?(\d{1,3}(?:\.\d{3})*(?:\/[A-Z]{2})?)/u', $text, $m, PREG_SET_ORDER)) {
            foreach ($m as $hit) {
                if (strlen((string) preg_replace('/\D/', '', $hit[2])) < 3) {
                    continue;
                }
                $add($hit[0], 'DECISAO', self::CLASSES[$hit[1]] ?? null);
            }
        }
        if (preg_match_all('/\b\d{7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4}\b/u', $text, $m)) {
            foreach ($m[0] as $hit) {
                $add($hit, 'PROCESSO', null);
            }
        }

        return array_values($found);
    }
}
