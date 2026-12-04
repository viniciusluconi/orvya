<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Captain no app dos escritórios (04/12/2026): a conta de IA do escritório e o uso.
 *
 * - "CaptainAccount": uma por escritório. O provedor escolhido (CAPTAIN, a IA do Orvya com a chave da plataforma;
 *   CHATGPT, o plano do usuário pelo Sign in with ChatGPT; CLAUDE, a chave de API do escritório), os segredos cifrados
 *   (Core/Support/Crypto), as funcionalidades ligadas, o modelo, quem pode usar e o teto mensal de ações.
 * - "CaptainUsage": cada ação (tarefa do editor, publicação, processo, pergunta ao Copilot), com o provedor, o modelo,
 *   os tokens e o resultado. A soma do mês é o que a fatura cobra quando o provedor é o Captain.
 *
 * As duas tabelas têm RLS por escritório (também em rls.sql); o Super Admin lê pelo orvya_admin.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            CREATE TABLE IF NOT EXISTS "CaptainAccount" (
              "id" TEXT NOT NULL,
              "tenantId" TEXT NOT NULL,
              "provider" TEXT NOT NULL DEFAULT 'CAPTAIN',
              "model" TEXT,
              "features" JSONB NOT NULL DEFAULT '{}',
              "members" TEXT NOT NULL DEFAULT 'ALL',
              "monthlyActionLimit" INTEGER,
              "claudeKeyEnc" TEXT,
              "claudeKeyLast4" TEXT,
              "claudeKeyCheckedAt" TIMESTAMPTZ(3),
              "chatgptAccessEnc" TEXT,
              "chatgptRefreshEnc" TEXT,
              "chatgptExpiresAt" TIMESTAMPTZ(3),
              "chatgptAccountId" TEXT,
              "chatgptEmail" TEXT,
              "chatgptPlan" TEXT,
              "chatgptUserId" TEXT,
              "chatgptConnectedAt" TIMESTAMPTZ(3),
              "lastError" TEXT,
              "lastErrorAt" TIMESTAMPTZ(3),
              "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "CaptainAccount_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "CaptainAccount_provider_check" CHECK ("provider" IN ('CAPTAIN', 'CHATGPT', 'CLAUDE')),
              CONSTRAINT "CaptainAccount_members_check" CHECK ("members" IN ('ALL', 'ADMINS')),
              CONSTRAINT "CaptainAccount_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
              CONSTRAINT "CaptainAccount_chatgptUserId_fkey" FOREIGN KEY ("chatgptUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "CaptainAccount_tenantId_key" ON "CaptainAccount" ("tenantId");

            CREATE TABLE IF NOT EXISTS "CaptainUsage" (
              "id" TEXT NOT NULL,
              "tenantId" TEXT NOT NULL,
              "userId" TEXT,
              "provider" TEXT NOT NULL,
              "feature" TEXT NOT NULL,
              "task" TEXT NOT NULL,
              "model" TEXT NOT NULL,
              "status" TEXT NOT NULL,
              "inputTokens" INTEGER NOT NULL DEFAULT 0,
              "outputTokens" INTEGER NOT NULL DEFAULT 0,
              "error" TEXT,
              "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "CaptainUsage_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "CaptainUsage_provider_check" CHECK ("provider" IN ('CAPTAIN', 'CHATGPT', 'CLAUDE')),
              CONSTRAINT "CaptainUsage_feature_check" CHECK ("feature" IN ('EDITOR', 'PUBLICATIONS', 'MATTERS', 'COPILOT')),
              CONSTRAINT "CaptainUsage_status_check" CHECK ("status" IN ('OK', 'FAILED')),
              CONSTRAINT "CaptainUsage_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
              CONSTRAINT "CaptainUsage_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
            );
            CREATE INDEX IF NOT EXISTS "CaptainUsage_tenantId_createdAt_idx" ON "CaptainUsage" ("tenantId", "createdAt" DESC);
            CREATE INDEX IF NOT EXISTS "CaptainUsage_userId_idx" ON "CaptainUsage" ("userId");
            CREATE INDEX IF NOT EXISTS "CaptainUsage_createdAt_idx" ON "CaptainUsage" ("createdAt");

            ALTER TABLE "CaptainAccount" ENABLE ROW LEVEL SECURITY;
            ALTER TABLE "CaptainAccount" FORCE ROW LEVEL SECURITY;
            DROP POLICY IF EXISTS tenant_isolation ON "CaptainAccount";
            CREATE POLICY tenant_isolation ON "CaptainAccount" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
            ALTER TABLE "CaptainUsage" ENABLE ROW LEVEL SECURITY;
            ALTER TABLE "CaptainUsage" FORCE ROW LEVEL SECURITY;
            DROP POLICY IF EXISTS tenant_isolation ON "CaptainUsage";
            CREATE POLICY tenant_isolation ON "CaptainUsage" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
            DO $$ BEGIN
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orvya_app') THEN
                EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON "CaptainAccount" TO orvya_app';
                EXECUTE 'GRANT SELECT, INSERT ON "CaptainUsage" TO orvya_app';
              END IF;
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orvya_admin') THEN
                EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON "CaptainAccount", "CaptainUsage" TO orvya_admin';
                EXECUTE 'DROP POLICY IF EXISTS platform_admin_access ON "CaptainAccount"';
                EXECUTE 'CREATE POLICY platform_admin_access ON "CaptainAccount" TO orvya_admin USING (true) WITH CHECK (true)';
                EXECUTE 'DROP POLICY IF EXISTS platform_admin_access ON "CaptainUsage"';
                EXECUTE 'CREATE POLICY platform_admin_access ON "CaptainUsage" TO orvya_admin USING (true) WITH CHECK (true)';
              END IF;
            END $$;
        SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            DROP TABLE IF EXISTS "CaptainUsage";
            DROP TABLE IF EXISTS "CaptainAccount";
        SQL);
    }
};
