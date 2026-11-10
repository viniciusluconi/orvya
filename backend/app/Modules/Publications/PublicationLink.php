<?php

namespace App\Modules\Publications;

use App\Core\Database\Db;

/** Vínculo automático entre publicações e processos (publication-link.ts). */
final class PublicationLink
{
    /**
     * Vincula as publicações sem processo ao processo do escritório com o mesmo número CNJ (só quando há exatamente um, não
     * excluído). Roda na captura, na importação e ao salvar processo com número novo, para alcançar também processos
     * cadastrados depois da publicação. Enquanto isso, a tela mostra o processo como sugestão.
     */
    public static function linkPublicationsToMatters(string $tenantId): int
    {
        return Db::admin()->update(<<<'SQL'
            UPDATE "Publication" p SET "matterId" = m.id
            FROM (
              -- Só os números das publicações ainda sem processo: sem pendências, nenhum processo é agrupado.
              SELECT "cnjNumber", min(id) AS id FROM "Matter"
              WHERE "tenantId" = ? AND "deletedAt" IS NULL AND "cnjNumber" IN (
                SELECT "cnjNumber" FROM "Publication"
                WHERE "tenantId" = ? AND "matterId" IS NULL AND status IN ('RECEIVED', 'REJECTED') AND "cnjNumber" IS NOT NULL
              )
              GROUP BY "cnjNumber" HAVING count(*) = 1
            ) m
            WHERE p."tenantId" = ? AND p."matterId" IS NULL AND p.status IN ('RECEIVED', 'REJECTED')
              AND p."cnjNumber" = m."cnjNumber"
            SQL, [$tenantId, $tenantId, $tenantId]);
    }
}
