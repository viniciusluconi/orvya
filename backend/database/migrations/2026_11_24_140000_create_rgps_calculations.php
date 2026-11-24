<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Cálculos previdenciários (RGPS) pela Fábrica de Cálculos do TRF3 (docs/modulos/calculos-previdenciarios.md).
 *
 * - "RgpsCalculation": cálculo salvo do escritório — tipo (BENEFICIOS, ATRASADOS ou VALOR_CAUSA), descrição, vínculos
 *   com processo e pessoa, a entrada no contrato da Fábrica (`input`) e as opções do Orvya (`options`), a situação
 *   (DRAFT, QUEUED, RUNNING, COMPUTED ou FAILED), o resultado, as mensagens, os permalinks e as chaves dos
 *   demonstrativos em PDF no armazenamento, o resumo para a lista e o `runToken` do job em andamento. RLS forçado por
 *   escritório; o job roda no contexto do escritório.
 * - Chave `rgpsCalculations` em "FeatureFlag", desligada: as telas novas ficam escondidas até a liberação em Super
 *   Admin › Funcionalidades (global ou por escritório).
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            CREATE TABLE IF NOT EXISTS "RgpsCalculation" (
              "id" TEXT NOT NULL,
              "tenantId" TEXT NOT NULL,
              "createdById" TEXT,
              "matterId" TEXT,
              "contactId" TEXT,
              "kind" TEXT NOT NULL,
              "description" VARCHAR(400) NOT NULL DEFAULT '',
              "input" JSONB NOT NULL DEFAULT '{}',
              "options" JSONB NOT NULL DEFAULT '{}',
              "status" TEXT NOT NULL DEFAULT 'DRAFT',
              "result" JSONB,
              "messages" JSONB NOT NULL DEFAULT '[]',
              "errorCode" TEXT,
              "errorMessage" TEXT,
              "permalinks" JSONB NOT NULL DEFAULT '{}',
              "pdfs" JSONB NOT NULL DEFAULT '{}',
              "summaryLabel" TEXT,
              "summaryValue" DECIMAL(17,2),
              "runToken" TEXT,
              "queuedAt" TIMESTAMPTZ(3),
              "computedAt" TIMESTAMPTZ(3),
              "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "RgpsCalculation_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "RgpsCalculation_kind_check" CHECK ("kind" IN ('BENEFICIOS', 'ATRASADOS', 'VALOR_CAUSA')),
              CONSTRAINT "RgpsCalculation_status_check" CHECK ("status" IN ('DRAFT', 'QUEUED', 'RUNNING', 'COMPUTED', 'FAILED')),
              CONSTRAINT "RgpsCalculation_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
              CONSTRAINT "RgpsCalculation_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
              CONSTRAINT "RgpsCalculation_matterId_fkey" FOREIGN KEY ("matterId") REFERENCES "Matter"("id") ON DELETE SET NULL ON UPDATE CASCADE,
              CONSTRAINT "RgpsCalculation_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "Contact"("id") ON DELETE SET NULL ON UPDATE CASCADE
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "RgpsCalculation_id_tenantId_key" ON "RgpsCalculation" ("id", "tenantId");
            CREATE INDEX IF NOT EXISTS "RgpsCalculation_tenantId_updatedAt_idx" ON "RgpsCalculation" ("tenantId", "updatedAt" DESC);
            CREATE INDEX IF NOT EXISTS "RgpsCalculation_tenantId_kind_idx" ON "RgpsCalculation" ("tenantId", "kind");
            CREATE INDEX IF NOT EXISTS "RgpsCalculation_tenantId_matterId_idx" ON "RgpsCalculation" ("tenantId", "matterId");
            CREATE INDEX IF NOT EXISTS "RgpsCalculation_tenantId_contactId_idx" ON "RgpsCalculation" ("tenantId", "contactId");
            CREATE INDEX IF NOT EXISTS "RgpsCalculation_matterId_idx" ON "RgpsCalculation" ("matterId");
            CREATE INDEX IF NOT EXISTS "RgpsCalculation_contactId_idx" ON "RgpsCalculation" ("contactId");
            CREATE INDEX IF NOT EXISTS "RgpsCalculation_status_queuedAt_idx" ON "RgpsCalculation" ("status", "queuedAt");
            ALTER TABLE "RgpsCalculation" ENABLE ROW LEVEL SECURITY;
            ALTER TABLE "RgpsCalculation" FORCE ROW LEVEL SECURITY;
            DROP POLICY IF EXISTS tenant_isolation ON "RgpsCalculation";
            CREATE POLICY tenant_isolation ON "RgpsCalculation" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
            DO $$ BEGIN
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orvya_app') THEN
                EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON "RgpsCalculation" TO orvya_app';
              END IF;
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orvya_admin') THEN
                EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON "RgpsCalculation" TO orvya_admin';
                EXECUTE 'DROP POLICY IF EXISTS platform_admin_access ON "RgpsCalculation"';
                EXECUTE 'CREATE POLICY platform_admin_access ON "RgpsCalculation" TO orvya_admin USING (true) WITH CHECK (true)';
              END IF;
            END $$;

            INSERT INTO "FeatureFlag" ("key", "description", "enabledGlobal", "updatedAt")
            VALUES ('rgpsCalculations', 'Cálculos previdenciários (RGPS) pela Fábrica de Cálculos: nova tela inicial de Cálculos, RGPS Benefícios, RGPS Atrasados, RGPS Utilidades e Meus cálculos.', false, CURRENT_TIMESTAMP)
            ON CONFLICT ("key") DO NOTHING;
        SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            DROP TABLE IF EXISTS "RgpsCalculation";
            DELETE FROM "FeatureFlag" WHERE "key" = 'rgpsCalculations';
        SQL);
    }
};
