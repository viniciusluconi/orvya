<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Caixas de entrada do Atendimento, no método do Chatwoot (04/12/2026).
 *
 * - "SupportInbox": a caixa do WhatsApp da plataforma (uma só, criada aqui com as conversas que já existem) e as caixas
 *   de website (widget para sites e apps, cada uma com o seu token público, o segredo do HMAC cifrado, os domínios
 *   permitidos e os ajustes do widget).
 * - "SupportContactInbox": o visitante de cada widget (o contato e o identificador do navegador).
 * - "SupportConversation": a caixa (`inboxId`), o "digitando…" dos dois lados, quando o visitante viu a conversa e o
 *   `meta` do widget (página de início e o formulário inicial). O canal passa a aceitar WEBSITE.
 * - "SupportContact": `identifier` (o usuário no site ou app, pelo `setUser`) e `customAttributes`; o vínculo com o
 *   usuário do Orvya aceita WIDGET (identidade confirmada pelo HMAC no app) e o nome, a origem WIDGET.
 *
 * Tabelas de plataforma, fechadas para o orvya_app (também em rls.sql), acesso só pelo orvya_admin.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            CREATE TABLE IF NOT EXISTS "SupportInbox" (
              "id" TEXT NOT NULL,
              "channel" TEXT NOT NULL,
              "name" TEXT NOT NULL,
              "websiteToken" TEXT,
              "hmacSecretEnc" TEXT,
              "hmacMandatory" BOOLEAN NOT NULL DEFAULT false,
              "allowedDomains" JSONB NOT NULL DEFAULT '[]',
              "allowMobileWebview" BOOLEAN NOT NULL DEFAULT false,
              "settings" JSONB NOT NULL DEFAULT '{}',
              "enabled" BOOLEAN NOT NULL DEFAULT true,
              "position" INTEGER NOT NULL DEFAULT 0,
              "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "SupportInbox_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "SupportInbox_channel_check" CHECK ("channel" IN ('WHATSAPP', 'WEBSITE')),
              CONSTRAINT "SupportInbox_token_check" CHECK (("channel" = 'WEBSITE') = ("websiteToken" IS NOT NULL))
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "SupportInbox_websiteToken_key" ON "SupportInbox" ("websiteToken");
            CREATE INDEX IF NOT EXISTS "SupportInbox_channel_idx" ON "SupportInbox" ("channel");
            CREATE UNIQUE INDEX IF NOT EXISTS "SupportInbox_whatsapp_key" ON "SupportInbox" ("channel") WHERE "channel" = 'WHATSAPP';

            CREATE TABLE IF NOT EXISTS "SupportContactInbox" (
              "id" TEXT NOT NULL,
              "contactId" TEXT NOT NULL,
              "inboxId" TEXT NOT NULL,
              "sourceId" TEXT NOT NULL,
              "hmacVerified" BOOLEAN NOT NULL DEFAULT false,
              "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "SupportContactInbox_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "SupportContactInbox_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "SupportContact"("id") ON DELETE CASCADE ON UPDATE CASCADE,
              CONSTRAINT "SupportContactInbox_inboxId_fkey" FOREIGN KEY ("inboxId") REFERENCES "SupportInbox"("id") ON DELETE CASCADE ON UPDATE CASCADE
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "SupportContactInbox_inboxId_sourceId_key" ON "SupportContactInbox" ("inboxId", "sourceId");
            CREATE INDEX IF NOT EXISTS "SupportContactInbox_contactId_idx" ON "SupportContactInbox" ("contactId");

            ALTER TABLE "SupportConversation"
              ADD COLUMN IF NOT EXISTS "inboxId" TEXT,
              ADD COLUMN IF NOT EXISTS "typingUntil" TIMESTAMP(3),
              ADD COLUMN IF NOT EXISTS "contactTypingUntil" TIMESTAMP(3),
              ADD COLUMN IF NOT EXISTS "contactSeenAt" TIMESTAMP(3),
              ADD COLUMN IF NOT EXISTS "meta" JSONB;
            ALTER TABLE "SupportConversation" DROP CONSTRAINT IF EXISTS "SupportConversation_inboxId_fkey";
            ALTER TABLE "SupportConversation" ADD CONSTRAINT "SupportConversation_inboxId_fkey"
              FOREIGN KEY ("inboxId") REFERENCES "SupportInbox"("id") ON DELETE SET NULL ON UPDATE CASCADE;
            CREATE INDEX IF NOT EXISTS "SupportConversation_inboxId_lastMessageAt_idx" ON "SupportConversation" ("inboxId", "lastMessageAt");
            ALTER TABLE "SupportConversation" DROP CONSTRAINT IF EXISTS "SupportConversation_channel_check";
            ALTER TABLE "SupportConversation" ADD CONSTRAINT "SupportConversation_channel_check" CHECK ("channel" IN ('WHATSAPP', 'WEBSITE'));

            ALTER TABLE "SupportContact"
              ADD COLUMN IF NOT EXISTS "identifier" TEXT,
              ADD COLUMN IF NOT EXISTS "customAttributes" JSONB;
            CREATE UNIQUE INDEX IF NOT EXISTS "SupportContact_identifier_key" ON "SupportContact" ("identifier");
            ALTER TABLE "SupportContact" DROP CONSTRAINT IF EXISTS "SupportContact_userLink_check";
            ALTER TABLE "SupportContact" ADD CONSTRAINT "SupportContact_userLink_check"
              CHECK ("userLink" IS NULL OR "userLink" IN ('PHONE_MATCH', 'VERIFIED', 'WIDGET'));
            ALTER TABLE "SupportContact" DROP CONSTRAINT IF EXISTS "SupportContact_nameSource_check";
            ALTER TABLE "SupportContact" ADD CONSTRAINT "SupportContact_nameSource_check"
              CHECK ("nameSource" IS NULL OR "nameSource" IN ('MANUAL', 'USER', 'SIGNUP', 'WHATSAPP', 'WIDGET'));

            -- A caixa do WhatsApp com as conversas de antes.
            INSERT INTO "SupportInbox" ("id", "channel", "name", "position", "updatedAt")
              VALUES ('inbox-whatsapp', 'WHATSAPP', 'WhatsApp', 0, CURRENT_TIMESTAMP)
              ON CONFLICT DO NOTHING;
            UPDATE "SupportConversation" SET "inboxId" = (SELECT "id" FROM "SupportInbox" WHERE "channel" = 'WHATSAPP' LIMIT 1)
              WHERE "channel" = 'WHATSAPP' AND "inboxId" IS NULL;

            REVOKE ALL ON "SupportInbox", "SupportContactInbox" FROM PUBLIC;
            DO $$ BEGIN
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orvya_app') THEN
                EXECUTE 'REVOKE ALL ON "SupportInbox", "SupportContactInbox" FROM orvya_app';
              END IF;
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orvya_admin') THEN
                EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON "SupportInbox", "SupportContactInbox" TO orvya_admin';
              END IF;
            END $$;
        SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            DELETE FROM "SupportConversation" WHERE "channel" = 'WEBSITE';
            ALTER TABLE "SupportConversation" DROP CONSTRAINT IF EXISTS "SupportConversation_channel_check";
            ALTER TABLE "SupportConversation" ADD CONSTRAINT "SupportConversation_channel_check" CHECK ("channel" IN ('WHATSAPP'));
            UPDATE "SupportContact" SET "userId" = NULL, "userLink" = NULL WHERE "userLink" = 'WIDGET';
            ALTER TABLE "SupportContact" DROP CONSTRAINT IF EXISTS "SupportContact_userLink_check";
            ALTER TABLE "SupportContact" ADD CONSTRAINT "SupportContact_userLink_check"
              CHECK ("userLink" IS NULL OR "userLink" IN ('PHONE_MATCH', 'VERIFIED'));
            UPDATE "SupportContact" SET "nameSource" = NULL WHERE "nameSource" = 'WIDGET';
            ALTER TABLE "SupportContact" DROP CONSTRAINT IF EXISTS "SupportContact_nameSource_check";
            ALTER TABLE "SupportContact" ADD CONSTRAINT "SupportContact_nameSource_check"
              CHECK ("nameSource" IS NULL OR "nameSource" IN ('MANUAL', 'USER', 'SIGNUP', 'WHATSAPP'));
            DROP INDEX IF EXISTS "SupportContact_identifier_key";
            ALTER TABLE "SupportContact" DROP COLUMN IF EXISTS "identifier", DROP COLUMN IF EXISTS "customAttributes";
            ALTER TABLE "SupportConversation" DROP CONSTRAINT IF EXISTS "SupportConversation_inboxId_fkey";
            DROP INDEX IF EXISTS "SupportConversation_inboxId_lastMessageAt_idx";
            ALTER TABLE "SupportConversation"
              DROP COLUMN IF EXISTS "inboxId",
              DROP COLUMN IF EXISTS "typingUntil",
              DROP COLUMN IF EXISTS "contactTypingUntil",
              DROP COLUMN IF EXISTS "contactSeenAt",
              DROP COLUMN IF EXISTS "meta";
            DROP TABLE IF EXISTS "SupportContactInbox";
            DROP TABLE IF EXISTS "SupportInbox";
        SQL);
    }
};
