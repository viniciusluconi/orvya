<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * E-mail pela API da Hostinger (Agentic Mail): endereços bloqueados por devolução ("EmailSuppression"), mensagens
 * recebidas na caixa de envio já classificadas ("EmailInbound") e o canal
 * EMAIL no Atendimento. Tabelas de plataforma, sem "tenantId": fechadas para o orvya_app pelo rls.sql (REVOKE geral de
 * quem não tem RLS) e acessadas só pelo orvya_admin.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            CREATE TABLE IF NOT EXISTS "EmailSuppression" (
              "id" TEXT NOT NULL,
              "email" TEXT NOT NULL,
              "reason" TEXT NOT NULL,
              "detail" TEXT,
              "bounceCount" INTEGER NOT NULL DEFAULT 0,
              "lastEventAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "suppressedUntil" TIMESTAMP(3),
              "active" BOOLEAN NOT NULL DEFAULT true,
              "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "EmailSuppression_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "EmailSuppression_reason_check" CHECK ("reason" IN ('HARD_BOUNCE', 'SOFT_BOUNCE', 'MANUAL'))
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "EmailSuppression_email_key" ON "EmailSuppression" ("email");
            CREATE INDEX IF NOT EXISTS "EmailSuppression_active_lastEventAt_idx" ON "EmailSuppression" ("active", "lastEventAt");

            CREATE TABLE IF NOT EXISTS "EmailInbound" (
              "id" TEXT NOT NULL,
              "uid" INTEGER NOT NULL,
              "messageId" TEXT NOT NULL,
              "fromEmail" TEXT,
              "fromName" TEXT,
              "toEmails" TEXT,
              "subject" TEXT,
              "kind" TEXT NOT NULL,
              "bounceEmail" TEXT,
              "bounceStatus" TEXT,
              "bounceDetail" TEXT,
              "receivedAt" TIMESTAMP(3),
              "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "EmailInbound_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "EmailInbound_kind_check" CHECK ("kind" IN ('BOUNCE', 'AUTO_REPLY', 'SUPPORT', 'OTHER'))
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "EmailInbound_messageId_key" ON "EmailInbound" ("messageId");
            CREATE INDEX IF NOT EXISTS "EmailInbound_kind_createdAt_idx" ON "EmailInbound" ("kind", "createdAt");

            ALTER TABLE "SupportConversation" DROP CONSTRAINT IF EXISTS "SupportConversation_channel_check";
            ALTER TABLE "SupportConversation" ADD CONSTRAINT "SupportConversation_channel_check" CHECK ("channel" IN ('WHATSAPP', 'SITE', 'APP', 'EMAIL'));
            CREATE INDEX IF NOT EXISTS "SupportContact_email_idx" ON "SupportContact" (lower("email"));

            REVOKE ALL ON "EmailSuppression", "EmailInbound" FROM orvya_app;
        SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            DROP TABLE IF EXISTS "EmailSuppression";
            DROP TABLE IF EXISTS "EmailInbound";
            DROP INDEX IF EXISTS "SupportContact_email_idx";
        SQL);
    }
};
