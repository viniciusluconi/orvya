<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Integração com o ODSign (assinatura eletrônica): conexão da conta ODSign do escritório e espelho dos envelopes.
 *
 * - "OdsignConnection": um registro por escritório, com o token da API (`ods_...`) e o segredo do webhook (`whsec_...`)
 *   cifrados (Crypto, formato v1) e o token da URL do webhook (cifrado para ser exibido de novo, e em sha256 para a
 *   conferência em tempo constante na recepção).
 * - "OdsignEnvelope": cópia local de cada envelope da conta (criado pelo Orvya ou direto no ODSign), atualizada pelos
 *   webhooks, pela conferência periódica e pela abertura dos detalhes. Guarda os vínculos do Orvya: contato, processo
 *   e o documento em que o PDF assinado foi arquivado.
 *
 * As duas têm "tenantId" com RLS forçado e política `tenant_isolation` (rls.sql); a recepção do webhook, sem sessão,
 * usa o papel administrativo.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            CREATE TABLE IF NOT EXISTS "OdsignConnection" (
              "id" TEXT NOT NULL,
              "tenantId" TEXT NOT NULL,
              "apiTokenEnc" TEXT NOT NULL,
              "apiTokenLast4" TEXT NOT NULL,
              "webhookSecretEnc" TEXT,
              "webhookTokenEnc" TEXT NOT NULL,
              "webhookTokenHash" TEXT NOT NULL,
              "status" TEXT NOT NULL DEFAULT 'ACTIVE',
              "accountTotal" INTEGER,
              "autoArchive" BOOLEAN NOT NULL DEFAULT true,
              "lastCheckedAt" TIMESTAMP(3),
              "lastError" TEXT,
              "lastWebhookAt" TIMESTAMP(3),
              "lastWebhookEvent" TEXT,
              "lastSyncAt" TIMESTAMP(3),
              "syncedUntil" TIMESTAMP(3),
              "createdById" TEXT,
              "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "OdsignConnection_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "OdsignConnection_status_check" CHECK ("status" IN ('ACTIVE', 'INVALID'))
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "OdsignConnection_tenantId_key" ON "OdsignConnection" ("tenantId");

            CREATE TABLE IF NOT EXISTS "OdsignEnvelope" (
              "id" TEXT NOT NULL,
              "tenantId" TEXT NOT NULL,
              "odsignId" TEXT NOT NULL,
              "subject" TEXT NOT NULL,
              "status" TEXT NOT NULL,
              "statusLabel" TEXT,
              "senderName" TEXT,
              "recipientsText" TEXT NOT NULL DEFAULT '',
              "recipients" JSONB NOT NULL DEFAULT '[]',
              "progress" INTEGER NOT NULL DEFAULT 0,
              "waitingFor" TEXT,
              "origin" TEXT NOT NULL DEFAULT 'ODSIGN',
              "contactId" TEXT,
              "matterId" TEXT,
              "signedDocumentId" TEXT,
              "autoArchive" BOOLEAN,
              "createdById" TEXT,
              "originalSha256" TEXT,
              "finalSha256" TEXT,
              "sentAt" TIMESTAMP(3),
              "completedAt" TIMESTAMP(3),
              "voidedAt" TIMESTAMP(3),
              "declinedAt" TIMESTAMP(3),
              "expiresAt" TIMESTAMP(3),
              "odsignUpdatedAt" TIMESTAMP(3),
              "detail" JSONB,
              "lastSyncedAt" TIMESTAMP(3),
              "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "OdsignEnvelope_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "OdsignEnvelope_origin_check" CHECK ("origin" IN ('ORVYA', 'ODSIGN')),
              CONSTRAINT "OdsignEnvelope_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "Contact"("id") ON DELETE SET NULL ON UPDATE CASCADE,
              CONSTRAINT "OdsignEnvelope_matterId_fkey" FOREIGN KEY ("matterId") REFERENCES "Matter"("id") ON DELETE SET NULL ON UPDATE CASCADE,
              CONSTRAINT "OdsignEnvelope_signedDocumentId_fkey" FOREIGN KEY ("signedDocumentId") REFERENCES "Document"("id") ON DELETE SET NULL ON UPDATE CASCADE
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "OdsignEnvelope_tenantId_odsignId_key" ON "OdsignEnvelope" ("tenantId", "odsignId");
            CREATE INDEX IF NOT EXISTS "OdsignEnvelope_tenantId_odsignUpdatedAt_idx" ON "OdsignEnvelope" ("tenantId", "odsignUpdatedAt");
            CREATE INDEX IF NOT EXISTS "OdsignEnvelope_tenantId_status_idx" ON "OdsignEnvelope" ("tenantId", "status");
            CREATE INDEX IF NOT EXISTS "OdsignEnvelope_tenantId_contactId_idx" ON "OdsignEnvelope" ("tenantId", "contactId");
            CREATE INDEX IF NOT EXISTS "OdsignEnvelope_tenantId_matterId_idx" ON "OdsignEnvelope" ("tenantId", "matterId");

            ALTER TABLE "OdsignConnection" ENABLE ROW LEVEL SECURITY;
            ALTER TABLE "OdsignConnection" FORCE ROW LEVEL SECURITY;
            DROP POLICY IF EXISTS tenant_isolation ON "OdsignConnection";
            CREATE POLICY tenant_isolation ON "OdsignConnection" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
            ALTER TABLE "OdsignEnvelope" ENABLE ROW LEVEL SECURITY;
            ALTER TABLE "OdsignEnvelope" FORCE ROW LEVEL SECURITY;
            DROP POLICY IF EXISTS tenant_isolation ON "OdsignEnvelope";
            CREATE POLICY tenant_isolation ON "OdsignEnvelope" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
            DO $$ BEGIN
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orvya_app') THEN
                EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON "OdsignConnection", "OdsignEnvelope" TO orvya_app';
              END IF;
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orvya_admin') THEN
                EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON "OdsignConnection", "OdsignEnvelope" TO orvya_admin';
                EXECUTE 'DROP POLICY IF EXISTS platform_admin_access ON "OdsignConnection"';
                EXECUTE 'CREATE POLICY platform_admin_access ON "OdsignConnection" TO orvya_admin USING (true) WITH CHECK (true)';
                EXECUTE 'DROP POLICY IF EXISTS platform_admin_access ON "OdsignEnvelope"';
                EXECUTE 'CREATE POLICY platform_admin_access ON "OdsignEnvelope" TO orvya_admin USING (true) WITH CHECK (true)';
              END IF;
            END $$;
        SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            DROP TABLE IF EXISTS "OdsignEnvelope";
            DROP TABLE IF EXISTS "OdsignConnection";
        SQL);
    }
};
