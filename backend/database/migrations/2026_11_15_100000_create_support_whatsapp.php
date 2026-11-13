<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Atendimento da plataforma (Super Admin › Atendimento) e o canal WhatsApp (Cloud API da Meta).
 *
 * - "SupportContact": a pessoa atendida, a mesma em todos os canais. O vínculo com um usuário do Orvya pelo celular é
 *   só uma pista (`userLink` PHONE_MATCH); a identidade só vale confirmada (`VERIFIED`, fase 2).
 * - "SupportConversation": uma por canal e chave (`wa:<número no formato da Cloud API>` ou `bsuid:<BSUID>`), com quem
 *   atende (IA ou equipe), a janela de 24 h do WhatsApp e o ciclo do atendimento. `typingUntil`, `visitorTokenHash` e
 *   `origin` ficam reservados para os canais do site e do app.
 * - "SupportMessage": a linha do tempo de todos os canais. `seq` (identity) dá a ordem e o "respondida até": o id cuid
 *   não é sequencial. `wamid` único torna a reentrega do webhook idempotente.
 * - "WhatsAppTemplate": os modelos de mensagem da conta, sincronizados com a Meta.
 *
 * Tabelas de plataforma, sem "tenantId": fechadas para o orvya_app (também em rls.sql) e acessadas só pelo
 * orvya_admin. Nenhuma guarda dados dos escritórios.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            CREATE TABLE IF NOT EXISTS "SupportContact" (
              "id" TEXT NOT NULL,
              "name" TEXT,
              "nameSource" TEXT,
              "profileName" TEXT,
              "email" TEXT,
              "phone" TEXT,
              "waId" TEXT,
              "bsuid" TEXT,
              "username" TEXT,
              "userId" TEXT,
              "userLink" TEXT,
              "firstSeenAt" TIMESTAMP(3),
              "lastSeenAt" TIMESTAMP(3),
              "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "SupportContact_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "SupportContact_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
              CONSTRAINT "SupportContact_nameSource_check" CHECK ("nameSource" IS NULL OR "nameSource" IN ('MANUAL', 'USER', 'SIGNUP', 'WHATSAPP')),
              CONSTRAINT "SupportContact_userLink_check" CHECK ("userLink" IS NULL OR "userLink" IN ('PHONE_MATCH', 'VERIFIED'))
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "SupportContact_phone_key" ON "SupportContact" ("phone");
            CREATE UNIQUE INDEX IF NOT EXISTS "SupportContact_bsuid_key" ON "SupportContact" ("bsuid");
            CREATE INDEX IF NOT EXISTS "SupportContact_userId_idx" ON "SupportContact" ("userId");

            CREATE TABLE IF NOT EXISTS "SupportConversation" (
              "id" TEXT NOT NULL,
              "channel" TEXT NOT NULL,
              "channelKey" TEXT NOT NULL,
              "contactId" TEXT NOT NULL,
              "phoneNumberId" TEXT,
              "mode" TEXT NOT NULL DEFAULT 'AI',
              "assignedToId" TEXT,
              "handoffReason" TEXT,
              "handoffAt" TIMESTAMP(3),
              "verifiedUserId" TEXT,
              "verifiedAt" TIMESTAMP(3),
              "lastInboundAt" TIMESTAMP(3),
              "lastMessageAt" TIMESTAMP(3),
              "lastPreview" TEXT,
              "lastDirection" TEXT,
              "unread" INTEGER NOT NULL DEFAULT 0,
              "answeredSeq" BIGINT,
              "teamNotifiedAt" TIMESTAMP(3),
              "openedAt" TIMESTAMP(3),
              "nudgedAt" TIMESTAMP(3),
              "ratingRequestedAt" TIMESTAMP(3),
              "closedAt" TIMESTAMP(3),
              "rating" INTEGER,
              "ratingComment" TEXT,
              "typingUntil" TIMESTAMP(3),
              "visitorTokenHash" TEXT,
              "origin" JSONB,
              "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "SupportConversation_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "SupportConversation_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "SupportContact"("id") ON DELETE CASCADE ON UPDATE CASCADE,
              CONSTRAINT "SupportConversation_assignedToId_fkey" FOREIGN KEY ("assignedToId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
              CONSTRAINT "SupportConversation_verifiedUserId_fkey" FOREIGN KEY ("verifiedUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
              CONSTRAINT "SupportConversation_channel_check" CHECK ("channel" IN ('WHATSAPP', 'SITE', 'APP')),
              CONSTRAINT "SupportConversation_mode_check" CHECK ("mode" IN ('AI', 'HUMAN')),
              CONSTRAINT "SupportConversation_lastDirection_check" CHECK ("lastDirection" IS NULL OR "lastDirection" IN ('IN', 'OUT')),
              CONSTRAINT "SupportConversation_rating_check" CHECK ("rating" IS NULL OR "rating" BETWEEN 1 AND 5)
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "SupportConversation_channel_channelKey_key" ON "SupportConversation" ("channel", "channelKey");
            CREATE UNIQUE INDEX IF NOT EXISTS "SupportConversation_visitorTokenHash_key" ON "SupportConversation" ("visitorTokenHash");
            CREATE INDEX IF NOT EXISTS "SupportConversation_contactId_idx" ON "SupportConversation" ("contactId");
            CREATE INDEX IF NOT EXISTS "SupportConversation_lastMessageAt_idx" ON "SupportConversation" ("lastMessageAt");
            CREATE INDEX IF NOT EXISTS "SupportConversation_mode_assignedToId_idx" ON "SupportConversation" ("mode", "assignedToId");

            CREATE TABLE IF NOT EXISTS "SupportMessage" (
              "id" TEXT NOT NULL,
              "seq" BIGINT GENERATED ALWAYS AS IDENTITY,
              "conversationId" TEXT NOT NULL,
              "direction" TEXT NOT NULL,
              "author" TEXT NOT NULL,
              "senderId" TEXT,
              "action" TEXT,
              "type" TEXT NOT NULL DEFAULT 'text',
              "body" TEXT,
              "media" JSONB,
              "interactive" JSONB,
              "templateName" TEXT,
              "templateLanguage" TEXT,
              "intent" TEXT,
              "contextWamid" TEXT,
              "wamid" TEXT,
              "waId" TEXT,
              "bsuid" TEXT,
              "phoneNumberId" TEXT,
              "status" TEXT,
              "errorCode" TEXT,
              "error" TEXT,
              "pricingCategory" TEXT,
              "pricingType" TEXT,
              "billable" BOOLEAN,
              "sentAt" TIMESTAMP(3),
              "deliveredAt" TIMESTAMP(3),
              "readAt" TIMESTAMP(3),
              "failedAt" TIMESTAMP(3),
              "answered" BOOLEAN NOT NULL DEFAULT false,
              "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "SupportMessage_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "SupportMessage_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "SupportConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE,
              CONSTRAINT "SupportMessage_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
              CONSTRAINT "SupportMessage_direction_check" CHECK ("direction" IN ('IN', 'OUT')),
              CONSTRAINT "SupportMessage_author_check" CHECK ("author" IN ('CONTACT', 'AI', 'TEAM', 'SYSTEM'))
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "SupportMessage_seq_key" ON "SupportMessage" ("seq");
            CREATE UNIQUE INDEX IF NOT EXISTS "SupportMessage_wamid_key" ON "SupportMessage" ("wamid");
            CREATE INDEX IF NOT EXISTS "SupportMessage_conversationId_seq_idx" ON "SupportMessage" ("conversationId", "seq");
            CREATE INDEX IF NOT EXISTS "SupportMessage_createdAt_idx" ON "SupportMessage" ("createdAt");

            CREATE TABLE IF NOT EXISTS "WhatsAppTemplate" (
              "id" TEXT NOT NULL,
              "metaId" TEXT,
              "name" TEXT NOT NULL,
              "language" TEXT NOT NULL,
              "category" TEXT NOT NULL DEFAULT 'UTILITY',
              "status" TEXT NOT NULL DEFAULT 'PENDING',
              "parameterFormat" TEXT,
              "components" JSONB NOT NULL DEFAULT '[]',
              "variables" JSONB,
              "quality" TEXT,
              "rejectedReason" TEXT,
              "statusDetail" TEXT,
              "createdById" TEXT,
              "syncedAt" TIMESTAMP(3),
              "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "WhatsAppTemplate_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "WhatsAppTemplate_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "WhatsAppTemplate_name_language_key" ON "WhatsAppTemplate" ("name", "language");
            CREATE UNIQUE INDEX IF NOT EXISTS "WhatsAppTemplate_metaId_key" ON "WhatsAppTemplate" ("metaId");

            REVOKE ALL ON "SupportContact", "SupportConversation", "SupportMessage", "WhatsAppTemplate" FROM PUBLIC;
            DO $$ BEGIN
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orvya_app') THEN
                EXECUTE 'REVOKE ALL ON "SupportContact", "SupportConversation", "SupportMessage", "WhatsAppTemplate" FROM orvya_app';
                EXECUTE 'REVOKE ALL ON SEQUENCE "SupportMessage_seq_seq" FROM orvya_app';
              END IF;
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orvya_admin') THEN
                EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON "SupportContact", "SupportConversation", "SupportMessage", "WhatsAppTemplate" TO orvya_admin';
                EXECUTE 'GRANT USAGE, SELECT ON SEQUENCE "SupportMessage_seq_seq" TO orvya_admin';
              END IF;
            END $$;
        SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            DROP TABLE IF EXISTS "SupportMessage";
            DROP TABLE IF EXISTS "SupportConversation";
            DROP TABLE IF EXISTS "SupportContact";
            DROP TABLE IF EXISTS "WhatsAppTemplate";
        SQL);
    }
};
