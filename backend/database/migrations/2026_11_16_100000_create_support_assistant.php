<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Assistente de IA do Atendimento (fase 2):
 *
 * - "SupportVerification": códigos de 6 dígitos enviados ao e-mail da conta para confirmar a identidade de quem escreve
 *   (HMAC com escopo, 10 min, até 5 conferências reservadas antes de conferir, uso único).
 * - "SupportAction": ações preparadas pela IA que só rodam com o clique (ou o "sim" conferido pelo servidor) da
 *   pessoa, uma vez só (`idempotencyKey` único).
 * - "SupportAiCall": uma linha por chamada ao modelo (tokens, custo estimado, duração, motivo da parada e erro), base
 *   do teto diário e do painel do assistente. Fica depois da exclusão da conversa (sem conteúdo das mensagens).
 * - "SupportConversation"."assistantState": escritórios listados nesta conversa (ids opacos) e o escolhido.
 *
 * Tabelas de plataforma, sem "tenantId": fechadas para o orvya_app (também em rls.sql), acesso só pelo orvya_admin.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            ALTER TABLE "SupportConversation" ADD COLUMN IF NOT EXISTS "assistantState" JSONB;

            CREATE TABLE IF NOT EXISTS "SupportVerification" (
              "id" TEXT NOT NULL,
              "conversationId" TEXT NOT NULL,
              "userId" TEXT NOT NULL,
              "codeHash" TEXT NOT NULL,
              "attempts" INTEGER NOT NULL DEFAULT 0,
              "expiresAt" TIMESTAMP(3) NOT NULL,
              "sentAt" TIMESTAMP(3),
              "consumedAt" TIMESTAMP(3),
              "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "SupportVerification_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "SupportVerification_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "SupportConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE,
              CONSTRAINT "SupportVerification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
              CONSTRAINT "SupportVerification_attempts_check" CHECK ("attempts" BETWEEN 0 AND 5)
            );
            CREATE INDEX IF NOT EXISTS "SupportVerification_conversationId_createdAt_idx" ON "SupportVerification" ("conversationId", "createdAt");
            CREATE INDEX IF NOT EXISTS "SupportVerification_userId_createdAt_idx" ON "SupportVerification" ("userId", "createdAt");

            CREATE TABLE IF NOT EXISTS "SupportAction" (
              "id" TEXT NOT NULL,
              "conversationId" TEXT NOT NULL,
              "type" TEXT NOT NULL,
              "target" TEXT,
              "summary" TEXT NOT NULL,
              "userId" TEXT NOT NULL,
              "tenantId" TEXT,
              "channel" TEXT NOT NULL,
              "status" TEXT NOT NULL DEFAULT 'PENDING',
              "expiresAt" TIMESTAMP(3) NOT NULL,
              "idempotencyKey" TEXT NOT NULL,
              "result" JSONB,
              "confirmedAt" TIMESTAMP(3),
              "executedAt" TIMESTAMP(3),
              "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "SupportAction_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "SupportAction_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "SupportConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE,
              CONSTRAINT "SupportAction_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
              CONSTRAINT "SupportAction_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE SET NULL ON UPDATE CASCADE,
              CONSTRAINT "SupportAction_type_check" CHECK ("type" IN ('resend_invite', 'invoice_copy', 'register_request')),
              CONSTRAINT "SupportAction_status_check" CHECK ("status" IN ('PENDING', 'CONFIRMED', 'EXECUTED', 'CANCELED', 'EXPIRED', 'FAILED'))
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "SupportAction_idempotencyKey_key" ON "SupportAction" ("idempotencyKey");
            CREATE INDEX IF NOT EXISTS "SupportAction_conversationId_status_idx" ON "SupportAction" ("conversationId", "status");

            CREATE TABLE IF NOT EXISTS "SupportAiCall" (
              "id" TEXT NOT NULL,
              "conversationId" TEXT,
              "messageId" TEXT,
              "purpose" TEXT NOT NULL DEFAULT 'reply',
              "model" TEXT NOT NULL,
              "effort" TEXT,
              "inputTokens" INTEGER NOT NULL DEFAULT 0,
              "cacheReadTokens" INTEGER NOT NULL DEFAULT 0,
              "cacheWriteTokens" INTEGER NOT NULL DEFAULT 0,
              "outputTokens" INTEGER NOT NULL DEFAULT 0,
              "costUsd" DECIMAL(12,6) NOT NULL DEFAULT 0,
              "durationMs" INTEGER NOT NULL DEFAULT 0,
              "stopReason" TEXT,
              "error" TEXT,
              "discarded" BOOLEAN NOT NULL DEFAULT false,
              "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "SupportAiCall_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "SupportAiCall_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "SupportConversation"("id") ON DELETE SET NULL ON UPDATE CASCADE,
              CONSTRAINT "SupportAiCall_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "SupportMessage"("id") ON DELETE SET NULL ON UPDATE CASCADE,
              CONSTRAINT "SupportAiCall_purpose_check" CHECK ("purpose" IN ('reply', 'nudge'))
            );
            CREATE INDEX IF NOT EXISTS "SupportAiCall_createdAt_idx" ON "SupportAiCall" ("createdAt");
            CREATE INDEX IF NOT EXISTS "SupportAiCall_conversationId_idx" ON "SupportAiCall" ("conversationId");

            REVOKE ALL ON "SupportVerification", "SupportAction", "SupportAiCall" FROM PUBLIC;
            DO $$ BEGIN
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orvya_app') THEN
                EXECUTE 'REVOKE ALL ON "SupportVerification", "SupportAction", "SupportAiCall" FROM orvya_app';
              END IF;
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orvya_admin') THEN
                EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON "SupportVerification", "SupportAction", "SupportAiCall" TO orvya_admin';
              END IF;
            END $$;
        SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            DROP TABLE IF EXISTS "SupportAiCall";
            DROP TABLE IF EXISTS "SupportAction";
            DROP TABLE IF EXISTS "SupportVerification";
            ALTER TABLE "SupportConversation" DROP COLUMN IF EXISTS "assistantState";
        SQL);
    }
};
