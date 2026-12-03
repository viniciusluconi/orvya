<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Captain no Super Admin (04/12/2026), no método do Captain do Chatwoot, com o motor do Anthropic Managed Agents.
 *
 * - "CaptainAssistant": o assistente (o agente gerenciado e a versão em uso) e as suas instruções.
 * - "CaptainDocument" e "CaptainResponse": a base de conhecimento (documentos e perguntas frequentes).
 * - "CaptainScenario", "CaptainCustomTool" e "CaptainMcpServer": cenários, ferramentas HTTP e servidores MCP.
 * - "CaptainSession": a sessão do Managed Agents de cada conversa, com o custo e os tokens.
 * - "SupportInbox"."captainAssistantId": o assistente que responde na caixa.
 *
 * Tabelas de plataforma, fechadas para o orvya_app (também em rls.sql), acesso só pelo orvya_admin.
 */
return new class extends Migration
{
    private const TABLES = '"CaptainAssistant", "CaptainDocument", "CaptainResponse", "CaptainScenario", "CaptainCustomTool", "CaptainMcpServer", "CaptainSession"';

    public function up(): void
    {
        $tables = self::TABLES;
        DB::connection('owner')->unprepared(<<<SQL
            CREATE TABLE IF NOT EXISTS "CaptainAssistant" (
              "id" TEXT NOT NULL,
              "name" TEXT NOT NULL,
              "description" TEXT NOT NULL,
              "model" TEXT NOT NULL DEFAULT 'claude-opus-5-5',
              "config" JSONB NOT NULL DEFAULT '{}',
              "responseGuidelines" JSONB NOT NULL DEFAULT '[]',
              "guardrails" JSONB NOT NULL DEFAULT '[]',
              "anthropicAgentId" TEXT,
              "anthropicAgentVersion" INTEGER,
              "syncedAt" TIMESTAMP(3),
              "syncError" TEXT,
              "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "CaptainAssistant_pkey" PRIMARY KEY ("id")
            );

            CREATE TABLE IF NOT EXISTS "CaptainDocument" (
              "id" TEXT NOT NULL,
              "assistantId" TEXT NOT NULL,
              "title" TEXT NOT NULL,
              "sourceUrl" TEXT,
              "content" TEXT NOT NULL,
              "status" TEXT NOT NULL DEFAULT 'ready',
              "error" TEXT,
              "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "CaptainDocument_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "CaptainDocument_status_check" CHECK ("status" IN ('ready', 'processing', 'failed')),
              CONSTRAINT "CaptainDocument_assistantId_fkey" FOREIGN KEY ("assistantId") REFERENCES "CaptainAssistant"("id") ON DELETE CASCADE ON UPDATE CASCADE
            );
            CREATE INDEX IF NOT EXISTS "CaptainDocument_assistantId_idx" ON "CaptainDocument"("assistantId");

            CREATE TABLE IF NOT EXISTS "CaptainResponse" (
              "id" TEXT NOT NULL,
              "assistantId" TEXT NOT NULL,
              "question" TEXT NOT NULL,
              "answer" TEXT NOT NULL,
              "status" TEXT NOT NULL DEFAULT 'approved',
              "documentId" TEXT,
              "conversationId" TEXT,
              "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "CaptainResponse_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "CaptainResponse_status_check" CHECK ("status" IN ('approved', 'pending')),
              CONSTRAINT "CaptainResponse_assistantId_fkey" FOREIGN KEY ("assistantId") REFERENCES "CaptainAssistant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
              CONSTRAINT "CaptainResponse_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "CaptainDocument"("id") ON DELETE SET NULL ON UPDATE CASCADE
            );
            CREATE INDEX IF NOT EXISTS "CaptainResponse_assistantId_status_idx" ON "CaptainResponse"("assistantId", "status");
            -- Busca das respostas e dos documentos (faq_lookup) por texto, em português.
            CREATE INDEX IF NOT EXISTS "CaptainResponse_search_idx" ON "CaptainResponse"
              USING GIN (to_tsvector('portuguese', "question" || ' ' || "answer"));
            CREATE INDEX IF NOT EXISTS "CaptainDocument_search_idx" ON "CaptainDocument"
              USING GIN (to_tsvector('portuguese', "title" || ' ' || "content"));

            CREATE TABLE IF NOT EXISTS "CaptainScenario" (
              "id" TEXT NOT NULL,
              "assistantId" TEXT NOT NULL,
              "title" TEXT NOT NULL,
              "description" TEXT NOT NULL,
              "instruction" TEXT NOT NULL,
              "tools" JSONB NOT NULL DEFAULT '[]',
              "enabled" BOOLEAN NOT NULL DEFAULT true,
              "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "CaptainScenario_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "CaptainScenario_assistantId_fkey" FOREIGN KEY ("assistantId") REFERENCES "CaptainAssistant"("id") ON DELETE CASCADE ON UPDATE CASCADE
            );
            CREATE INDEX IF NOT EXISTS "CaptainScenario_assistantId_idx" ON "CaptainScenario"("assistantId");

            CREATE TABLE IF NOT EXISTS "CaptainCustomTool" (
              "id" TEXT NOT NULL,
              "assistantId" TEXT NOT NULL,
              "slug" TEXT NOT NULL,
              "title" TEXT NOT NULL,
              "description" TEXT NOT NULL,
              "endpointUrl" TEXT NOT NULL,
              "httpMethod" TEXT NOT NULL DEFAULT 'GET',
              "authType" TEXT NOT NULL DEFAULT 'none',
              "authHeader" TEXT,
              "authSecretEnc" TEXT,
              "params" JSONB NOT NULL DEFAULT '[]',
              "requestTemplate" TEXT,
              "enabled" BOOLEAN NOT NULL DEFAULT true,
              "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "CaptainCustomTool_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "CaptainCustomTool_method_check" CHECK ("httpMethod" IN ('GET', 'POST')),
              CONSTRAINT "CaptainCustomTool_auth_check" CHECK ("authType" IN ('none', 'bearer', 'basic', 'header')),
              CONSTRAINT "CaptainCustomTool_assistantId_fkey" FOREIGN KEY ("assistantId") REFERENCES "CaptainAssistant"("id") ON DELETE CASCADE ON UPDATE CASCADE
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "CaptainCustomTool_assistantId_slug_key" ON "CaptainCustomTool"("assistantId", "slug");

            CREATE TABLE IF NOT EXISTS "CaptainMcpServer" (
              "id" TEXT NOT NULL,
              "assistantId" TEXT NOT NULL,
              "name" TEXT NOT NULL,
              "url" TEXT NOT NULL,
              "tokenEnc" TEXT,
              "anthropicVaultId" TEXT,
              "anthropicCredentialId" TEXT,
              "enabled" BOOLEAN NOT NULL DEFAULT true,
              "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "CaptainMcpServer_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "CaptainMcpServer_assistantId_fkey" FOREIGN KEY ("assistantId") REFERENCES "CaptainAssistant"("id") ON DELETE CASCADE ON UPDATE CASCADE
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "CaptainMcpServer_assistantId_name_key" ON "CaptainMcpServer"("assistantId", "name");

            CREATE TABLE IF NOT EXISTS "CaptainSession" (
              "id" TEXT NOT NULL,
              "assistantId" TEXT NOT NULL,
              "conversationId" TEXT,
              "anthropicSessionId" TEXT NOT NULL,
              "agentVersion" INTEGER,
              "playground" BOOLEAN NOT NULL DEFAULT false,
              "costCents" INTEGER NOT NULL DEFAULT 0,
              "inputTokens" INTEGER NOT NULL DEFAULT 0,
              "outputTokens" INTEGER NOT NULL DEFAULT 0,
              "replies" INTEGER NOT NULL DEFAULT 0,
              "handoffs" INTEGER NOT NULL DEFAULT 0,
              "lastError" TEXT,
              "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "CaptainSession_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "CaptainSession_assistantId_fkey" FOREIGN KEY ("assistantId") REFERENCES "CaptainAssistant"("id") ON DELETE CASCADE ON UPDATE CASCADE
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "CaptainSession_conversationId_key" ON "CaptainSession"("conversationId");
            CREATE INDEX IF NOT EXISTS "CaptainSession_assistantId_createdAt_idx" ON "CaptainSession"("assistantId", "createdAt");

            ALTER TABLE "SupportInbox" ADD COLUMN IF NOT EXISTS "captainAssistantId" TEXT;
            DO \$\$ BEGIN
              IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'SupportInbox_captainAssistantId_fkey') THEN
                ALTER TABLE "SupportInbox" ADD CONSTRAINT "SupportInbox_captainAssistantId_fkey"
                  FOREIGN KEY ("captainAssistantId") REFERENCES "CaptainAssistant"("id") ON DELETE SET NULL ON UPDATE CASCADE;
              END IF;
            END \$\$;

            REVOKE ALL ON {$tables} FROM PUBLIC;
            DO \$\$ BEGIN
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orvya_app') THEN
                EXECUTE 'REVOKE ALL ON {$tables} FROM orvya_app';
              END IF;
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orvya_admin') THEN
                EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON {$tables} TO orvya_admin';
              END IF;
            END \$\$;
        SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            ALTER TABLE "SupportInbox" DROP CONSTRAINT IF EXISTS "SupportInbox_captainAssistantId_fkey";
            ALTER TABLE "SupportInbox" DROP COLUMN IF EXISTS "captainAssistantId";
            DROP TABLE IF EXISTS "CaptainSession";
            DROP TABLE IF EXISTS "CaptainMcpServer";
            DROP TABLE IF EXISTS "CaptainCustomTool";
            DROP TABLE IF EXISTS "CaptainScenario";
            DROP TABLE IF EXISTS "CaptainResponse";
            DROP TABLE IF EXISTS "CaptainDocument";
            DROP TABLE IF EXISTS "CaptainAssistant";
        SQL);
    }
};
