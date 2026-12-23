<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Análise com IA dos escritórios, fase 1 (removida em 12/2026: docs/modulos/descontinuados.md).
 *
 * - "AiAnalysis": cada pedido de análise de um escritório — tipo (PUBLICATION, MATTER_SUMMARY, MOVEMENT_CLIENT ou
 *   DOCUMENT), o item analisado (publicação, processo, andamento ou documento), a situação (QUEUED, RUNNING, DONE ou
 *   FAILED), o resultado, o modelo, o esforço, os tokens e o custo estimado, quem pediu, a avaliação de quem leu e, na
 *   explicação ao cliente, o texto revisado e a publicação no Portal do Cliente. Apagar o item apaga as análises dele.
 *   RLS forçado por escritório; o job roda no contexto do escritório.
 * - "Tenant"."aiAnalysisEnabled": o administrador do escritório liga a análise em Configurações › Escritório (nasce
 *   desligada).
 * - Chave `aiAnalysis` em "FeatureFlag", desligada: as telas ficam escondidas até a liberação em Super Admin ›
 *   Funcionalidades (global ou por escritório).
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            ALTER TABLE "Tenant" ADD COLUMN IF NOT EXISTS "aiAnalysisEnabled" BOOLEAN NOT NULL DEFAULT false;

            CREATE TABLE IF NOT EXISTS "AiAnalysis" (
              "id" TEXT NOT NULL,
              "tenantId" TEXT NOT NULL,
              "kind" TEXT NOT NULL,
              "status" TEXT NOT NULL DEFAULT 'QUEUED',
              "publicationId" TEXT,
              "matterId" TEXT,
              "movementId" TEXT,
              "documentId" TEXT,
              "inputHash" TEXT NOT NULL,
              "result" JSONB,
              "errorMessage" TEXT,
              "model" TEXT NOT NULL,
              "effort" TEXT NOT NULL,
              "inputTokens" INTEGER NOT NULL DEFAULT 0,
              "outputTokens" INTEGER NOT NULL DEFAULT 0,
              "cacheReadTokens" INTEGER NOT NULL DEFAULT 0,
              "cacheWriteTokens" INTEGER NOT NULL DEFAULT 0,
              "costUsd" DECIMAL(12,6) NOT NULL DEFAULT 0,
              "durationMs" INTEGER,
              "requestedById" TEXT,
              "feedback" TEXT,
              "feedbackById" TEXT,
              "clientText" TEXT,
              "publishedAt" TIMESTAMPTZ(3),
              "publishedById" TEXT,
              "startedAt" TIMESTAMPTZ(3),
              "finishedAt" TIMESTAMPTZ(3),
              "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "AiAnalysis_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "AiAnalysis_kind_check" CHECK ("kind" IN ('PUBLICATION', 'MATTER_SUMMARY', 'MOVEMENT_CLIENT', 'DOCUMENT')),
              CONSTRAINT "AiAnalysis_status_check" CHECK ("status" IN ('QUEUED', 'RUNNING', 'DONE', 'FAILED')),
              CONSTRAINT "AiAnalysis_feedback_check" CHECK ("feedback" IS NULL OR "feedback" IN ('UP', 'DOWN')),
              CONSTRAINT "AiAnalysis_subject_check" CHECK (
                ("kind" = 'PUBLICATION' AND "publicationId" IS NOT NULL)
                OR ("kind" = 'MATTER_SUMMARY' AND "matterId" IS NOT NULL)
                OR ("kind" = 'MOVEMENT_CLIENT' AND "movementId" IS NOT NULL)
                OR ("kind" = 'DOCUMENT' AND "documentId" IS NOT NULL)
              ),
              CONSTRAINT "AiAnalysis_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
              CONSTRAINT "AiAnalysis_publicationId_fkey" FOREIGN KEY ("publicationId") REFERENCES "Publication"("id") ON DELETE CASCADE ON UPDATE CASCADE,
              CONSTRAINT "AiAnalysis_matterId_fkey" FOREIGN KEY ("matterId") REFERENCES "Matter"("id") ON DELETE CASCADE ON UPDATE CASCADE,
              CONSTRAINT "AiAnalysis_movementId_fkey" FOREIGN KEY ("movementId") REFERENCES "Movement"("id") ON DELETE CASCADE ON UPDATE CASCADE,
              CONSTRAINT "AiAnalysis_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE,
              CONSTRAINT "AiAnalysis_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "AiAnalysis_id_tenantId_key" ON "AiAnalysis" ("id", "tenantId");
            CREATE INDEX IF NOT EXISTS "AiAnalysis_tenantId_kind_publicationId_idx" ON "AiAnalysis" ("tenantId", "kind", "publicationId", "createdAt" DESC);
            CREATE INDEX IF NOT EXISTS "AiAnalysis_tenantId_kind_matterId_idx" ON "AiAnalysis" ("tenantId", "kind", "matterId", "createdAt" DESC);
            CREATE INDEX IF NOT EXISTS "AiAnalysis_tenantId_kind_movementId_idx" ON "AiAnalysis" ("tenantId", "kind", "movementId", "createdAt" DESC);
            CREATE INDEX IF NOT EXISTS "AiAnalysis_tenantId_kind_documentId_idx" ON "AiAnalysis" ("tenantId", "kind", "documentId", "createdAt" DESC);
            CREATE INDEX IF NOT EXISTS "AiAnalysis_publicationId_idx" ON "AiAnalysis" ("publicationId");
            CREATE INDEX IF NOT EXISTS "AiAnalysis_matterId_idx" ON "AiAnalysis" ("matterId");
            CREATE INDEX IF NOT EXISTS "AiAnalysis_movementId_idx" ON "AiAnalysis" ("movementId");
            CREATE INDEX IF NOT EXISTS "AiAnalysis_documentId_idx" ON "AiAnalysis" ("documentId");
            CREATE INDEX IF NOT EXISTS "AiAnalysis_createdAt_idx" ON "AiAnalysis" ("createdAt");
            CREATE INDEX IF NOT EXISTS "AiAnalysis_tenantId_createdAt_idx" ON "AiAnalysis" ("tenantId", "createdAt");
            CREATE INDEX IF NOT EXISTS "AiAnalysis_status_createdAt_idx" ON "AiAnalysis" ("status", "createdAt");
            ALTER TABLE "AiAnalysis" ENABLE ROW LEVEL SECURITY;
            ALTER TABLE "AiAnalysis" FORCE ROW LEVEL SECURITY;
            DROP POLICY IF EXISTS tenant_isolation ON "AiAnalysis";
            CREATE POLICY tenant_isolation ON "AiAnalysis" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
            DO $$ BEGIN
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orvya_app') THEN
                EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON "AiAnalysis" TO orvya_app';
              END IF;
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orvya_admin') THEN
                EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON "AiAnalysis" TO orvya_admin';
                EXECUTE 'DROP POLICY IF EXISTS platform_admin_access ON "AiAnalysis"';
                EXECUTE 'CREATE POLICY platform_admin_access ON "AiAnalysis" TO orvya_admin USING (true) WITH CHECK (true)';
              END IF;
            END $$;

            INSERT INTO "FeatureFlag" ("key", "description", "enabledGlobal", "updatedAt")
            VALUES ('aiAnalysis', 'Análise com IA (fase 1): resumo e prazo sugerido das publicações, resumo do processo, andamento explicado ao cliente e leitura de documentos, pela chave de API da Anthropic.', false, CURRENT_TIMESTAMP)
            ON CONFLICT ("key") DO NOTHING;
        SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            DROP TABLE IF EXISTS "AiAnalysis";
            ALTER TABLE "Tenant" DROP COLUMN IF EXISTS "aiAnalysisEnabled";
            DELETE FROM "FeatureFlag" WHERE "key" = 'aiAnalysis';
        SQL);
    }
};
