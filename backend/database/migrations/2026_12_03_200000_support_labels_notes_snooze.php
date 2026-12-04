<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Atendimento no método do app do Chatwoot (03/12/2026): etiquetas, notas internas e adiar.
 *
 * - "SupportLabel": etiquetas da equipe (nome único sem diferenciar maiúsculas, cor em hex e a ordem da lista).
 * - "SupportConversationLabel": as etiquetas de cada conversa.
 * - "SupportNote": nota interna na conversa, só para a equipe (nunca vai para a pessoa nem muda a última mensagem, as
 *   não lidas ou a janela do WhatsApp), com quem escreveu e os ids de quem foi @mencionado.
 * - "SupportConversation"."snoozedUntil": conversa adiada até essa hora (fora da fila e do contador até lá; volta antes
 *   se a pessoa escrever).
 *
 * Tabelas de plataforma, fechadas para o orvya_app (também em rls.sql), acesso só pelo orvya_admin.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            CREATE TABLE IF NOT EXISTS "SupportLabel" (
              "id" TEXT NOT NULL,
              "name" TEXT NOT NULL,
              "color" TEXT NOT NULL,
              "position" INTEGER NOT NULL DEFAULT 0,
              "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "SupportLabel_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "SupportLabel_color_check" CHECK ("color" ~ '^#[0-9a-f]{6}$')
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "SupportLabel_name_key" ON "SupportLabel" (lower("name"));

            CREATE TABLE IF NOT EXISTS "SupportConversationLabel" (
              "conversationId" TEXT NOT NULL,
              "labelId" TEXT NOT NULL,
              "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "SupportConversationLabel_pkey" PRIMARY KEY ("conversationId", "labelId"),
              CONSTRAINT "SupportConversationLabel_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "SupportConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE,
              CONSTRAINT "SupportConversationLabel_labelId_fkey" FOREIGN KEY ("labelId") REFERENCES "SupportLabel"("id") ON DELETE CASCADE ON UPDATE CASCADE
            );
            CREATE INDEX IF NOT EXISTS "SupportConversationLabel_labelId_idx" ON "SupportConversationLabel" ("labelId");

            CREATE TABLE IF NOT EXISTS "SupportNote" (
              "id" TEXT NOT NULL,
              "conversationId" TEXT NOT NULL,
              "authorId" TEXT,
              "body" TEXT NOT NULL,
              "mentions" JSONB,
              "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "SupportNote_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "SupportNote_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "SupportConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE,
              CONSTRAINT "SupportNote_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
            );
            CREATE INDEX IF NOT EXISTS "SupportNote_conversationId_createdAt_idx" ON "SupportNote" ("conversationId", "createdAt");

            ALTER TABLE "SupportConversation" ADD COLUMN IF NOT EXISTS "snoozedUntil" TIMESTAMP(3);
            CREATE INDEX IF NOT EXISTS "SupportConversation_snoozedUntil_idx" ON "SupportConversation" ("snoozedUntil");

            REVOKE ALL ON "SupportLabel", "SupportConversationLabel", "SupportNote" FROM PUBLIC;
            DO $$ BEGIN
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orvya_app') THEN
                EXECUTE 'REVOKE ALL ON "SupportLabel", "SupportConversationLabel", "SupportNote" FROM orvya_app';
              END IF;
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orvya_admin') THEN
                EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON "SupportLabel", "SupportConversationLabel", "SupportNote" TO orvya_admin';
              END IF;
            END $$;
        SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            DROP INDEX IF EXISTS "SupportConversation_snoozedUntil_idx";
            ALTER TABLE "SupportConversation" DROP COLUMN IF EXISTS "snoozedUntil";
            DROP TABLE IF EXISTS "SupportNote";
            DROP TABLE IF EXISTS "SupportConversationLabel";
            DROP TABLE IF EXISTS "SupportLabel";
        SQL);
    }
};
