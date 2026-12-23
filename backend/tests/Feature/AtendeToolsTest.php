<?php

namespace Tests\Feature;

use App\Models\AuditLog;
use App\Models\OutboundMessage;
use App\Modules\SupportMcp\AtendeIdentity;
use App\Modules\SupportMcp\AtendeTools;
use App\Modules\SupportMcp\ToolDefinitions;
use Illuminate\Testing\TestResponse;
use stdClass;
use Tests\TestCase;

/** Ferramentas do atende.orvya.net: desligadas sem token, agem só como a pessoa identificada pelos cabeçalhos do Libredesk. */
class AtendeToolsTest extends TestCase
{
    private const TOKEN = 'token-do-atende';

    protected function setUp(): void
    {
        parent::setUp();
        config(['orvya.atende_tools_token_hash' => hash('sha256', self::TOKEN)]);
    }

    /**
     * @param  array<string, mixed>  $arguments
     * @param  array<string, string>  $headers
     */
    private function tool(string $name, array $arguments = [], array $headers = [], string $token = self::TOKEN): TestResponse
    {
        $server = ['CONTENT_TYPE' => 'application/json', 'HTTP_AUTHORIZATION' => "Bearer $token"];
        foreach ($headers as $header => $value) {
            $server['HTTP_'.strtoupper(str_replace('-', '_', $header))] = $value;
        }

        return $this->call('POST', "/api/v1/atende/ferramentas/$name", [], [], [], $server, json_encode($arguments === [] ? new stdClass : $arguments));
    }

    /**
     * Cabeçalhos que o Libredesk acrescenta. Ids altos e aleatórios: os limites ficam no Redis entre os testes.
     *
     * @param  array<string, string>  $extra
     * @return array<string, string>
     */
    private function contact(string $type = 'contact', array $extra = [], ?int $id = null): array
    {
        return ['X-Libredesk-Contact-Id' => (string) ($id ?? random_int(10_000_000, 999_999_999)), 'X-Libredesk-Contact-Type' => $type, 'X-Libredesk-Contact-Verified' => 'true'] + $extra;
    }

    private function sentCode(string $email): string
    {
        $mail = OutboundMessage::admin()->where('to', $email)->where('template', 'support.verification')->orderByDesc('createdAt')->orderByDesc('id')->firstOrFail();
        $this->assertSame(1, preg_match('#<strong[^>]*>(\d{6})</strong>#', (string) $mail->payload['html'], $m), 'E-mail sem código');

        return $m[1];
    }

    /** @param array<string, string> $contact */
    private function identify(array $contact, string $email): void
    {
        $this->tool('identificar_pessoa', ['email' => $email], $contact)->assertOk()->assertJsonPath('ok', true);
        $this->tool('confirmar_codigo', ['codigo' => $this->sentCode($email)], $contact)->assertOk()->assertJsonPath('resultado.confirmado', true);
    }

    public function test_nao_existe_sem_configuracao_e_exige_o_token(): void
    {
        $this->tool('resumo_da_conta', [], $this->contact(), 'outro')->assertStatus(401);
        $this->tool('excluir_escritorio', [], $this->contact())->assertStatus(404);
        $list = $this->withHeader('Authorization', 'Bearer '.self::TOKEN)->getJson('/api/v1/atende/ferramentas')->assertOk()->json('ferramentas');
        $this->assertCount(3 + count(ToolDefinitions::all()), $list);
        $this->assertSame(AtendeTools::names(), array_column($list, 'name'));
        foreach ($list as $tool) {
            $this->assertArrayNotHasKey('cliente', (array) $tool['parameters']['properties'], $tool['name']);
            $this->assertNotContains('cliente', $tool['parameters']['required'], $tool['name']);
        }
        config(['orvya.atende_tools_token_hash' => null]);
        $this->tool('resumo_da_conta', [], $this->contact())->assertStatus(404);
        $this->withHeader('Authorization', 'Bearer ')->getJson('/api/v1/atende/ferramentas')->assertStatus(404);
    }

