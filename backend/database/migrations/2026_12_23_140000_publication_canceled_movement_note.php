<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Publicação cancelada no DJEN e só depois vinculada a um processo: o andamento já nasce com o registro do cancelamento.
 * Antes, a nota só entrava no andamento que existia na hora do cancelamento, e a intimação cancelada aparecia no processo
 * como válida.
 *
 * - `publication_cancel_note(data, motivo)`: a nota, vazia para a publicação não cancelada. O backend usa a mesma
 *   (PublicationCaptureAlerts) no andamento que já existe e nas atividades.
 * - `publication_sync_movements`: a da 2026_12_15_120000, com a nota no andamento que ela cria.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            CREATE OR REPLACE FUNCTION publication_cancel_note(p_at timestamp, p_reason text) RETURNS text LANGUAGE sql STABLE AS $f$
              SELECT COALESCE('<p><strong>Publicação cancelada no DJEN em ' || to_char(p_at AT TIME ZONE 'UTC' AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY') || '.</strong>'
                || COALESCE(' Motivo: ' || publication_html_escape(NULLIF(rtrim(btrim(p_reason, E' \t\r\n'), '.'), '')) || '.', '') || '</p>', '')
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
                       p."publishedAt", publication_cancel_note(p."canceledAt", p."cancelReason") || publication_movement_html(p.journal, p.content), m."responsibleId", 'publication:' || p.id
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
        SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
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

            DROP FUNCTION IF EXISTS publication_cancel_note(timestamp, text);
        SQL);
    }
};
