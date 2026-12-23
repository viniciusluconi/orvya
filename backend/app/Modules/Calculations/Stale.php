<?php

namespace App\Modules\Calculations;

use App\Core\Database\Db;

/** Chamado por Sync dentro da transação (stale.ts). */
final class Stale
{
    /**
     * Marca STALE os cálculos COMPUTED cujo último resultado usou `code` e cuja data de atualização é posterior a `minRevisedDate`.
     * Não mexe em `updatedAt`: ninguém editou o cálculo, e a data é a trava de quem está com a tela aberta. Um resultado
     * gravado durante a revisão sai STALE pela comparação de `seriesVersion` em CalculationsService::run.
     */
    public static function markStale(string $code, string $minRevisedDate): int
    {
        return Db::admin()->update(
            'update "DebtCalculation" c
                set "status" = \'STALE\'
              where c."status" = \'COMPUTED\'
                and c."updateDate" > ?::date
                and exists (select 1 from "DebtCalculationResult" r
                             where r."calculationId" = c."id"
                               and (r."indexVersions" -> ?::text) is not null
                               and r."computedAt" = (select max(r2."computedAt") from "DebtCalculationResult" r2
                                                      where r2."calculationId" = c."id"))',
            [$minRevisedDate, $code],
        );
    }
}
