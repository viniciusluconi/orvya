<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Remove o assistente de IA (Otto), que não faz parte desta aplicação: conversas, ações, suporte,
 * lembretes, base de conhecimento, os campos de cupom e de escritório usados só por ele e a configuração global.
 * As migrations SQL originais (database/sql/migrations) seguem intactas como histórico.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            DROP TABLE IF EXISTS "AssistantSupportOperation", "AssistantSupportCase", "AssistantActionRequest",
                "AssistantMessage", "AssistantReminderDelivery", "AssistantKnowledgeArticle", "AssistantConversation" CASCADE;
            DROP TYPE IF EXISTS "AssistantConversationStatus", "AssistantMessageRole", "AssistantActionStatus";
            DROP INDEX IF EXISTS "Coupon_isActive_assistantEnabled_idx";
            ALTER TABLE "Coupon" DROP COLUMN IF EXISTS "assistantEnabled", DROP COLUMN IF EXISTS "assistantGuidance";
            ALTER TABLE "Tenant" DROP COLUMN IF EXISTS "supportTrialExtensions", DROP COLUMN IF EXISTS "supportTrialDays";
            DELETE FROM "GlobalSetting" WHERE key LIKE 'assistant.%';
            UPDATE "OutboundMessage" SET status = 'CANCELED', "error" = 'Assistente de IA removido'
                WHERE template LIKE 'assistant.%' AND status IN ('QUEUED', 'FAILED', 'SENDING');
        SQL);
    }

    public function down(): void
    {
        // Remoção definitiva: os dados do assistente não são recriados.
    }
};
