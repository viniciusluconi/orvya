<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Publicação vinculada a processo entra nos andamentos dele já no vínculo, e não só na conclusão; dispensar não tira
 * nem o vínculo nem o andamento. O vínculo automático alcança toda publicação não excluída sem processo (também as
 * concluídas sem vínculo), quando o escritório tem exatamente um processo com o número CNJ dela.
 *
 * - `publication_link_matters(tenant)` faz o vínculo automático e acerta os andamentos. A captura do DJEN (serviço
 *   Node) e o backend chamam a mesma função, para as duas entradas fazerem exatamente o mesmo.
 * - `publication_sync_movements(tenant, publicação?)`: um andamento por publicação vinculada, identificado por
 *   `sourceKey` = `publication:<id>`. Trocar o processo da publicação leva o andamento junto.
 * - `publication_movement_html(diário, texto)`: o mesmo HTML que a conclusão gravava (PublicationRules::stripHtml).
 * - Os andamentos já gravados pela conclusão (sem `sourceKey`) recebem a chave, pareados pela data da publicação,
 *   para não duplicar; depois, as publicações vinculadas sem andamento ganham o seu.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            CREATE INDEX IF NOT EXISTS "Movement_publication_sourceKey_idx" ON "Movement" ("tenantId", "sourceKey") WHERE source = 'PUBLICATION';

            CREATE OR REPLACE FUNCTION publication_html_escape(t text) RETURNS text LANGUAGE sql IMMUTABLE AS $f$
              SELECT replace(replace(replace(t, '&', '&amp;'), '<', '&lt;'), '>', '&gt;')
            $f$;

            CREATE OR REPLACE FUNCTION publication_movement_html(p_journal text, p_content text) RETURNS text LANGUAGE sql IMMUTABLE AS $f$
              SELECT '<p><strong>Publicação' || COALESCE(' — ' || publication_html_escape(NULLIF(p_journal, '')), '') || '</strong></p><p>'
                || regexp_replace(publication_html_escape(btrim(regexp_replace(
                     replace(replace(replace(replace(replace(replace(
                       regexp_replace(regexp_replace(regexp_replace(COALESCE(p_content, ''),
                         '<br\s*/?>', E'\n', 'gi'),
                         '</(p|div|li|h\d)>', E'\n', 'gi'),
                         '<[^>]+>', ' ', 'g'),
                     '&nbsp;', ' '), '&amp;', '&'), '&lt;', '<'), '&gt;', '>'), '&quot;', '"'), '&#39;', ''''),
                   '[ \t]+', ' ', 'g'),
                   -- Os espaços que o trim do JavaScript corta (Js::trim), inclusive o não separável.
                   E' \t\n\r\f\v\u00a0\ufeff\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000')), E'\n+', '</p><p>', 'g')
                || '</p>'
            $f$;

            CREATE OR REPLACE FUNCTION publication_sync_movements(p_tenant text, p_publication text DEFAULT NULL) RETURNS integer LANGUAGE plpgsql AS $f$
            DECLARE added integer;
            BEGIN
              -- Publicação levada a outro processo: o andamento vai junto.
              UPDATE "Movement" mv SET "matterId" = p."matterId", "responsibleId" = m."responsibleId"
                FROM "Publication" p JOIN "Matter" m ON m.id = p."matterId" AND m."tenantId" = p."tenantId"
               WHERE p."tenantId" = p_tenant AND (p_publication IS NULL OR p.id = p_publication) AND p.status <> 'EXCLUDED'
                 AND mv."tenantId" = p_tenant AND mv.source = 'PUBLICATION' AND mv."sourceKey" = 'publication:' || p.id
                 AND mv."matterId" <> p."matterId";

              WITH ins AS (
                INSERT INTO "Movement" (id, "tenantId", "matterId", source, "occurredAt", "contentHtml", "responsibleId", "sourceKey")
                SELECT 'c' || substr(md5(p.id || clock_timestamp()::text || random()::text), 1, 24), p."tenantId", p."matterId", 'PUBLICATION',
                       p."publishedAt", publication_movement_html(p.journal, p.content), m."responsibleId", 'publication:' || p.id
                  FROM "Publication" p JOIN "Matter" m ON m.id = p."matterId" AND m."tenantId" = p."tenantId" AND m."deletedAt" IS NULL
                 WHERE p."tenantId" = p_tenant AND (p_publication IS NULL OR p.id = p_publication) AND p.status <> 'EXCLUDED'
                   AND NOT EXISTS (
                     SELECT 1 FROM "Movement" mv
                      WHERE mv."tenantId" = p_tenant AND mv.source = 'PUBLICATION' AND mv."sourceKey" = 'publication:' || p.id
                   )
                ON CONFLICT ("tenantId", "matterId", "sourceKey") DO NOTHING
                RETURNING "matterId", "occurredAt"
              ), latest AS (
                SELECT "matterId", max("occurredAt") AS at FROM ins GROUP BY "matterId"
              ), bump AS (
                UPDATE "Matter" m SET "lastMovementAt" = latest.at FROM latest
                 WHERE m.id = latest."matterId" AND m."tenantId" = p_tenant AND (m."lastMovementAt" IS NULL OR m."lastMovementAt" < latest.at)
                RETURNING 1
              )
              SELECT count(*) INTO added FROM ins;

              RETURN added;
            END
            $f$;

            CREATE OR REPLACE FUNCTION publication_link_matters(p_tenant text) RETURNS integer LANGUAGE plpgsql AS $f$
            DECLARE linked integer;
            BEGIN
              UPDATE "Publication" p SET "matterId" = m.id
                FROM (
                  -- Só os números das publicações ainda sem processo: sem pendências, nenhum processo é agrupado.
                  SELECT "cnjNumber", min(id) AS id FROM "Matter"
                   WHERE "tenantId" = p_tenant AND "deletedAt" IS NULL AND "cnjNumber" IN (
                     SELECT "cnjNumber" FROM "Publication"
                      WHERE "tenantId" = p_tenant AND "matterId" IS NULL AND status <> 'EXCLUDED' AND "cnjNumber" IS NOT NULL
                   )
                   GROUP BY "cnjNumber" HAVING count(*) = 1
                ) m
               WHERE p."tenantId" = p_tenant AND p."matterId" IS NULL AND p.status <> 'EXCLUDED' AND p."cnjNumber" = m."cnjNumber";
              GET DIAGNOSTICS linked = ROW_COUNT;
              PERFORM publication_sync_movements(p_tenant);

              RETURN linked;
            END
            $f$;

            -- Andamentos já gravados pela conclusão: a chave da publicação, pareando primeiro pela data e pelo texto e,
            -- nos que sobrarem (texto da publicação mudado depois), pela data e pela ordem.
            WITH mv AS (
              SELECT id, "tenantId", "matterId", "occurredAt", "contentHtml",
                     row_number() OVER (PARTITION BY "tenantId", "matterId", "occurredAt", "contentHtml" ORDER BY "createdAt", id) AS n
                FROM "Movement" WHERE source = 'PUBLICATION' AND "sourceKey" IS NULL
            ), pb AS (
              SELECT id, "tenantId", "matterId", "publishedAt", publication_movement_html(journal, content) AS html,
                     row_number() OVER (PARTITION BY "tenantId", "matterId", "publishedAt", publication_movement_html(journal, content) ORDER BY "treatedAt", id) AS n
                FROM "Publication" WHERE status = 'ASSIGNED' AND "matterId" IS NOT NULL
            )
            UPDATE "Movement" m SET "sourceKey" = 'publication:' || pb.id
              FROM mv JOIN pb ON pb."tenantId" = mv."tenantId" AND pb."matterId" = mv."matterId" AND pb."publishedAt" = mv."occurredAt"
                             AND pb.html = mv."contentHtml" AND pb.n = mv.n
             WHERE m.id = mv.id;

            WITH mv AS (
              SELECT id, "tenantId", "matterId", "occurredAt",
                     row_number() OVER (PARTITION BY "tenantId", "matterId", "occurredAt" ORDER BY "createdAt", id) AS n
                FROM "Movement" WHERE source = 'PUBLICATION' AND "sourceKey" IS NULL
            ), pb AS (
              SELECT id, "tenantId", "matterId", "publishedAt",
                     row_number() OVER (PARTITION BY "tenantId", "matterId", "publishedAt" ORDER BY "treatedAt", id) AS n
                FROM "Publication" p WHERE status = 'ASSIGNED' AND "matterId" IS NOT NULL
                 AND NOT EXISTS (SELECT 1 FROM "Movement" x WHERE x."tenantId" = p."tenantId" AND x.source = 'PUBLICATION' AND x."sourceKey" = 'publication:' || p.id)
            )
            UPDATE "Movement" m SET "sourceKey" = 'publication:' || pb.id
              FROM mv JOIN pb ON pb."tenantId" = mv."tenantId" AND pb."matterId" = mv."matterId" AND pb."publishedAt" = mv."occurredAt" AND pb.n = mv.n
             WHERE m.id = mv.id;

            DO $d$
            DECLARE t text;
            BEGIN
              FOR t IN SELECT DISTINCT "tenantId" FROM "Publication" WHERE status <> 'EXCLUDED' AND ("matterId" IS NOT NULL OR "cnjNumber" IS NOT NULL) LOOP
                PERFORM publication_link_matters(t);
              END LOOP;
            END
            $d$;
        SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            DROP FUNCTION IF EXISTS publication_link_matters(text);
            DROP FUNCTION IF EXISTS publication_sync_movements(text, text);
            DROP FUNCTION IF EXISTS publication_movement_html(text, text);
            DROP FUNCTION IF EXISTS publication_html_escape(text);
            DROP INDEX IF EXISTS "Movement_publication_sourceKey_idx";
        SQL);
    }
};
