<?php

namespace App\Modules\Calculations;

use App\Core\Database\Db;
use App\Core\Shared\Calc\Engine\InMemoryProvider;
use Closure;

/** Carrega em memória as séries de um cálculo (load-provider.ts). `value` e datas chegam como texto, sem conversão para número. */
final class LoadProvider
{
    /**
     * Cache por processo: code → dados da `seriesVersion` carregada (40 séries, 6 horas).
     * Sob PHP-FPM vale por processo do pool; uma série nova ou revisada muda a versão e é relida.
     */
    private static ?LruCache $cache = null;

    private static function cache(): LruCache
    {
        return self::$cache ??= new LruCache(40, 6 * 60 * 60 * 1000);
    }

    /**
     * Devolve o provedor e as versões usadas, gravadas no snapshot (`indexVersions`).
     *
     * @param  Closure(string, array<int, mixed>): list<object>  $query  consulta SQL (transação do chamador)
     * @param  list<string>  $codes
     * @return array{provider: InMemoryProvider, versions: array<string, int>}
     */
    public static function loadProvider(Closure $query, array $codes): array
    {
        $data = [];
        $versions = [];
        if ($codes === []) {
            return ['provider' => new InMemoryProvider($data), 'versions' => $versions];
        }
        // Metadados de todas as séries pedidas numa consulta só (sem consulta por série).
        $metas = $query(
            'select "code" as code, "periodicity"::text as periodicity, to_char("firstDate", \'YYYY-MM-DD\') as first_date,
                    to_char("coveredThrough", \'YYYY-MM-DD\') as covered_through, "seriesVersion" as series_version
               from "MonetaryIndex" where "code" = any(?::text[])',
            [Db::arrayParam($codes)],
        );
        $metaByCode = [];
        foreach ($metas as $meta) {
            $metaByCode[$meta->code] = $meta;
        }
        foreach ($codes as $code) {
            $meta = $metaByCode[$code] ?? null;
            if ($meta === null || $meta->covered_through === null) {
                throw new SeriesNotLoaded($code);
            }
            $version = (int) $meta->series_version;
            $cached = self::cache()->get($code);
            if ($cached !== null && $cached['version'] === $version) {
                $data[$code] = $cached['data'];
                $versions[$code] = $version;

                continue;
            }
            $rows = $query(
                'select to_char("refDate", \'YYYY-MM-DD\') as ref_date, "value" as value
                   from "MonetaryIndexValue" where "indexCode" = ? order by "refDate"',
                [$code],
            );
            $s = ['periodicity' => $meta->periodicity, 'firstDate' => $meta->first_date, 'coveredThrough' => $meta->covered_through];
            if ($meta->periodicity === 'EVENT') {
                $s['changes'] = array_map(static fn ($r) => [$r->ref_date, $r->value], $rows);
            } else {
                $values = [];
                foreach ($rows as $r) {
                    $values[$meta->periodicity === 'MONTHLY' ? substr($r->ref_date, 0, 7) : $r->ref_date] = $r->value;
                }
                $s['values'] = $values;
            }
            self::cache()->set($code, ['version' => $version, 'data' => $s]);
            $data[$code] = $s;
            $versions[$code] = $version;
        }

        return ['provider' => new InMemoryProvider($data), 'versions' => $versions];
    }
}
