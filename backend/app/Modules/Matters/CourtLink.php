<?php

namespace App\Modules\Matters;

use App\Core\Shared\CourtCodes;
use App\Models\Court;

/** Resultado de busca vinculado ao tribunal (court-link.ts). */
final class CourtLink
{
    /**
     * @return list<array<string, mixed>>
     */
    public static function monitorResults(mixed $value): array
    {
        if (is_array($value) && array_is_list($value)) {
            return $value;
        }

        return is_array($value) && array_key_exists('cnjNumber', $value) ? [$value] : [];
    }

    /** O catálogo pode identificar o conector, enquanto a resposta identifica o tribunal. */
    public static function courtAcronym(string $value): string
    {
        $text = (string) preg_replace('/^PUBLIC-COURTS:/D', '', mb_strtoupper($value, 'UTF-8'));
        $text = (string) preg_replace('/(?:[_\-\s](?:PJE|EPROC|PROJUDI|ESAJ|SAJ|G1|G2|1G|2G))+$/D', '', $text);

        return CourtCodes::catalog((string) preg_replace('/[^A-Z0-9]/', '', $text));
    }

    public static function resolveResultCourt(?string $code, ?string $selectedId): ?Court
    {
        $selected = $selectedId ? Court::admin()->find($selectedId) : null;
        if ($code === null || $code === '' || ($selected && self::courtAcronym($selected->code) === self::courtAcronym($code))) {
            return $selected;
        }
        $exact = Court::admin()->where('code', $code)->first();
        if ($exact) {
            return $exact;
        }
        $acronym = self::courtAcronym($code);
        $matches = Court::admin()->get()->filter(static fn (Court $court) => self::courtAcronym($court->code) === $acronym)->values();

        return $matches->count() === 1 ? $matches[0] : null;
    }
}
