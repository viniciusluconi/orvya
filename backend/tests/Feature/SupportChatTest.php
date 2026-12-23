<?php

namespace Tests\Feature;

use App\Modules\SupportMcp\AtendeIdentity;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/** Suporte pelo Libredesk (`supportChat` do /auth/me, desde 10/12/2026) e o Atendimento próprio removido (08/12/2026). */
class SupportChatTest extends TestCase
{
    public function test_chat_do_app_e_do_super_admin_pelo_libredesk_com_o_jwt_do_usuario(): void
    {
        $owner = $this->createTenantWithOwner();
        $admin = $this->createSuperAdmin();
        $this->assertNull($owner['client']->get('/auth/me')->assertOk()->json('supportChat'), 'sem configuração: sem chat');

        config(['orvya.support_libredesk' => ['url' => 'https://atende.exemplo.com', 'inbox_id' => 'caixa-1', 'secret' => null]]);
        $this->assertSame(
            ['baseUrl' => 'https://atende.exemplo.com', 'inboxId' => 'caixa-1', 'userJwt' => null],
            $owner['client']->get('/auth/me')->assertOk()->json('supportChat'),
            'sem o segredo: visitante',
        );

        config(['orvya.support_libredesk.secret' => 'segredo']);
        foreach ([$owner, $admin] as $account) {
            $chat = $account['client']->get('/auth/me')->assertOk()->json('supportChat');
            [$header, $payload, $signature] = explode('.', $chat['userJwt']);
            $decode = static fn (string $part) => base64_decode(strtr($part, '-_', '+/'));
            $this->assertSame(hash_hmac('sha256', "$header.$payload", 'segredo', true), $decode($signature));
            $this->assertSame(['alg' => 'HS256', 'typ' => 'JWT'], json_decode($decode($header), true));
            $claims = json_decode($decode($payload), true);
            $this->assertSame(AtendeIdentity::externalIdFor($account['user']->id), $claims['external_user_id']);
            $this->assertSame($account['user']->email, $claims['email']);
            $this->assertGreaterThan(time(), $claims['exp']);
        }

        config(['orvya.support_libredesk.inbox_id' => null]);
        $this->assertNull($owner['client']->get('/auth/me')->assertOk()->json('supportChat'), 'configuração incompleta: sem chat');
    }

    public function test_rotas_e_tabelas_do_atendimento_removidas(): void
    {
        $admin = $this->createSuperAdmin();
        foreach (['/superadmin/support/conversations', '/superadmin/support/inboxes', '/superadmin/integrations/whatsapp', '/superadmin/captain/assistants', '/me/whatsapp', '/webhooks/whatsapp', '/widget/messages'] as $path) {
            $this->assertSame(404, $admin['client']->get($path)->status(), $path);
        }
        // `CaptainAssistant` saiu desta lista: o nome voltou, com outro dono, na base de conhecimento do Assistente
        // (migrations de 08/12/2026). O que o Atendimento removido deixaria para trás são as tabelas Support* e
        // WhatsApp*, e a rota dos assistentes de caixa de entrada, conferida acima.
        $tables = DB::connection('owner')->select("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND (table_name LIKE 'Support%' OR table_name LIKE 'WhatsApp%')");
        $this->assertSame([], $tables);
    }
}
