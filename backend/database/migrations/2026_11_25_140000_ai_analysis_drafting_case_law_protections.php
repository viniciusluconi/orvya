<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Análise com IA, fases 2 a 4 (removida em 12/2026: docs/modulos/descontinuados.md).
 *
 * - "AiAnalysis"."options": o pedido da minuta (tipo de peça, orientações, documentos e modelo do escritório) e a
 *   pergunta da pesquisa de jurisprudência, que entram na impressão digital da entrada.
 * - Tipos novos: DRAFT (minuta do processo), DOCUMENT_REVIEW (revisão de peça) e CASE_LAW (jurisprudência pesquisada
 *   só em sites oficiais, com a fonte de cada julgado).
 * - "Contact"."aiOptOut": o cliente pediu para não usar IA nos dados dele. "Matter"."judicialSecrecy": processo em
 *   segredo de justiça. Em qualquer dos dois, a análise com IA fica desligada para o item (nascem desligados).
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            ALTER TABLE "AiAnalysis" ADD COLUMN IF NOT EXISTS "options" JSONB NOT NULL DEFAULT '{}';
            ALTER TABLE "AiAnalysis" DROP CONSTRAINT IF EXISTS "AiAnalysis_kind_check";
            ALTER TABLE "AiAnalysis" ADD CONSTRAINT "AiAnalysis_kind_check" CHECK ("kind" IN ('PUBLICATION', 'MATTER_SUMMARY', 'MOVEMENT_CLIENT', 'DOCUMENT', 'DRAFT', 'DOCUMENT_REVIEW', 'CASE_LAW'));
            ALTER TABLE "AiAnalysis" DROP CONSTRAINT IF EXISTS "AiAnalysis_subject_check";
            ALTER TABLE "AiAnalysis" ADD CONSTRAINT "AiAnalysis_subject_check" CHECK (
              ("kind" = 'PUBLICATION' AND "publicationId" IS NOT NULL)
              OR ("kind" IN ('MATTER_SUMMARY', 'DRAFT', 'CASE_LAW') AND "matterId" IS NOT NULL)
              OR ("kind" = 'MOVEMENT_CLIENT' AND "movementId" IS NOT NULL)
              OR ("kind" IN ('DOCUMENT', 'DOCUMENT_REVIEW') AND "documentId" IS NOT NULL)
            );

            ALTER TABLE "Contact" ADD COLUMN IF NOT EXISTS "aiOptOut" BOOLEAN NOT NULL DEFAULT false;
            ALTER TABLE "Matter" ADD COLUMN IF NOT EXISTS "judicialSecrecy" BOOLEAN NOT NULL DEFAULT false;
        SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            DELETE FROM "AiAnalysis" WHERE "kind" IN ('DRAFT', 'DOCUMENT_REVIEW', 'CASE_LAW');
            ALTER TABLE "AiAnalysis" DROP CONSTRAINT IF EXISTS "AiAnalysis_subject_check";
            ALTER TABLE "AiAnalysis" ADD CONSTRAINT "AiAnalysis_subject_check" CHECK (
              ("kind" = 'PUBLICATION' AND "publicationId" IS NOT NULL)
              OR ("kind" = 'MATTER_SUMMARY' AND "matterId" IS NOT NULL)
              OR ("kind" = 'MOVEMENT_CLIENT' AND "movementId" IS NOT NULL)
              OR ("kind" = 'DOCUMENT' AND "documentId" IS NOT NULL)
            );
            ALTER TABLE "AiAnalysis" DROP CONSTRAINT IF EXISTS "AiAnalysis_kind_check";
            ALTER TABLE "AiAnalysis" ADD CONSTRAINT "AiAnalysis_kind_check" CHECK ("kind" IN ('PUBLICATION', 'MATTER_SUMMARY', 'MOVEMENT_CLIENT', 'DOCUMENT'));
            ALTER TABLE "AiAnalysis" DROP COLUMN IF EXISTS "options";
            ALTER TABLE "Contact" DROP COLUMN IF EXISTS "aiOptOut";
            ALTER TABLE "Matter" DROP COLUMN IF EXISTS "judicialSecrecy";
        SQL);
    }
};
