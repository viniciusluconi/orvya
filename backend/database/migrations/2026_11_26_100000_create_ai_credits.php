<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Créditos da análise com IA (removidos em 12/2026: docs/modulos/descontinuados.md).
 *
 * - "AiCreditBucket": cada lote de créditos de um escritório — a avaliação grátis (TRIAL, uma vez), a franquia do mês
 *   do plano (PLAN, uma por mês, vence no fim do mês), o pacote comprado (PURCHASE, um por fatura paga) e a concessão
 *   do Super Admin (GRANT). Guarda o total, o que resta, a validade e, no pacote, a fatura. O consumo usa primeiro o
 *   lote que vence antes.
 * - "AiCreditMovement": o extrato — concessão, débito de uma análise (um por lote usado), devolução da análise que
 *   falhou, vencimento e estorno do pacote — com o saldo depois de cada lançamento.
 * - "AiAnalysis"."creditsCharged": os créditos debitados pela análise (0 quando a cobrança por créditos está desligada
 *   ou quando a análise falhou e os créditos voltaram).
 * - Chave `aiCredits` em "FeatureFlag", desligada: sem ela, a análise funciona como antes, só com os tetos diários.
 *
 * RLS forçado por escritório nas duas tabelas; o job da análise e as telas usam o contexto do escritório.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            CREATE TABLE IF NOT EXISTS "AiCreditBucket" (
              "id" TEXT NOT NULL,
              "tenantId" TEXT NOT NULL,
              "source" TEXT NOT NULL,
              "amount" INTEGER NOT NULL,
              "remaining" INTEGER NOT NULL,
              "periodKey" TEXT,
              "invoiceId" TEXT,
              "expiresAt" TIMESTAMPTZ(3),
              "revokedAt" TIMESTAMPTZ(3),
              "note" TEXT,
              "createdById" TEXT,
              "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "AiCreditBucket_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "AiCreditBucket_source_check" CHECK ("source" IN ('TRIAL', 'PLAN', 'PURCHASE', 'GRANT')),
              CONSTRAINT "AiCreditBucket_amount_check" CHECK ("amount" > 0),
              CONSTRAINT "AiCreditBucket_remaining_check" CHECK ("remaining" >= 0 AND "remaining" <= "amount"),
              CONSTRAINT "AiCreditBucket_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "AiCreditBucket_tenantId_source_periodKey_key" ON "AiCreditBucket" ("tenantId", "source", "periodKey");
            CREATE UNIQUE INDEX IF NOT EXISTS "AiCreditBucket_invoiceId_key" ON "AiCreditBucket" ("invoiceId");
            CREATE INDEX IF NOT EXISTS "AiCreditBucket_tenantId_expiresAt_idx" ON "AiCreditBucket" ("tenantId", "expiresAt");

            CREATE TABLE IF NOT EXISTS "AiCreditMovement" (
              "id" TEXT NOT NULL,
              "tenantId" TEXT NOT NULL,
              "kind" TEXT NOT NULL,
              "amount" INTEGER NOT NULL,
              "balanceAfter" INTEGER NOT NULL,
              "bucketId" TEXT,
              "source" TEXT,
              "analysisId" TEXT,
              "analysisKind" TEXT,
              "userId" TEXT,
              "note" TEXT,
              "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "AiCreditMovement_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "AiCreditMovement_kind_check" CHECK ("kind" IN ('GRANT', 'DEBIT', 'REFUND', 'EXPIRE', 'REVOKE')),
              CONSTRAINT "AiCreditMovement_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE
            );
            CREATE INDEX IF NOT EXISTS "AiCreditMovement_tenantId_createdAt_idx" ON "AiCreditMovement" ("tenantId", "createdAt" DESC);
            CREATE INDEX IF NOT EXISTS "AiCreditMovement_analysisId_idx" ON "AiCreditMovement" ("analysisId");
            CREATE INDEX IF NOT EXISTS "AiCreditMovement_createdAt_idx" ON "AiCreditMovement" ("createdAt");

            ALTER TABLE "AiAnalysis" ADD COLUMN IF NOT EXISTS "creditsCharged" INTEGER NOT NULL DEFAULT 0;

            ALTER TABLE "AiCreditBucket" ENABLE ROW LEVEL SECURITY;
            ALTER TABLE "AiCreditBucket" FORCE ROW LEVEL SECURITY;
            DROP POLICY IF EXISTS tenant_isolation ON "AiCreditBucket";
            CREATE POLICY tenant_isolation ON "AiCreditBucket" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
            ALTER TABLE "AiCreditMovement" ENABLE ROW LEVEL SECURITY;
            ALTER TABLE "AiCreditMovement" FORCE ROW LEVEL SECURITY;
            DROP POLICY IF EXISTS tenant_isolation ON "AiCreditMovement";
            CREATE POLICY tenant_isolation ON "AiCreditMovement" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
            DO $$ BEGIN
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orvya_app') THEN
                EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON "AiCreditBucket" TO orvya_app';
                EXECUTE 'GRANT SELECT, INSERT ON "AiCreditMovement" TO orvya_app';
              END IF;
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orvya_admin') THEN
                EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON "AiCreditBucket" TO orvya_admin';
                EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON "AiCreditMovement" TO orvya_admin';
                EXECUTE 'DROP POLICY IF EXISTS platform_admin_access ON "AiCreditBucket"';
                EXECUTE 'CREATE POLICY platform_admin_access ON "AiCreditBucket" TO orvya_admin USING (true) WITH CHECK (true)';
                EXECUTE 'DROP POLICY IF EXISTS platform_admin_access ON "AiCreditMovement"';
                EXECUTE 'CREATE POLICY platform_admin_access ON "AiCreditMovement" TO orvya_admin USING (true) WITH CHECK (true)';
              END IF;
            END $$;

            INSERT INTO "FeatureFlag" ("key", "description", "enabledGlobal", "updatedAt")
            VALUES ('aiCredits', 'Créditos da análise com IA: franquia do plano, pacotes avulsos e débito por tarefa.', false, CURRENT_TIMESTAMP)
            ON CONFLICT ("key") DO NOTHING;
        SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            DROP TABLE IF EXISTS "AiCreditMovement";
            DROP TABLE IF EXISTS "AiCreditBucket";
            ALTER TABLE "AiAnalysis" DROP COLUMN IF EXISTS "creditsCharged";
            DELETE FROM "FeatureFlag" WHERE "key" = 'aiCredits';
        SQL);
    }
};
