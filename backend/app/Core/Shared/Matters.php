<?php

namespace App\Core\Shared;

use App\Core\Support\Js;
use Normalizer;

/** Ficha, polos das partes, título e juízo dos processos (packages/shared/src/matters.ts). */
final class Matters
{
    /** O primeiro nome de cada par identifica o polo ativo; o segundo, o passivo. */
    public const MATTER_ROLE_PAIRS = [
        ['Autor', 'Réu'], ['Acusante', 'Acusado'], ['Adotante', 'Adotado'], ['Agravante', 'Agravado'], ['Apelante', 'Apelado'],
        ['Comunicante', 'Comunicado'], ['Corrigente', 'Corrigido'], ['Embargante', 'Embargado'], ['Excipiente', 'Excepto'],
        ['Exequente', 'Executado'], ['Expropriante', 'Expropriado'], ['Impetrante', 'Impetrado'], ['Impugnante', 'Impugnado'],
        ['Interpelante', 'Interpelado'], ['Inventariante', 'Inventariado'], ['Noticiante', 'Noticiado'], ['Notificante', 'Notificado'],
        ['Nunciante', 'Nunciado'], ['Ofendido', 'Ofensor'], ['Opoente', 'Oposto'], ['Reclamante', 'Reclamado'], ['Recorrente', 'Recorrido'],
        ['Representante', 'Representado'], ['Requerente', 'Requerido'], ['Suscitante', 'Suscitado'],
    ];

    /** Femininos e qualificações fora dos pares padrão, com polo certo (espelho: a função SQL `matter_party_pole` e matters.ts). */
    private const OTHER_ACTIVE_ROLES = [
        'Autora', 'Ofendida', 'Querelante', 'Denunciante', 'Demandante', 'Promovente', 'Postulante', 'Arrestante', 'Alimentando', 'Alimentanda',
        'Credor', 'Credora', 'Polo Ativo',
    ];

    private const OTHER_PASSIVE_ROLES = [
        'Ré', 'Acusada', 'Adotada', 'Agravada', 'Apelada', 'Comunicada', 'Corrigida', 'Embargada', 'Excepta', 'Executada', 'Expropriada',
        'Impetrada', 'Impugnada', 'Interpelada', 'Inventariada', 'Noticiada', 'Notificada', 'Nunciada', 'Ofensora', 'Oposta', 'Reclamada',
        'Recorrida', 'Representada', 'Requerida', 'Suscitada', 'Querelado', 'Querelada', 'Denunciado', 'Denunciada', 'Demandado', 'Demandada',
        'Promovido', 'Promovida', 'Arrestado', 'Arrestada', 'Alimentante', 'Devedor', 'Devedora', 'Autoridade coatora', 'Polo Passivo',
    ];

    /** @var array{ACTIVE: array<string, true>, PASSIVE: array<string, true>}|null */
    private static ?array $poles = null;

    public static function formatMatterRecordNumber(int $value): string
    {
        return str_pad((string) $value, 4, '0', STR_PAD_LEFT);
    }

    /** Aceita ficha com ou sem zeros à esquerda e o prefixo opcional "Ficha". */
    public static function parseMatterRecordNumber(string $value): ?int
    {
        if (! preg_match('/^(?:ficha\s*(?:n[º°o.]?\s*)?)?#?\s*([0-9]{1,4})$/iuD', Js::trim($value), $match)) {
            return null;
        }
        $number = (int) $match[1];

        return $number > 0 && $number <= 9999 ? $number : null;
    }

    private static function normalizeRole(string $name): string
    {
        return mb_strtolower((string) preg_replace('/\p{Diacritic}/u', '', (string) Normalizer::normalize(Js::trim($name), Normalizer::FORM_D)), 'UTF-8');
    }

    /** @return array{ACTIVE: array<string, true>, PASSIVE: array<string, true>} */
    private static function poles(): array
    {
        if (self::$poles === null) {
            $active = [...array_column(self::MATTER_ROLE_PAIRS, 0), ...self::OTHER_ACTIVE_ROLES];
            $passive = [...array_column(self::MATTER_ROLE_PAIRS, 1), ...self::OTHER_PASSIVE_ROLES];
            self::$poles = [
                'ACTIVE' => array_fill_keys(array_map(self::normalizeRole(...), $active), true),
                'PASSIVE' => array_fill_keys(array_map(self::normalizeRole(...), $passive), true),
            ];
        }

        return self::$poles;
    }

