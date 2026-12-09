<?php

use App\Core\Services\StorageService;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Remoção do Atendimento do Super Admin (08/12/2026): conversas, contatos, caixas de entrada, widget de site, WhatsApp da
 * plataforma, mensagens automáticas e os assistentes do Captain que respondiam nas caixas. O suporte passa a ser pelo
 * Chatwoot (SUPPORT_CHATWOOT_*). O Captain do app dos escritórios continua.
 *
 * Apaga em definitivo os arquivos das conversas no armazenamento (`platform/support/`), as tabelas "Support*",
 * "WhatsAppTemplate" e as do Captain ligadas às caixas, e os ajustes em "GlobalSetting". A auditoria fica.
 */
return new class extends Migration
{
    private const FILES_PREFIX = 'platform/support/';

    public function up(): void
    {
        $this->deleteFiles();
        DB::connection('owner')->unprepared(<<<'SQL'
            DROP TABLE IF EXISTS "SupportOutreach", "SupportConsent", "SupportNote", "SupportConversationLabel", "SupportLabel",
              "SupportMessage", "SupportContactInbox", "SupportConversation", "SupportContact", "SupportInbox", "WhatsAppTemplate",
              "CaptainSession", "CaptainMcpServer", "CaptainCustomTool", "CaptainScenario", "CaptainResponse", "CaptainDocument", "CaptainAssistant";

            DELETE FROM "GlobalSetting" WHERE "key" IN ('support.quickReplies', 'support.hours', 'support.outreach', 'whatsapp.cloud', 'whatsapp.snapshot', 'whatsapp.webhook');
            UPDATE "GlobalSetting" SET "value" = "value" - 'supportDays' WHERE "key" = 'retention';
            UPDATE "GlobalSetting" SET "value" = "value" - ARRAY['enabled', 'supportProvider', 'environmentId', 'sessionBudgetCents', 'monthlyLimitCents'] WHERE "key" = 'captain';
        SQL);
    }

    /** Antes das tabelas: com o armazenamento fora do ar, a migration para aqui e pode ser repetida sem perda. */
    private function deleteFiles(): void
    {
        if (! DB::connection('owner')->table('SupportMessage')->whereNotNull('media')->exists()) {
            return;
        }
        $storage = app(StorageService::class);
        do {
            $items = $storage->list(self::FILES_PREFIX)['items'];
            foreach ($items as $item) {
                $storage->remove($item['key']);
            }
        } while ($items !== []);
    }
};
