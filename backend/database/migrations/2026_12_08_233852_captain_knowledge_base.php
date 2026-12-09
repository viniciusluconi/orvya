<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Base de conhecimento do Captain (08/12/2026): assistentes, documentos, FAQs e cenários, por escritório.
 *
 * Como no Captain do Chatwoot, o que a busca semântica compara é a **FAQ** (pergunta e resposta), não pedaços do
 * documento: o documento é lido, o modelo gera as FAQs e cada uma ganha um `embedding`. Daí a coluna `vector(384)`
 * ficar em "CaptainResponse", com índice HNSW de cosseno, e não existir tabela de trechos.
 *
 * O índice único de "CaptainDocument" é sobre `md5("sourceUrl")` (o mesmo do Chatwoot): a mesma página não entra duas
 * vezes no mesmo assistente, e URLs longas não estouram o limite do btree. Documento enviado ou texto colado tem
 * `sourceUrl` nulo, que o índice único deixa repetir.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            CREATE TABLE "CaptainAssistant" (
              "id" TEXT NOT NULL,
              "tenantId" TEXT NOT NULL,
              "name" TEXT NOT NULL,
              "description" TEXT NOT NULL DEFAULT '',
              "instructions" TEXT NOT NULL DEFAULT '',
              "responseGuidelines" JSONB NOT NULL DEFAULT '[]',
              "guardrails" JSONB NOT NULL DEFAULT '[]',
              "enabled" BOOLEAN NOT NULL DEFAULT true,
              "isDefault" BOOLEAN NOT NULL DEFAULT false,
              "createdById" TEXT,
              "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "CaptainAssistant_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "CaptainAssistant_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON UPDATE CASCADE ON DELETE CASCADE,
              CONSTRAINT "CaptainAssistant_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON UPDATE CASCADE ON DELETE SET NULL
            );
            CREATE UNIQUE INDEX "CaptainAssistant_tenantId_name_key" ON "CaptainAssistant" ("tenantId", "name");
            CREATE INDEX "CaptainAssistant_tenantId_enabled_idx" ON "CaptainAssistant" ("tenantId", "enabled");
            -- Um assistente padrão por escritório.
            CREATE UNIQUE INDEX "CaptainAssistant_tenantId_default_key" ON "CaptainAssistant" ("tenantId") WHERE "isDefault";

            CREATE TABLE "CaptainDocument" (
              "id" TEXT NOT NULL,
              "tenantId" TEXT NOT NULL,
              "assistantId" TEXT NOT NULL,
              "title" TEXT NOT NULL,
              "kind" TEXT NOT NULL,
              "sourceUrl" TEXT,
              "storageKey" TEXT,
              "mimeType" TEXT,
              "sizeBytes" INTEGER,
              "content" TEXT NOT NULL DEFAULT '',
              "contentHash" TEXT,
              "status" TEXT NOT NULL DEFAULT 'PENDING',
              "error" TEXT,
              "responseCount" INTEGER NOT NULL DEFAULT 0,
              "syncEnabled" BOOLEAN NOT NULL DEFAULT false,
              "lastSyncedAt" TIMESTAMPTZ(3),
              "lastSyncAttemptedAt" TIMESTAMPTZ(3),
              "createdById" TEXT,
              "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "CaptainDocument_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "CaptainDocument_kind_check" CHECK ("kind" IN ('UPLOAD', 'URL', 'TEXT')),
              CONSTRAINT "CaptainDocument_status_check" CHECK ("status" IN ('PENDING', 'PROCESSING', 'READY', 'FAILED')),
              CONSTRAINT "CaptainDocument_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON UPDATE CASCADE ON DELETE CASCADE,
              CONSTRAINT "CaptainDocument_assistantId_fkey" FOREIGN KEY ("assistantId") REFERENCES "CaptainAssistant"("id") ON UPDATE CASCADE ON DELETE CASCADE,
              CONSTRAINT "CaptainDocument_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON UPDATE CASCADE ON DELETE SET NULL
            );
            CREATE INDEX "CaptainDocument_tenantId_assistantId_status_idx" ON "CaptainDocument" ("tenantId", "assistantId", "status");
            CREATE INDEX "CaptainDocument_sync_idx" ON "CaptainDocument" ("assistantId", "syncEnabled", "lastSyncedAt");
            CREATE UNIQUE INDEX "CaptainDocument_assistantId_sourceUrl_key" ON "CaptainDocument" ("assistantId", md5("sourceUrl")) WHERE "sourceUrl" IS NOT NULL;

            CREATE TABLE "CaptainResponse" (
              "id" TEXT NOT NULL,
              "tenantId" TEXT NOT NULL,
              "assistantId" TEXT NOT NULL,
              "question" TEXT NOT NULL,
              "answer" TEXT NOT NULL,
              "status" TEXT NOT NULL DEFAULT 'PENDING',
              "source" TEXT NOT NULL DEFAULT 'MANUAL',
              "documentId" TEXT,
              "edited" BOOLEAN NOT NULL DEFAULT false,
              "approvedById" TEXT,
              "approvedAt" TIMESTAMPTZ(3),
              "embedding" vector(384),
              "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "CaptainResponse_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "CaptainResponse_status_check" CHECK ("status" IN ('PENDING', 'APPROVED', 'REJECTED')),
              CONSTRAINT "CaptainResponse_source_check" CHECK ("source" IN ('MANUAL', 'DOCUMENT')),
              CONSTRAINT "CaptainResponse_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON UPDATE CASCADE ON DELETE CASCADE,
              CONSTRAINT "CaptainResponse_assistantId_fkey" FOREIGN KEY ("assistantId") REFERENCES "CaptainAssistant"("id") ON UPDATE CASCADE ON DELETE CASCADE,
              CONSTRAINT "CaptainResponse_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "CaptainDocument"("id") ON UPDATE CASCADE ON DELETE CASCADE,
              CONSTRAINT "CaptainResponse_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON UPDATE CASCADE ON DELETE SET NULL
            );
            CREATE INDEX "CaptainResponse_tenantId_assistantId_status_idx" ON "CaptainResponse" ("tenantId", "assistantId", "status");
            CREATE INDEX "CaptainResponse_documentId_idx" ON "CaptainResponse" ("documentId");
            -- HNSW de cosseno: é a busca da base de conhecimento. Os parâmetros são os padrões do pgvector.
            CREATE INDEX "CaptainResponse_embedding_idx" ON "CaptainResponse" USING hnsw ("embedding" vector_cosine_ops);

            CREATE TABLE "CaptainScenario" (
              "id" TEXT NOT NULL,
              "tenantId" TEXT NOT NULL,
              "assistantId" TEXT NOT NULL,
              "title" TEXT NOT NULL,
              "description" TEXT NOT NULL DEFAULT '',
              "instruction" TEXT NOT NULL,
              "enabled" BOOLEAN NOT NULL DEFAULT true,
              "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "CaptainScenario_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "CaptainScenario_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON UPDATE CASCADE ON DELETE CASCADE,
              CONSTRAINT "CaptainScenario_assistantId_fkey" FOREIGN KEY ("assistantId") REFERENCES "CaptainAssistant"("id") ON UPDATE CASCADE ON DELETE CASCADE
            );
            CREATE INDEX "CaptainScenario_tenantId_assistantId_enabled_idx" ON "CaptainScenario" ("tenantId", "assistantId", "enabled");
        SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            DROP TABLE IF EXISTS "CaptainScenario";
            DROP TABLE IF EXISTS "CaptainResponse";
            DROP TABLE IF EXISTS "CaptainDocument";
            DROP TABLE IF EXISTS "CaptainAssistant";
        SQL);
    }
};
