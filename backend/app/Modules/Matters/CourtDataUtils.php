<?php

namespace App\Modules\Matters;

use App\Core\Support\Js;
use Normalizer;

/** Funções sobre as partes devolvidas pelo provedor judicial (court-data.provider.ts). */
final class CourtDataUtils
{
    /**
     * Processo apto a cadastro na busca em lote: ao menos dois polos distintos identificados (ativo e passivo,
     * ativo e terceiro interessado ou passivo e terceiro). Só um polo (apenas ativo ou apenas passivo) não basta.
     *
     * @param  iterable<array{name?: ?string, pole?: ?string}>  $parties
     */
    public static function hasRegistrablePoles(iterable $parties): bool
    {
        $poles = [];
        foreach ($parties as $party) {
            if (Js::trim((string) ($party['name'] ?? '')) !== '') {
                $poles[$party['pole'] ?? ''] = true;
            }
        }

        return count($poles) >= 2;
    }

    private static function partyKey(array $party): string
    {
        $name = (string) Normalizer::normalize((string) $party['name'], Normalizer::FORM_D);
        $name = (string) preg_replace('/[\x{0300}-\x{036f}]/u', '', $name);

        return $party['pole'].':'.mb_strtolower(Js::trim((string) preg_replace('/[\s\x{FEFF}]+/u', ' ', $name)), 'UTF-8');
    }

    /**
     * Une as partes de várias fontes sem repetir o mesmo nome no mesmo polo.
     *
     * @param  list<array<string, mixed>>|null  ...$lists
     * @return list<array<string, mixed>>
     */
    public static function mergeCourtParties(?array ...$lists): array
    {
        $merged = [];
        foreach ($lists as $list) {
            foreach ($list ?? [] as $party) {
                if (Js::trim((string) ($party['name'] ?? '')) === '') {
                    continue;
                }
                $key = self::partyKey($party);
                if (! array_key_exists($key, $merged)) {
                    $merged[$key] = $party;
                }
            }
        }

        return array_values($merged);
    }
}
