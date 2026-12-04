<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Chat do Captain no app dos escritórios (04/12/2026): a página "Perguntar ao Captain", com as conversas guardadas.
 *
 * - "CaptainChat": uma conversa, de uma pessoa (só ela vê), com título, fixada ou não e a data da última mensagem.
 * - "CaptainChatMessage": cada mensagem. A da pessoa traz as menções (@processo, @contato…) e a habilidade (/prazos…);
 *   a do Captain traz as partes na ordem em que chegaram (texto e consultas às ferramentas), as propostas (prazo,
 *   tarefa, audiência, evento, minuta) e o resultado (OK, FAILED ou STOPPED, quando a pessoa interrompe).
 *
 * As duas tabelas têm RLS por escritório (também em rls.sql); o filtro por pessoa fica no serviço.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            CREATE TABLE IF NOT EXISTS "CaptainChat" (
              "id" TEXT NOT NULL,
              "tenantId" TEXT NOT NULL,
              "userId" TEXT NOT NULL,
              "title" TEXT NOT NULL,
              "pinned" BOOLEAN NOT NULL DEFAULT false,
              "lastMessageAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "CaptainChat_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "CaptainChat_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
              CONSTRAINT "CaptainChat_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
            );
            CREATE INDEX IF NOT EXISTS "CaptainChat_tenantId_userId_lastMessageAt_idx" ON "CaptainChat" ("tenantId", "userId", "lastMessageAt" DESC);

            CREATE TABLE IF NOT EXISTS "CaptainChatMessage" (
              "id" TEXT NOT NULL,
              "tenantId" TEXT NOT NULL,
              "chatId" TEXT NOT NULL,
              "role" TEXT NOT NULL,
              "content" TEXT NOT NULL DEFAULT '',
              "parts" JSONB NOT NULL DEFAULT '[]',
              "mentions" JSONB NOT NULL DEFAULT '[]',
              "skill" TEXT,
              "proposals" JSONB NOT NULL DEFAULT '[]',
              "status" TEXT NOT NULL DEFAULT 'OK',
              "error" TEXT,
              "provider" TEXT,
              "model" TEXT,
              "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "CaptainChatMessage_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "CaptainChatMessage_role_check" CHECK ("role" IN ('USER', 'ASSISTANT')),
              CONSTRAINT "CaptainChatMessage_status_check" CHECK ("status" IN ('OK', 'FAILED', 'STOPPED')),
              CONSTRAINT "CaptainChatMessage_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
              CONSTRAINT "CaptainChatMessage_chatId_fkey" FOREIGN KEY ("chatId") REFERENCES "CaptainChat"("id") ON DELETE CASCADE ON UPDATE CASCADE
            );
            CREATE INDEX IF NOT EXISTS "CaptainChatMessage_chatId_createdAt_idx" ON "CaptainChatMessage" ("chatId", "createdAt");
            CREATE INDEX IF NOT EXISTS "CaptainChatMessage_tenantId_idx" ON "CaptainChatMessage" ("tenantId");

            ALTER TABLE "CaptainChat" ENABLE ROW LEVEL SECURITY;
            ALTER TABLE "CaptainChat" FORCE ROW LEVEL SECURITY;
            DROP POLICY IF EXISTS tenant_isolation ON "CaptainChat";
            CREATE POLICY tenant_isolation ON "CaptainChat" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
            ALTER TABLE "CaptainChatMessage" ENABLE ROW LEVEL SECURITY;
            ALTER TABLE "CaptainChatMessage" FORCE ROW LEVEL SECURITY;
            DROP POLICY IF EXISTS tenant_isolation ON "CaptainChatMessage";
            CREATE POLICY tenant_isolation ON "CaptainChatMessage" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
            DO $$ BEGIN
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orvya_app') THEN
                EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON "CaptainChat", "CaptainChatMessage" TO orvya_app';
              END IF;
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orvya_admin') THEN
                EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON "CaptainChat", "CaptainChatMessage" TO orvya_admin';
                EXECUTE 'DROP POLICY IF EXISTS platform_admin_access ON "CaptainChat"';
                EXECUTE 'CREATE POLICY platform_admin_access ON "CaptainChat" TO orvya_admin USING (true) WITH CHECK (true)';
                EXECUTE 'DROP POLICY IF EXISTS platform_admin_access ON "CaptainChatMessage"';
                EXECUTE 'CREATE POLICY platform_admin_access ON "CaptainChatMessage" TO orvya_admin USING (true) WITH CHECK (true)';
              END IF;
            END $$;
        SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            DROP TABLE IF EXISTS "CaptainChatMessage";
            DROP TABLE IF EXISTS "CaptainChat";
        SQL);
    }
};
