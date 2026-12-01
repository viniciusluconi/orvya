<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Remoção do assistente de IA do Atendimento e do chat do site e do app (01/12/2026). O atendimento humano pelo
 * WhatsApp e as mensagens automáticas continuam.
 *
 * - Apaga as conversas dos canais SITE e APP, com as mensagens (em cascata), e os contatos que só tinham conversas
 *   nesses canais. O contato que também conversa pelo WhatsApp fica, sem o vínculo `APP` (perde o usuário; o WhatsApp
 *   refaz o vínculo pelo celular na próxima mensagem). Os registros de auditoria das conversas apagadas ficam.
 * - Derruba "SupportVerification", "SupportAction" e "SupportAiCall" (criadas em 2026_11_16_100000) e as colunas de
 *   "SupportConversation" que só serviam ao assistente ou aos canais do site e do app: "assistantState",
 *   "verifiedUserId", "verifiedAt", "nudgedAt", "typingUntil", "visitorTokenHash" (com o índice único) e "origin".
 * - As regras do banco passam a aceitar só o canal WHATSAPP e os vínculos PHONE_MATCH e VERIFIED (os confirmados pelo
 *   assistente continuam valendo).
 * - Apaga os ajustes do assistente e do chat do site em "GlobalSetting" (`support.assistant`,
 *   `support.assistant.budgetNotice` e `support.siteChat`).
 *
 * Tudo numa transação só (várias instruções na mesma chamada). A conversa "AI" continua sendo o atendimento
 * automático, agora só com as respostas automáticas sem IA.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            DELETE FROM "SupportContact" c
              WHERE EXISTS (SELECT 1 FROM "SupportConversation" v WHERE v."contactId" = c."id" AND v."channel" IN ('SITE', 'APP'))
                AND NOT EXISTS (SELECT 1 FROM "SupportConversation" v WHERE v."contactId" = c."id" AND v."channel" NOT IN ('SITE', 'APP'));
            DELETE FROM "SupportConversation" WHERE "channel" IN ('SITE', 'APP');
            UPDATE "SupportContact" SET "userId" = NULL, "userLink" = NULL WHERE "userLink" = 'APP';

            DROP TABLE IF EXISTS "SupportAiCall";
            DROP TABLE IF EXISTS "SupportAction";
            DROP TABLE IF EXISTS "SupportVerification";

            ALTER TABLE "SupportConversation"
              DROP COLUMN IF EXISTS "assistantState",
              DROP COLUMN IF EXISTS "verifiedUserId",
              DROP COLUMN IF EXISTS "verifiedAt",
              DROP COLUMN IF EXISTS "nudgedAt",
              DROP COLUMN IF EXISTS "typingUntil",
              DROP COLUMN IF EXISTS "visitorTokenHash",
              DROP COLUMN IF EXISTS "origin";

            ALTER TABLE "SupportConversation" DROP CONSTRAINT IF EXISTS "SupportConversation_channel_check";
            ALTER TABLE "SupportConversation" ADD CONSTRAINT "SupportConversation_channel_check" CHECK ("channel" IN ('WHATSAPP'));
            ALTER TABLE "SupportContact" DROP CONSTRAINT IF EXISTS "SupportContact_userLink_check";
            ALTER TABLE "SupportContact" ADD CONSTRAINT "SupportContact_userLink_check"
              CHECK ("userLink" IS NULL OR "userLink" IN ('PHONE_MATCH', 'VERIFIED'));

            DELETE FROM "GlobalSetting" WHERE "key" IN ('support.assistant', 'support.assistant.budgetNotice', 'support.siteChat');
        SQL);
    }

    public function down(): void
    {
        // As conversas, as tabelas e os ajustes apagados não voltam; só as regras e as colunas, vazias.
        DB::connection('owner')->unprepared(<<<'SQL'
            ALTER TABLE "SupportConversation" DROP CONSTRAINT IF EXISTS "SupportConversation_channel_check";
            ALTER TABLE "SupportConversation" ADD CONSTRAINT "SupportConversation_channel_check" CHECK ("channel" IN ('WHATSAPP', 'SITE', 'APP'));
            ALTER TABLE "SupportContact" DROP CONSTRAINT IF EXISTS "SupportContact_userLink_check";
            ALTER TABLE "SupportContact" ADD CONSTRAINT "SupportContact_userLink_check"
              CHECK ("userLink" IS NULL OR "userLink" IN ('PHONE_MATCH', 'VERIFIED', 'APP'));

            ALTER TABLE "SupportConversation"
              ADD COLUMN IF NOT EXISTS "assistantState" JSONB,
              ADD COLUMN IF NOT EXISTS "verifiedUserId" TEXT,
              ADD COLUMN IF NOT EXISTS "verifiedAt" TIMESTAMP(3),
              ADD COLUMN IF NOT EXISTS "nudgedAt" TIMESTAMP(3),
              ADD COLUMN IF NOT EXISTS "typingUntil" TIMESTAMP(3),
              ADD COLUMN IF NOT EXISTS "visitorTokenHash" TEXT,
              ADD COLUMN IF NOT EXISTS "origin" JSONB;
            CREATE UNIQUE INDEX IF NOT EXISTS "SupportConversation_visitorTokenHash_key" ON "SupportConversation" ("visitorTokenHash");
        SQL);
    }
};
