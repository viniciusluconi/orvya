<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/** Suporte pelo Chatwoot (`supportChat` do /auth/me) e o Atendimento próprio removido (08/12/2026). */
class SupportChatTest extends TestCase
{
    public function test_chat_do_app_e_do_super_admin_pelo_chatwoot_com_o_hmac_do_usuario(): void
    {
        $owner = $this->createTenantWithOwner();
        $admin = $this->createSuperAdmin();
        $this->assertNull($owner['client']->get('/auth/me')->assertOk()->json('supportChat'), 'sem configuração: sem chat');

        config(['orvya.support_chatwoot' => ['url' => 'https://chat.exemplo.com', 'website_token' => 'token-do-site', 'hmac_token' => 'segredo']]);
        foreach ([$owner, $admin] as $account) {
            $this->assertSame([
                'baseUrl' => 'https://chat.exemplo.com',
                'websiteToken' => 'token-do-site',
                'identifier' => $account['user']->id,
                'identifierHash' => hash_hmac('sha256', $account['user']->id, 'segredo'),
            ], $account['client']->get('/auth/me')->assertOk()->json('supportChat'));
        }

        config(['orvya.support_chatwoot.hmac_token' => null]);
        $this->assertNull($owner['client']->get('/auth/me')->assertOk()->json('supportChat'), 'configuração incompleta: sem chat');
    }

    public function test_rotas_e_tabelas_do_atendimento_removidas(): void
    {
        $admin = $this->createSuperAdmin();
        foreach (['/superadmin/support/conversations', '/superadmin/support/inboxes', '/superadmin/integrations/whatsapp', '/superadmin/captain/assistants', '/me/whatsapp', '/webhooks/whatsapp', '/widget/messages'] as $path) {
            $this->assertSame(404, $admin['client']->get($path)->status(), $path);
        }
        // `CaptainAssistant` saiu desta lista: o nome voltou, com outro dono, na base de conhecimento do Captain
        // (migrations de 08/12/2026). O que o Atendimento removido deixaria para trás são as tabelas Support* e
        // WhatsApp*, e a rota dos assistentes de caixa de entrada, conferida acima.
        $tables = DB::connection('owner')->select("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND (table_name LIKE 'Support%' OR table_name LIKE 'WhatsApp%')");
        $this->assertSame([], $tables);
    }
}