    public static function matterPartyPole(?string $roleName): ?string
    {
        $role = self::normalizeRole($roleName ?? '');
        $poles = self::poles();

        return isset($poles['ACTIVE'][$role]) ? 'ACTIVE' : (isset($poles['PASSIVE'][$role]) ? 'PASSIVE' : null);
    }

    /**
     * Partes na ordem de cadastro. Um polo vazio não gera rótulo nem separador.
     *
     * @param  iterable<array{name?: ?string, roleName?: ?string, pole?: ?string}>  $parties
     */
    public static function formatMatterTitle(iterable $parties, string $fallback = 'Processo sem partes'): string
    {
        $named = [];
        foreach ($parties as $party) {
            if (Js::trim((string) ($party['name'] ?? '')) !== '') {
                $named[] = $party;
            }
        }
        $pole = static fn (array $party) => $party['pole'] ?? self::matterPartyPole($party['roleName'] ?? null);
        $label = static fn (array $rows) => $rows !== [] ? Js::trim($rows[0]['name']).(count($rows) > 1 ? ' e Outro' : '') : '';
        $active = $label(array_values(array_filter($named, static fn ($party) => $pole($party) === 'ACTIVE')));
        $passive = $label(array_values(array_filter($named, static fn ($party) => $pole($party) === 'PASSIVE')));
        $title = implode(' x ', array_values(array_filter([$active, $passive], static fn ($text) => $text !== '')));
        if ($title !== '') {
            return $title;
        }
        $all = $label($named);
        if ($all !== '') {
            return $all;
        }
        $trimmed = Js::trim($fallback);

        return $trimmed !== '' ? $trimmed : 'Processo sem partes';
    }

    /**
     * Palavras de um trecho do juízo, sem caixa, acentos, pontuação ou o sinal do ordinal (3º, 3°, 3ª).
     *
     * @return array<string, true>
     */
    private static function courtWords(string $value): array
    {
        $plain = mb_strtolower((string) preg_replace('/[\x{0300}-\x{036f}]/u', '', (string) Normalizer::normalize($value, Normalizer::FORM_D)), 'UTF-8');
        $plain = str_replace(['º', '°', 'ª'], '', $plain);
        $words = [];
        foreach (preg_split('/[^a-z0-9]+/', $plain) ?: [] as $word) {
            if ($word !== '') {
                $words[$word] = true;
            }
        }

        return $words;
    }

    /**
     * Remove trechos repetidos do juízo: o formulário grava o juízo completo e a captura grava depois a vara
     * em courtBranch, às vezes com outra grafia. Um trecho cujas palavras já estão todas em outro some;
     * fica o mais completo, na posição do primeiro.
     *
     * @param  iterable<string|null>  $values
     * @return list<string>
     */
    public static function dedupeCourtParts(iterable $values): array
    {
        $parts = [];
        $within = static fn (array $a, array $b) => array_diff_key($a, $b) === [];
        foreach ($values as $raw) {
            $value = $raw === null ? '' : Js::trim((string) $raw);
            if ($value === '') {
                continue;
            }
            $words = self::courtWords($value);
            foreach ($parts as $part) {
                if ($within($words, $part['words'])) {
                    continue 2;
                }
            }
            $covered = -1;
            foreach ($parts as $index => $part) {
                if ($within($part['words'], $words)) {
                    $covered = $index;
                    break;
                }
            }
            if ($covered < 0) {
                $parts[] = ['value' => $value, 'words' => $words];

                continue;
            }
            $parts[$covered] = ['value' => $value, 'words' => $words];
            for ($i = count($parts) - 1; $i > $covered; $i--) {
                if ($within($parts[$i]['words'], $words)) {
                    array_splice($parts, $i, 1);
                }
            }
        }

        return array_column($parts, 'value');
    }

    /** Combina o juízo e os campos legados sem perder dados de registros existentes. */
    public static function formatMatterCourt(mixed $matter): string
    {
        return implode(' / ', self::dedupeCourtParts([data_get($matter, 'courtDivision'), data_get($matter, 'courtBranch'), data_get($matter, 'courtForum')]));
    }
}
