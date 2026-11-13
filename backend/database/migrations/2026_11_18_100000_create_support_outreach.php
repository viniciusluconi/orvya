<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Mensagens automáticas do Atendimento (fase 3: boas-vindas, avisos da conta e da assinatura, cobrança e marketing
 * pelo WhatsApp da plataforma):
 *
 * - "SupportConsent": o aceite (ou a recusa) de receber mensagens no WhatsApp do Orvya, por número (E.164 só com
 *   dígitos) e finalidade: ACCOUNT (avisos da conta e da assinatura) ou MARKETING (novidades, dicas e ofertas). Fica
 *   com a origem (app, WhatsApp ou equipe), quem deu pelo app e a versão do texto aceito; cada mudança também vai para
 *   a auditoria. Recusas ficam guardadas: são a prova de que a pessoa pediu para parar.
 * - "SupportOutreach": uma linha por mensagem automática (enviada, que falhou ou pulada pelo limite de frequência),
 *   com a chave de idempotência do gatilho (`dedupeKey` único: a mesma fatura nunca recebe o mesmo aviso duas vezes),
 *   a jornada, o modelo, a mensagem da linha do tempo e a resposta da pessoa. Sem o texto: ele fica na conversa.
 *
 * Tabelas de plataforma, fechadas para o orvya_app (também em rls.sql), acesso só pelo orvya_admin.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            CREATE TABLE IF NOT EXISTS "SupportConsent" (
              "id" TEXT NOT NULL,
              "phone" TEXT NOT NULL,
              "purpose" TEXT NOT NULL,
              "granted" BOOLEAN NOT NULL,
              "source" TEXT NOT NULL,
              "userId" TEXT,
              "textVersion" TEXT,
              "changedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "SupportConsent_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "SupportConsent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
              CONSTRAINT "SupportConsent_purpose_check" CHECK ("purpose" IN ('ACCOUNT', 'MARKETING')),
              CONSTRAINT "SupportConsent_source_check" CHECK ("source" IN ('APP', 'WHATSAPP', 'TEAM'))
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "SupportConsent_phone_purpose_key" ON "SupportConsent" ("phone", "purpose");
            CREATE INDEX IF NOT EXISTS "SupportConsent_userId_idx" ON "SupportConsent" ("userId");

            CREATE TABLE IF NOT EXISTS "SupportOutreach" (
              "id" TEXT NOT NULL,
              "journey" TEXT NOT NULL,
              "category" TEXT NOT NULL,
              "dedupeKey" TEXT NOT NULL,
              "phone" TEXT NOT NULL,
              "userId" TEXT,
              "tenantId" TEXT,
              "invoiceId" TEXT,
              "conversationId" TEXT,
              "messageId" TEXT,
              "templateName" TEXT,
              "status" TEXT NOT NULL,
              "reason" TEXT,
              "reply" TEXT,
              "repliedAt" TIMESTAMP(3),
              "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "SupportOutreach_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "SupportOutreach_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
              CONSTRAINT "SupportOutreach_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE SET NULL ON UPDATE CASCADE,
              CONSTRAINT "SupportOutreach_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "SupportConversation"("id") ON DELETE SET NULL ON UPDATE CASCADE,
              CONSTRAINT "SupportOutreach_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "SupportMessage"("id") ON DELETE SET NULL ON UPDATE CASCADE,
              CONSTRAINT "SupportOutreach_category_check" CHECK ("category" IN ('UTILITY', 'MARKETING')),
              CONSTRAINT "SupportOutreach_status_check" CHECK ("status" IN ('SENT', 'FAILED', 'SKIPPED'))
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "SupportOutreach_dedupeKey_key" ON "SupportOutreach" ("dedupeKey");
            CREATE INDEX IF NOT EXISTS "SupportOutreach_journey_createdAt_idx" ON "SupportOutreach" ("journey", "createdAt");
            CREATE INDEX IF NOT EXISTS "SupportOutreach_phone_createdAt_idx" ON "SupportOutreach" ("phone", "createdAt");
            CREATE INDEX IF NOT EXISTS "SupportOutreach_conversationId_createdAt_idx" ON "SupportOutreach" ("conversationId", "createdAt");
            CREATE INDEX IF NOT EXISTS "SupportOutreach_createdAt_idx" ON "SupportOutreach" ("createdAt");

            REVOKE ALL ON "SupportConsent", "SupportOutreach" FROM PUBLIC;
            DO $$ BEGIN
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orvya_app') THEN
                EXECUTE 'REVOKE ALL ON "SupportConsent", "SupportOutreach" FROM orvya_app';
              END IF;
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orvya_admin') THEN
                EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON "SupportConsent", "SupportOutreach" TO orvya_admin';
              END IF;
            END $$;
        SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            DROP TABLE IF EXISTS "SupportOutreach";
            DROP TABLE IF EXISTS "SupportConsent";
        SQL);
    }
};
