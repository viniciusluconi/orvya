<?php

namespace App\Modules\Monitors\Search;

use App\Core\Support\Js;
use App\Modules\Marketing\MarketingEvents;

/**
 * Importação automática da busca de boas-vindas por OAB: o estado da pendência gravada no resultado da busca.
 */
class AutoImport
{
    /**
     * Fim da importação de boas-vindas: o marco "processos importados" do funil (uma vez por escritório, só com ao menos
     * um processo importado). Roda depois do commit; uma falha ali não afeta a importação.
     *
     * @param  list<array<string, mixed>>  $results
     */
    public static function importSettled(string $tenantId, array $results, bool $pending): void
    {
        if ($pending) {
            return;
        }
        $imported = count(array_filter($results, static fn ($i) => Js::truthy($i['importedMatterId'] ?? null)));
        if ($imported > 0) {
            MarketingEvents::imported($tenantId, $imported);
        }
    }

    public static function hasOpen(array $results): bool
    {
        foreach ($results as $item) {
            if (self::awaitsImport($item)) {
                return true;
            }
        }

        return false;
    }

    /**
     * Resultado que a importação automática ainda vai cadastrar: sem processo importado, sem erro e sem a marca `stale`
     * (busca por OAB: sem andamento conhecido há mais de dois anos, o acervo antigo que o JUS.BR lista). O parado
     * continua no resultado para importação manual.
     *
     * @param  array<string, mixed>  $item
     */
    public static function awaitsImport(array $item): bool
    {
        return ! Js::truthy($item['importedMatterId'] ?? null) && ! Js::truthy($item['importError'] ?? null) && ! Js::truthy($item['stale'] ?? null);
    }
}