    public function test_sem_identificacao_ignora_o_cliente_do_modelo_e_o_email_do_contato(): void
    {
        $owner = $this->createTenantWithOwner();
        foreach (['contact', 'visitor'] as $type) {
            $this->tool('resumo_da_conta', ['cliente' => $owner['email']], $this->contact($type, ['X-Libredesk-Contact-Email' => $owner['email']]))
                ->assertOk()->assertJsonPath('ok', false)->assertJsonPath('identificacao_necessaria', true);
        }
        $this->tool('resumo_da_conta', ['cliente' => $owner['user']->id])->assertOk()->assertJsonPath('ok', false);
        $this->tool('resumo_da_conta', [], ['X-Libredesk-Contact-Id' => '12', 'X-Libredesk-Contact-Type' => 'agent'])->assertOk()->assertJsonPath('ok', false);
    }

    public function test_o_codigo_por_email_liga_so_esta_conversa_a_conta(): void
    {
        $owner = $this->createTenantWithOwner();
        $contact = $this->contact();
        $this->tool('identificar_pessoa', ['email' => '  '.strtoupper($owner['email']).' '], $contact)->assertOk()->assertJsonPath('ok', true);
        $code = $this->sentCode($owner['email']);
        $this->assertStringContainsString('incorreto', $this->tool('confirmar_codigo', ['codigo' => $code === '000000' ? '111111' : '000000'], $contact)->json('erro'));
        $this->tool('confirmar_codigo', ['codigo' => substr($code, 0, 3).' '.substr($code, 3)], $contact)->assertOk()
            ->assertJsonPath('resultado.confirmado', true)->assertJsonPath('resultado.pessoa.email', $owner['email']);
        $this->assertStringContainsString('pendente', $this->tool('confirmar_codigo', ['codigo' => $code], $contact)->json('erro'));

        $summary = $this->tool('resumo_da_conta', ['cliente' => 'outra@teste.local'], $contact)->assertOk()->assertJsonPath('ok', true)->json('resultado');
        $this->assertSame($owner['email'], $summary['pessoa']['email']);
        $this->assertSame($owner['tenant']->name, $summary['escritorio_da_conversa']['nome']);
        $this->tool('resumo_da_conta', [], $this->contact())->assertJsonPath('identificacao_necessaria', true);
        $this->assertSame(1, AuditLog::admin()->where('action', 'support.identity')->where('entityId', $owner['user']->id)->count());

        $this->tool('esquecer_identidade', [], $contact)->assertOk()->assertJsonPath('ok', true);
        $this->tool('resumo_da_conta', [], $contact)->assertJsonPath('identificacao_necessaria', true);
    }

    public function test_email_sem_conta_ou_da_equipe_responde_igual_e_nunca_confere(): void
    {
        $expected = $this->tool('identificar_pessoa', ['email' => $this->createTenantWithOwner()['email']], $this->contact('visitor'))->assertOk()->json();
        $staff = $this->createSuperAdmin();
        foreach (['ninguem-'.self::uid().'@teste.local', $staff['email']] as $email) {
            $contact = $this->contact('visitor');
            $this->assertSame($expected, $this->tool('identificar_pessoa', ['email' => $email], $contact)->assertOk()->json());
            $this->assertSame(0, OutboundMessage::admin()->where('to', $email)->count());
            $this->assertStringContainsString('incorreto', $this->tool('confirmar_codigo', ['codigo' => '123456'], $contact)->json('erro'));
        }
        $this->assertStringContainsString('e-mail completo', $this->tool('identificar_pessoa', ['email' => 'sem-arroba'], $this->contact())->json('erro'));
    }

