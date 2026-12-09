<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Ferramentas do Captain e execuções retomáveis (09/12/2026): ferramentas próprias do escritório (HTTP), servidores
 * MCP com as ferramentas aprovadas, e a execução que para esperando a pessoa confirmar o que altera dados.
 *
 * `CaptainToolCall.status` nasce `PENDING_APPROVAL` para toda ferramenta que não é só leitura: é o que cumpre a regra
 * de que nenhuma alteração acontece sem confirmação explícita na tela.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            CREATE TABLE "CaptainCustomTool" (
              "id" TEXT NOT NULL,
              "tenantId" TEXT NOT NULL,
              "assistantId" TEXT NOT NULL,
              "slug" TEXT NOT NULL,
              "title" TEXT NOT NULL,
              "description" TEXT NOT NULL DEFAULT '',
              "endpointUrl" TEXT NOT NULL,
              "httpMethod" TEXT NOT NULL DEFAULT 'GET',
              "headers" JSONB NOT NULL DEFAULT '{}',
              "authType" TEXT NOT NULL DEFAULT 'none',
              "authHeader" TEXT,
              "authSecretEnc" TEXT,
              "params" JSONB NOT NULL DEFAULT '[]',
              "requestTemplate" TEXT,
              "responseTemplate" TEXT,
              "enabled" BOOLEAN NOT NULL DEFAULT true,
              "createdById" TEXT,
              "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "CaptainCustomTool_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "CaptainCustomTool_method_check" CHECK ("httpMethod" IN ('GET', 'POST', 'PUT', 'PATCH', 'DELETE')),
              CONSTRAINT "CaptainCustomTool_auth_check" CHECK ("authType" IN ('none', 'bearer', 'basic', 'header')),
              CONSTRAINT "CaptainCustomTool_slug_check" CHECK ("slug" ~ '^[a-z][a-z0-9_]{2,59}$'),
              CONSTRAINT "CaptainCustomTool_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON UPDATE CASCADE ON DELETE CASCADE,
              CONSTRAINT "CaptainCustomTool_assistantId_fkey" FOREIGN KEY ("assistantId") REFERENCES "CaptainAssistant"("id") ON UPDATE CASCADE ON DELETE CASCADE,
              CONSTRAINT "CaptainCustomTool_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON UPDATE CASCADE ON DELETE SET NULL
            );
            CREATE UNIQUE INDEX "CaptainCustomTool_assistantId_slug_key" ON "CaptainCustomTool" ("assistantId", "slug");
            CREATE INDEX "CaptainCustomTool_tenantId_assistantId_enabled_idx" ON "CaptainCustomTool" ("tenantId", "assistantId", "enabled");

            CREATE TABLE "CaptainMcpServer" (
              "id" TEXT NOT NULL,
              "tenantId" TEXT NOT NULL,
              "assistantId" TEXT NOT NULL,
              "name" TEXT NOT NULL,
              "url" TEXT NOT NULL,
              "authType" TEXT NOT NULL DEFAULT 'none',
              "authHeader" TEXT,
              "tokenEnc" TEXT,
              "status" TEXT NOT NULL DEFAULT 'ACTIVE',
              "lastError" TEXT,
              "lastCheckedAt" TIMESTAMPTZ(3),
              "enabled" BOOLEAN NOT NULL DEFAULT true,
              "createdById" TEXT,
              "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "CaptainMcpServer_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "CaptainMcpServer_auth_check" CHECK ("authType" IN ('none', 'token')),
              CONSTRAINT "CaptainMcpServer_status_check" CHECK ("status" IN ('ACTIVE', 'NEEDS_CREDENTIALS', 'FAILED')),
              CONSTRAINT "CaptainMcpServer_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON UPDATE CASCADE ON DELETE CASCADE,
              CONSTRAINT "CaptainMcpServer_assistantId_fkey" FOREIGN KEY ("assistantId") REFERENCES "CaptainAssistant"("id") ON UPDATE CASCADE ON DELETE CASCADE,
              CONSTRAINT "CaptainMcpServer_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON UPDATE CASCADE ON DELETE SET NULL
            );
            CREATE UNIQUE INDEX "CaptainMcpServer_assistantId_name_key" ON "CaptainMcpServer" ("assistantId", "name");
            CREATE UNIQUE INDEX "CaptainMcpServer_assistantId_url_key" ON "CaptainMcpServer" ("assistantId", md5("url"));
            CREATE INDEX "CaptainMcpServer_tenantId_assistantId_enabled_idx" ON "CaptainMcpServer" ("tenantId", "assistantId", "enabled");

            CREATE TABLE "CaptainMcpTool" (
              "id" TEXT NOT NULL,
              "tenantId" TEXT NOT NULL,
              "mcpServerId" TEXT NOT NULL,
              "name" TEXT NOT NULL,
              "description" TEXT NOT NULL DEFAULT '',
              "inputSchema" JSONB NOT NULL DEFAULT '{}',
              "readOnly" BOOLEAN NOT NULL DEFAULT false,
              "approved" BOOLEAN NOT NULL DEFAULT false,
              "enabled" BOOLEAN NOT NULL DEFAULT true,
              "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "CaptainMcpTool_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "CaptainMcpTool_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON UPDATE CASCADE ON DELETE CASCADE,
              CONSTRAINT "CaptainMcpTool_mcpServerId_fkey" FOREIGN KEY ("mcpServerId") REFERENCES "CaptainMcpServer"("id") ON UPDATE CASCADE ON DELETE CASCADE
            );
            CREATE UNIQUE INDEX "CaptainMcpTool_mcpServerId_name_key" ON "CaptainMcpTool" ("mcpServerId", "name");
            CREATE INDEX "CaptainMcpTool_tenantId_mcpServerId_idx" ON "CaptainMcpTool" ("tenantId", "mcpServerId");

            CREATE TABLE "CaptainRun" (
              "id" TEXT NOT NULL,
              "tenantId" TEXT NOT NULL,
              "userId" TEXT,
              "assistantId" TEXT,
              "chatId" TEXT,
              "kind" TEXT NOT NULL DEFAULT 'CHAT',
              "status" TEXT NOT NULL DEFAULT 'RUNNING',
              "context" JSONB NOT NULL DEFAULT '{}',
              "transcript" JSONB NOT NULL DEFAULT '[]',
              "inputTokens" INTEGER NOT NULL DEFAULT 0,
              "outputTokens" INTEGER NOT NULL DEFAULT 0,
              "modelCalls" INTEGER NOT NULL DEFAULT 0,
              "error" TEXT,
              "finishedAt" TIMESTAMPTZ(3),
              "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "CaptainRun_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "CaptainRun_kind_check" CHECK ("kind" IN ('CHAT', 'COPILOT', 'PLAYGROUND')),
              CONSTRAINT "CaptainRun_status_check" CHECK ("status" IN ('RUNNING', 'AWAITING_APPROVAL', 'DONE', 'FAILED', 'STOPPED')),
              CONSTRAINT "CaptainRun_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON UPDATE CASCADE ON DELETE CASCADE,
              CONSTRAINT "CaptainRun_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON UPDATE CASCADE ON DELETE SET NULL,
              CONSTRAINT "CaptainRun_assistantId_fkey" FOREIGN KEY ("assistantId") REFERENCES "CaptainAssistant"("id") ON UPDATE CASCADE ON DELETE SET NULL,
              CONSTRAINT "CaptainRun_chatId_fkey" FOREIGN KEY ("chatId") REFERENCES "CaptainChat"("id") ON UPDATE CASCADE ON DELETE CASCADE
            );
            CREATE INDEX "CaptainRun_tenantId_userId_createdAt_idx" ON "CaptainRun" ("tenantId", "userId", "createdAt");
            CREATE INDEX "CaptainRun_tenantId_status_idx" ON "CaptainRun" ("tenantId", "status");

            CREATE TABLE "CaptainToolCall" (
              "id" TEXT NOT NULL,
              "tenantId" TEXT NOT NULL,
              "runId" TEXT NOT NULL,
              "callId" TEXT NOT NULL,
              "name" TEXT NOT NULL,
              "kind" TEXT NOT NULL DEFAULT 'BUILTIN',
              "status" TEXT NOT NULL DEFAULT 'DONE',
              "arguments" JSONB NOT NULL DEFAULT '{}',
              "result" JSONB,
              "error" TEXT,
              "approvedById" TEXT,
              "approvedAt" TIMESTAMPTZ(3),
              "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "CaptainToolCall_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "CaptainToolCall_kind_check" CHECK ("kind" IN ('BUILTIN', 'CUSTOM', 'MCP')),
              CONSTRAINT "CaptainToolCall_status_check" CHECK ("status" IN ('PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'DONE', 'FAILED')),
              CONSTRAINT "CaptainToolCall_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON UPDATE CASCADE ON DELETE CASCADE,
              CONSTRAINT "CaptainToolCall_runId_fkey" FOREIGN KEY ("runId") REFERENCES "CaptainRun"("id") ON UPDATE CASCADE ON DELETE CASCADE,
              CONSTRAINT "CaptainToolCall_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON UPDATE CASCADE ON DELETE SET NULL
            );
            CREATE UNIQUE INDEX "CaptainToolCall_runId_callId_key" ON "CaptainToolCall" ("runId", "callId");
            CREATE INDEX "CaptainToolCall_tenantId_status_idx" ON "CaptainToolCall" ("tenantId", "status");
        SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            DROP TABLE IF EXISTS "CaptainToolCall";
            DROP TABLE IF EXISTS "CaptainRun";
            DROP TABLE IF EXISTS "CaptainMcpTool";
            DROP TABLE IF EXISTS "CaptainMcpServer";
            DROP TABLE IF EXISTS "CaptainCustomTool";
        SQL);
    }
};
