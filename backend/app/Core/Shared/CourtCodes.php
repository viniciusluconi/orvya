<?php

namespace App\Core\Shared;

use Normalizer;

/**
 * Sigla do tribunal num formato único, em todos os lugares: "TJPR", "TJSC", "STJ", "TRF-4", "TRT-9". Os tribunais
 * numerados por região (TRF e TRT) levam hífen antes do número; os demais ficam com as letras juntas.
 *
 * Lê a sigla de qualquer origem: catálogo, motor de busca ("TRF4", "trf 4", "PUBLIC-COURTS:TJPR_PROJUDI", "TJPR-G2") e
 * nome por extenso ("Tribunal Regional Federal da 4ª Região", "Tribunal de Justiça do Paraná", "Tribunal de Justiça - PR"),
 * inteiro ou começado pela sigla ("TRF 4ª Região", "TJ do Paraná").
 * Sigla não reconhecida fica com as letras e números em caixa alta; nome por extenso não reconhecido fica como veio.
 * Aplicar de novo não muda nada.
 *
 * As fontes escrevem três siglas de outro jeito: sem hífen ("TRF4"), "TJDFT" para o TJDF e "TRE-PR" para o TREPR.
 * `external` converte na saída e `catalog`, na volta.
 */
final class CourtCodes
{
    private const STATES = [
        'acre' => 'AC', 'alagoas' => 'AL', 'amapa' => 'AP', 'amazonas' => 'AM', 'bahia' => 'BA', 'ceara' => 'CE',
        'distrito federal e territorios' => 'DF', 'distrito federal e dos territorios' => 'DF', 'distrito federal' => 'DF', 'espirito santo' => 'ES', 'goias' => 'GO',
        'maranhao' => 'MA', 'mato grosso do sul' => 'MS', 'mato grosso' => 'MT', 'minas gerais' => 'MG', 'para' => 'PA',
        'paraiba' => 'PB', 'parana' => 'PR', 'pernambuco' => 'PE', 'piaui' => 'PI', 'rio de janeiro' => 'RJ',
        'rio grande do norte' => 'RN', 'rio grande do sul' => 'RS', 'rondonia' => 'RO', 'roraima' => 'RR',
        'santa catarina' => 'SC', 'sao paulo' => 'SP', 'sergipe' => 'SE', 'tocantins' => 'TO',
    ];

    private const UFS = [
        'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS',
        'RO', 'RR', 'SC', 'SP', 'SE', 'TO',
    ];

    public static function normalize(?string $value): ?string
    {
        $text = trim((string) $value);
        if ($text === '') {
            return null;
        }

        return self::fromName($text) ?? self::fromAcronym($text);
    }

    /** Sigla das fontes na forma do catálogo: "TJDFT" → "TJDF". */
    public static function catalog(string $code): string
    {
        return $code === 'TJDFT' ? 'TJDF' : $code;
    }

    /** Sigla como as fontes recebem: "TRF-4" → "TRF4", "TJDF" → "TJDFT", "TREPR" → "TRE-PR". */
    public static function external(?string $value): ?string
    {
        $code = self::normalize($value);

        return match (true) {
            $code === null => null,
            $code === 'TJDF' => 'TJDFT',
            default => (string) preg_replace(['/^(TRF|TRT)-(\d+)$/D', '/^TRE([A-Z]{2})$/D'], ['$1$2', 'TRE-$1'], $code),
        };
    }

    private static function fromAcronym(string $text): ?string
    {
        // Sigla não tem letra acentuada: "2ª Seção" é um nome e perderia letras.
        if (preg_match('/[^\x00-\x7F]/', str_replace(['ª', 'º', '°'], '', $text))) {
            return (string) preg_replace('/\s+/u', ' ', $text);
        }
        $upper = mb_strtoupper($text, 'UTF-8');
        $upper = (string) preg_replace('/^PUBLIC-COURTS:/D', '', $upper);
        // Sufixo do conector ou do grau consultado: "TJPR_PROJUDI", "TRT9-PJE", "TJPR-G2".
        $upper = (string) preg_replace('/(?:[_\-\s](?:PJE|EPROC|PROJUDI|ESAJ|SAJ|G1|G2|1G|2G))+$/D', '', $upper);
        $code = (string) preg_replace('/[^A-Z0-9]/', '', $upper);
        if ($code === '') {
            return null;
        }
        // Nome por extenso que não é de tribunal conhecido ("Turma Recursal de Cascavel"): fica como veio.
        if (strlen($code) > 10) {
            return (string) preg_replace('/\s+/u', ' ', $text);
        }
        if (preg_match('/^(TRF|TRT)0*([1-9]\d?)$/D', $code, $m)) {
            return "{$m[1]}-{$m[2]}";
        }

        return self::catalog($code);
    }

    private static function fromName(string $text): ?string
    {
        $key = self::key($text);
        if (preg_match('/^(?:tribunal regional (?:(federal)|do trabalho)|(trf)|trt) (?:da )?0?([1-9]\d?)a?(?: regiao)?$/D', $key, $m, PREG_UNMATCHED_AS_NULL)) {
            return ($m[1] !== null || $m[2] !== null ? 'TRF' : 'TRT').'-'.((int) $m[3]);
        }
        if (preg_match('/^(tribunal de justica|tj|tribunal regional eleitoral|tre) (militar )?(?:do estado )?(?:d[aeo] |- )?(.+)$/D', $key, $m)) {
            $place = trim($m[3]);
            $uf = self::STATES[$place] ?? (in_array(strtoupper($place), self::UFS, true) ? strtoupper($place) : null);
            if ($uf !== null) {
                return (str_contains($m[1], 'eleitoral') || $m[1] === 'tre' ? 'TRE' : ($m[2] !== '' ? 'TJM' : 'TJ')).$uf;
            }
        }

        return null;
    }

    /** Minúsculas sem acentos, sem "ª"/"º" e com espaços simples: "Tribunal Regional Federal da 4ª Região" → "... da 4 regiao". */
    private static function key(string $text): string
    {
        $decomposed = Normalizer::normalize(str_replace(['ª', 'º', '°'], '', $text), Normalizer::FORM_D);
        $plain = (string) preg_replace('/\p{Mn}/u', '', $decomposed === false ? $text : $decomposed);

        return trim((string) preg_replace('/\s+/u', ' ', mb_strtolower($plain, 'UTF-8')));
    }
}