    public function test_o_codigo_cai_depois_de_tres_erros_e_o_envio_tem_limite_por_email(): void
    {
        $owner = $this->createTenantWithOwner();
        $contact = $this->contact();
        $this->tool('identificar_pessoa', ['email' => $owner['email']], $contact)->assertOk();
        $code = $this->sentCode($owner['email']);
        $wrong = $code === '999999' ? '888888' : '999999';
        for ($i = 0; $i < AtendeIdentity::CODE_ATTEMPTS; $i++) {
            $this->assertStringContainsString('incorreto', $this->tool('confirmar_codigo', ['codigo' => $wrong], $contact)->json('erro'));
        }
        $this->assertStringContainsString('cancelado', $this->tool('confirmar_codigo', ['codigo' => $code], $contact)->json('erro'));
        $this->assertStringContainsString('pendente', $this->tool('confirmar_codigo', ['codigo' => $code], $contact)->json('erro'));
        $this->tool('resumo_da_conta', [], $contact)->assertJsonPath('identificacao_necessaria', true);

        $this->tool('identificar_pessoa', ['email' => $owner['email']], $this->contact())->assertJsonPath('ok', true);
        $this->tool('identificar_pessoa', ['email' => $owner['email']], $this->contact())->assertJsonPath('ok', true);
        $this->assertStringContainsString('Muitas tentativas', $this->tool('identificar_pessoa', ['email' => $owner['email']], $this->contact())->json('erro'));
        $this->assertSame(3, OutboundMessage::admin()->where('to', $owner['email'])->where('template', 'support.verification')->count());
    }

    public function test_o_login_assinado_do_widget_identifica_e_um_id_externo_qualquer_nao(): void
    {
        $owner = $this->createTenantWithOwner();
        $signed = AtendeIdentity::externalIdFor($owner['user']->id);
        $this->tool('resumo_da_conta', [], $this->contact('contact', ['X-Libredesk-Contact-External-Id' => $signed]))
            ->assertJsonPath('ok', true)->assertJsonPath('resultado.pessoa.email', $owner['email']);
        foreach ([[$owner['user']->id, 'contact'], [$owner['user']->id.'.'.str_repeat('0', 64), 'contact'], [$signed, 'visitor'], [$signed.'.x', 'contact']] as [$external, $type]) {
            $this->tool('resumo_da_conta', [], $this->contact($type, ['X-Libredesk-Contact-External-Id' => $external]))->assertJsonPath('identificacao_necessaria', true);
        }
        $this->assertStringContainsString('login', $this->tool('esquecer_identidade', [], $this->contact('contact', ['X-Libredesk-Contact-External-Id' => $signed]))->json('resultado.orientacao'));
    }

    public function test_quem_abre_o_chat_logado_no_app_ja_chega_identificado(): void
    {
        config(['orvya.support_libredesk' => ['url' => 'https://atende.exemplo.com', 'inbox_id' => 'caixa-1', 'secret' => 'segredo']]);
        $owner = $this->createTenantWithOwner();
        [, $payload] = explode('.', $owner['client']->get('/auth/me')->assertOk()->json('supportChat.userJwt'));
        $external = json_decode(base64_decode(strtr($payload, '-_', '+/')), true)['external_user_id'];
        $this->tool('resumo_da_conta', [], $this->contact('contact', ['X-Libredesk-Contact-External-Id' => $external]))
            ->assertJsonPath('ok', true)->assertJsonPath('resultado.pessoa.email', $owner['email']);
    }

    public function test_a_equipe_do_orvya_nao_e_atendida_mesmo_com_login_assinado(): void
    {
        $staff = $this->createSuperAdmin();
        $answer = $this->tool('resumo_da_conta', [], $this->contact('contact', ['X-Libredesk-Contact-External-Id' => AtendeIdentity::externalIdFor($staff['user']->id)]))->assertOk();
        $this->assertFalse($answer->json('ok'));
        $this->assertStringContainsString('equipe do Orvya', $answer->json('erro'));
    }
}
