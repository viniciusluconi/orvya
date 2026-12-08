<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Models\Contact;
use App\Models\Membership;
use App\Models\OutboundMessage;
use App\Models\PlatformInvoice;
use App\Models\Session;
use App\Models\Tenant;
use App\Models\User;
use App\Modules\SupportMcp\AppCatalog;
use App\Modules\SupportMcp\AssistantView;
use App\Modules\SupportMcp\Confirmation;
use App\Modules\SupportMcp\SupportPerson;
use App\Modules\SupportMcp\ToolDefinitions;
use Illuminate\Support\Carbon;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

/** Servidor MCP do atendimento: desligado sem token, age só como a pessoa confirmada e respeita os limites de dinheiro. */
class SupportMcpTest extends TestCase
{
    use PlanosFixtures;

    private const TOKEN = 'token-do-atendimento';

    protected function setUp(): void
    {
        parent::setUp();
        config(['orvya.support_mcp_token_hash' => hash('sha256', self::TOKEN)]);
    }

    /** @param array<string, mixed> $message */
    private function send(array $message, string $token = self::TOKEN): TestResponse
    {
        return $this->call('POST', '/api/v1/mcp/atendimento', [], [], [], ['CONTENT_TYPE' => 'application/json', 'HTTP_AUTHORIZATION' => "Bearer $token"], json_encode($message));
    }

    /** @param array<string, mixed> $params */
    private function rpc(string $method, array $params = [], string $token = self::TOKEN): TestResponse
    {
        return $this->send(['jsonrpc' => '2.0', 'id' => 'um', 'method' => $method, 'params' => $params], $token);
    }

    /** @param array<string, string> $arguments */
    private function raw(string $name, string $customer, array $arguments = []): array
    {
        return $this->rpc('tools/call', ['name' => $name, 'arguments' => ['cliente' => $customer] + $arguments])->assertOk()->json('result');
    }

    /** @param array<string, string> $arguments */
    private function tool(string $name, string $customer, array $arguments = []): array
    {
        $result = $this->raw($name, $customer, $arguments);
        $this->assertFalse($result['isError'], $result['content'][0]['text']);

        return json_decode($result['content'][0]['text'], true);
    }

    /** @param array<string, string> $arguments */
    private function refused(string $name, string $customer, array $arguments = []): string
    {
        $result = $this->raw($name, $customer, $arguments);
        $this->assertTrue($result['isError'], $result['content'][0]['text']);

        return $result['content'][0]['text'];
    }

    public function test_nao_existe_sem_configuracao_e_exige_o_token(): void
    {
        $this->rpc('tools/list', [], 'outro')->assertStatus(401)->assertHeader('WWW-Authenticate');
        $this->rpc('tools/list')->assertOk()->assertJsonCount(8, 'result.tools');
        config(['orvya.support_mcp_token_hash' => null]);
        $this->rpc('tools/list')->assertStatus(404);
        $this->rpc('tools/list', [], '')->assertStatus(404);
    }

    public function test_fala_o_protocolo(): void
    {
        $this->rpc('initialize', ['protocolVersion' => '2025-06-18'])->assertOk()->assertJsonPath('result.protocolVersion', '2025-06-18')->assertJsonPath('id', 'um');
        $this->send(['jsonrpc' => '2.0', 'method' => 'notifications/initialized'])->assertStatus(202);
        $this->rpc('server/discover')->assertOk()->assertJsonPath('error.code', -32601);
        $this->rpc('tools/call', ['name' => 'excluir_escritorio'])->assertOk()->assertJsonPath('error.code', -32602);
        $readOnly = array_column(array_filter(ToolDefinitions::all(), static fn ($tool) => $tool['annotations']['readOnlyHint']), 'name');
        $this->assertSame(['resumo_da_conta', 'diagnosticar_conta', 'consultar_app'], $readOnly);
    }

    public function test_o_catalogo_usa_rotas_que_existem_e_nao_exclui_nada(): void
    {
        $routes = collect(app('router')->getRoutes())->flatMap(static fn ($route) => array_map(static fn ($method) => $method.' '.$route->uri(), $route->methods()));
        $known = static fn (string $method, string $path) => $routes->contains("$method api/v1/".preg_replace('/\{id\}/', '{id}', $path))
            || $routes->contains(static fn ($route) => preg_replace('/\{\w+\}/', '{id}', $route) === "$method api/v1/$path");
        foreach (AppCatalog::AREAS as $name => $area) {
            foreach (array_filter([($area['list'] ?? null), ($area['item'] ?? null)]) as $path) {
                $this->assertTrue($known($path === ($area['list'] ?? null) ? ($area['method'] ?? 'GET') : 'GET', $path), "$name: $path");
            }
        }
        foreach (AppCatalog::ACTIONS as $name => $action) {
            $this->assertSame('POST', $action[0], $name);
            $this->assertTrue($known($action[0], $action[1]), "$name: $action[1]");
        }
    }

    public function test_encontra_pelo_login_assinado_ou_pelo_email_e_recusa_os_demais(): void
    {
        $owner = $this->createTenantWithOwner();
        foreach ([$owner['user']->id, strtoupper($owner['email'])] as $customer) {
            $summary = $this->tool('resumo_da_conta', $customer);
            $this->assertSame($owner['email'], $summary['pessoa']['email']);
            $this->assertSame($owner['tenant']->name, $summary['escritorio_da_conversa']['nome']);
        }
        $this->refused('resumo_da_conta', '');
        $this->assertStringContainsString('Não conclua que ela não tem conta', $this->refused('resumo_da_conta', 'ninguem@teste.local'));
        $this->assertStringContainsString('equipe do Orvya', $this->refused('resumo_da_conta', $this->createSuperAdmin()['email']));
    }

    public function test_consulta_com_as_permissoes_da_pessoa_e_so_no_escritorio_dela(): void
    {
        $owner = $this->createTenantWithOwner();
        $other = $this->createTenantWithOwner();
        $contact = $owner['client']->post('/contacts', ['kind' => 'PERSON', 'name' => 'Cliente Sigiloso'])->assertCreated()->json();
        $collaborator = $this->addMember($owner['tenant']->id, 'COLLABORATOR');

        $this->assertStringContainsString('Cliente Sigiloso', json_encode($this->tool('consultar_app', $owner['email'], ['area' => 'contatos', 'busca' => 'sigiloso'])));
        $this->assertSame('Cliente Sigiloso', $this->tool('consultar_app', $owner['email'], ['area' => 'contatos', 'id' => $contact['id']])['name']);
        $this->assertStringNotContainsString('Sigiloso', json_encode($this->tool('consultar_app', $other['email'], ['area' => 'contatos'])));
        $this->refused('consultar_app', $other['email'], ['area' => 'contatos', 'id' => $contact['id']]);
        $this->refused('consultar_app', $other['email'], ['area' => 'contatos', 'escritorio' => $owner['tenant']->name]);
        $this->assertStringContainsString('permissão', $this->refused('consultar_app', $collaborator['email'], ['area' => 'usuarios']));
        $this->refused('consultar_app', $owner['email'], ['area' => 'contatos', 'id' => '../superadmin/users']);
        $this->assertSame(1, Contact::admin()->where('name', 'Cliente Sigiloso')->where('tenantId', $owner['tenant']->id)->count());
    }

    public function test_a_pagina_seguinte_continua_de_onde_a_anterior_parou(): void
    {
        $owner = $this->createTenantWithOwner();
        for ($i = 1; $i <= 20; $i++) {
            $owner['client']->post('/contacts', ['kind' => 'PERSON', 'name' => sprintf('Contato %02d', $i)])->assertCreated();
        }
        $first = $this->tool('consultar_app', $owner['email'], ['area' => 'contatos']);
        $second = $this->tool('consultar_app', $owner['email'], ['area' => 'contatos', 'pagina' => $first['nextCursor']]);
        $names = array_column([...$first['items'], ...$second['items']], 'name');
        $this->assertSame(array_map(static fn ($i) => sprintf('Contato %02d', $i), range(1, 20)), $names);
    }

    public function test_a_sessao_temporaria_e_revogada_e_o_contexto_volta(): void
    {
        $owner = $this->createTenantWithOwner();
        $this->tool('consultar_app', $owner['email'], ['area' => 'perfil']);
        $sessions = Session::admin()->where('userId', $owner['user']->id)->where('userAgent', SupportPerson::USER_AGENT)->get();
        $this->assertCount(1, $sessions);
        $this->assertNotNull($sessions[0]->revokedAt);
        $this->assertNull(Ctx::get()->tenantId);
    }

    public function test_a_resposta_nao_leva_segredos_e_fica_curta(): void
    {
        $view = AssistantView::of(['icalToken' => 'x', 'apiKey' => 'y', 'vazio' => null, 'dia' => '2026-12-10T00:00:00.000Z', 'hora' => '2026-12-10T15:30:00.000Z', 'texto' => str_repeat('a', 5000), 'lista' => range(1, 40)]);
        $this->assertSame(['dia', 'hora', 'texto', 'lista'], array_keys($view));
        $this->assertSame('10/12/2026 (quinta)', $view['dia']);
        $this->assertSame('10/12/2026 12:30 (quinta)', $view['hora']);
        $this->assertLessThan(700, mb_strlen($view['texto']));
        $this->assertCount(16, $view['lista']);
        $owner = $this->createTenantWithOwner();
        $this->assertArrayNotHasKey('icalToken', $this->tool('consultar_app', $owner['email'], ['area' => 'preferencias']));
    }

    public function test_executa_no_app_o_que_a_pessoa_poderia_fazer(): void
    {
        $owner = $this->createTenantWithOwner();
        $this->setPlanFunctions($owner['tenant']->id, []);
        $member = $this->addMember($owner['tenant']->id, 'COLLABORATOR');
        $invite = $owner['client']->post('/office/members', ['name' => 'Convidada', 'email' => 'conv-'.self::uid().'@teste.local', 'profile' => 'COLLABORATOR'])->assertCreated()->json();
        $hash = Membership::admin()->find($invite['id'])->inviteTokenHash;

        $this->refused('executar_no_app', $member['email'], ['acao' => 'reenviar_convite_de_usuario', 'id' => $invite['id']]);
        $this->assertSame($hash, Membership::admin()->find($invite['id'])->inviteTokenHash);
        $this->assertTrue($this->tool('executar_no_app', $owner['email'], ['acao' => 'reenviar_convite_de_usuario', 'id' => $invite['id']])['feito']);
        $this->assertNotSame($hash, Membership::admin()->find($invite['id'])->inviteTokenHash);
        $this->refused('executar_no_app', $owner['email'], ['acao' => 'excluir_usuario', 'id' => $invite['id']]);
        $this->assertStringContainsString('data', $this->refused('executar_no_app', $owner['email'], ['acao' => 'remarcar_atividade', 'id' => 'x']));
    }

    public function test_corrige_o_acesso_da_propria_pessoa(): void
    {
        $owner = $this->createTenantWithOwner();
        User::admin()->where('id', $owner['user']->id)->update(['lockedUntil' => Carbon::now()->addHour(), 'failedLoginCount' => 9]);
        $problems = json_encode($this->tool('diagnosticar_conta', $owner['email']), JSON_UNESCAPED_UNICODE);
        $this->assertStringContainsString('login está bloqueado', $problems);

        $this->tool('corrigir_acesso', $owner['email'], ['acao' => 'desbloquear_login']);
        $this->assertNull(User::admin()->find($owner['user']->id)->lockedUntil);
        $this->assertSame($owner['email'], $this->tool('corrigir_acesso', $owner['email'], ['acao' => 'enviar_redefinicao_de_senha'])['enviado_para']);
        $this->assertSame(1, OutboundMessage::admin()->where('to', $owner['email'])->where('template', 'password.reset')->count());
        $this->refused('corrigir_acesso', $owner['email'], ['acao' => 'reenviar_meu_convite']);
        $this->tool('corrigir_acesso', $owner['email'], ['acao' => 'encerrar_todas_as_sessoes']);
        $this->assertSame(0, Session::admin()->where('userId', $owner['user']->id)->whereNull('revokedAt')->count());
    }

    public function test_so_administrador_trata_do_plano_e_so_das_faturas_do_escritorio(): void
    {
        $office = $this->ativo();
        $member = $this->addMember($office['tenant']->id, 'COORDINATOR');
        $other = $this->ativo();

        $this->assertStringContainsString($office['user']->name, $this->refused('cobranca_do_plano', $member['email'], ['acao' => 'listar_faturas']));
        $this->assertStringContainsString($office['first'], json_encode($this->tool('cobranca_do_plano', $office['email'], ['acao' => 'listar_faturas'])));
        $this->refused('cobranca_do_plano', $other['email'], ['acao' => 'conferir_pagamento', 'fatura_id' => $office['first']]);
        $this->refused('estornar_fatura', $other['email'], ['fatura_id' => $office['first'], 'motivo' => 'x']);
    }

    public function test_estorno_por_arrependimento_pede_confirmacao_e_encerra_o_plano(): void
    {
        $office = $this->ativo();
        $input = ['fatura_id' => $office['first'], 'motivo' => 'Não era o que eu esperava'];
        $preview = $this->tool('estornar_fatura', $office['email'], $input);
        $this->assertFalse($preview['feito']);
        $this->assertSame('RECEIVED', PlatformInvoice::admin()->find($office['first'])->status);

        $confirmed = $input + ['confirmado' => 'sim'];
        $this->assertStringContainsString('ainda não respondeu', $this->refused('estornar_fatura', $office['email'], $confirmed));
        $this->travel(Confirmation::MIN_SECONDS + 1)->seconds();
        // Na mensagem em que a pessoa confirma, o assistente pode pedir a mesma prévia outra vez
        $this->assertFalse($this->tool('estornar_fatura', $office['email'], $input)['feito']);
        $this->assertTrue($this->tool('estornar_fatura', $office['email'], $confirmed)['feito']);
        $this->assertSame('REFUNDED', PlatformInvoice::admin()->find($office['first'])->status);
        $this->assertSame('CANCELED', $this->sub($office)->status);
        $this->assertSame('CANCELED', $this->tenantRow($office)->status);
        $this->refused('estornar_fatura', $office['email'], $confirmed);
    }

    public function test_estorno_fora_do_prazo_ou_por_boleto_fica_para_a_equipe(): void
    {
        $office = $this->ativo();
        PlatformInvoice::admin()->where('id', $office['first'])->update(['paidAt' => Carbon::now()->subDays(8)]);
        $this->assertStringContainsString('só a equipe', $this->refused('estornar_fatura', $office['email'], ['fatura_id' => $office['first'], 'motivo' => 'x']));
        PlatformInvoice::admin()->where('id', $office['first'])->update(['paidAt' => Carbon::now(), 'billingType' => 'BOLETO']);
        $this->assertStringContainsString('boleto', $this->refused('estornar_fatura', $office['email'], ['fatura_id' => $office['first'], 'motivo' => 'x']));
    }

    public function test_cobranca_repetida_e_estornada_sem_encerrar_o_plano(): void
    {
        $office = $this->ativo();
        $first = PlatformInvoice::admin()->find($office['first']);
        $payment = $this->gateway()->createPayment(['customer' => $this->sub($office)->asaasCustomerId, 'billingType' => 'PIX', 'value' => (float) (string) $first->value, 'dueDate' => $first->dueDate->format('Y-m-d'), 'externalReference' => 'dup-'.self::uid()]);
        $duplicate = $first->replicate(['id', 'externalReference']);
        $duplicate->setConnection('admin')->fill(['asaasPaymentId' => $payment['id'], 'paidAt' => $first->paidAt->copy()->addMinute()])->save();
        $this->gateway()->simulate($payment['id'], 'PAYMENT_RECEIVED');
        PlatformInvoice::admin()->whereIn('id', [$first->id, $duplicate->id])->update(['paidAt' => Carbon::now()->subDays(20)]);
        PlatformInvoice::admin()->where('id', $duplicate->id)->update(['paidAt' => Carbon::now()->subDays(19)]);

        $this->refused('estornar_fatura', $office['email'], ['fatura_id' => $first->id, 'motivo' => 'x']);
        $input = ['fatura_id' => $duplicate->id, 'motivo' => 'Paguei duas vezes'];
        $this->tool('estornar_fatura', $office['email'], $input);
        $this->travel(Confirmation::MIN_SECONDS + 1)->seconds();
        $this->tool('estornar_fatura', $office['email'], $input + ['confirmado' => 'sim']);
        $this->assertSame('REFUNDED', PlatformInvoice::admin()->find($duplicate->id)->status);
        $this->assertSame('ACTIVE', $this->sub($office)->status);
    }

    public function test_mudar_plano_cancelar_e_desfazer(): void
    {
        $office = $this->ativo();
        $change = ['acao' => 'mudar_plano', 'plano' => 'BUSINESS'];
        $this->tool('alterar_assinatura', $office['email'], $change);
        $this->assertSame('PROFISSIONAL', $this->sub($office)->plan->code);
        $this->travel(Confirmation::MIN_SECONDS + 1)->seconds();
        $this->refused('alterar_assinatura', $office['email'], ['acao' => 'cancelar_renovacao', 'confirmado' => 'sim']);
        $this->tool('alterar_assinatura', $office['email'], $change + ['confirmado' => 'sim']);
        $this->assertSame('BUSINESS', $this->sub($office)->plan->code);

        $this->tool('alterar_assinatura', $office['email'], ['acao' => 'cancelar_renovacao']);
        $this->travel(Confirmation::MIN_SECONDS + 1)->seconds();
        $this->tool('alterar_assinatura', $office['email'], ['acao' => 'cancelar_renovacao', 'motivo' => 'Custo', 'confirmado' => 'sim']);
        $this->assertNotNull($this->sub($office)->cancelAt);
        $this->tool('alterar_assinatura', $office['email'], ['acao' => 'desfazer_cancelamento']);
        $this->assertNull($this->sub($office)->cancelAt);
    }

    public function test_teste_gratis_estendido_uma_vez(): void
    {
        $office = $this->trial();
        $before = $this->tenantRow($office)->trialEndsAt;
        $this->tool('alterar_assinatura', $office['email'], ['acao' => 'estender_teste']);
        $this->assertEquals(7, round($before->diffInDays($this->tenantRow($office)->trialEndsAt)));
        $this->assertStringContainsString('já foi estendido', $this->refused('alterar_assinatura', $office['email'], ['acao' => 'estender_teste']));
    }

    public function test_vencimento_muda_uma_vez_e_por_poucos_dias(): void
    {
        $office = $this->trial();
        $invoice = $office['client']->post('/subscription/checkout', $this->corpo())->assertOk()->json('invoice.id');
        $day = static fn (int $days) => Carbon::now('America/Sao_Paulo')->addDays($days)->format('Y-m-d');
        $this->refused('cobranca_do_plano', $office['email'], ['acao' => 'mudar_vencimento', 'fatura_id' => $invoice, 'data' => $day(6)]);
        $this->tool('cobranca_do_plano', $office['email'], ['acao' => 'mudar_vencimento', 'fatura_id' => $invoice, 'data' => $day(5)]);
        $this->assertSame($day(5), PlatformInvoice::admin()->find($invoice)->dueDate->format('Y-m-d'));
        $this->refused('cobranca_do_plano', $office['email'], ['acao' => 'mudar_vencimento', 'fatura_id' => $invoice, 'data' => $day(4)]);
        $this->assertNotEmpty($this->tool('cobranca_do_plano', $office['email'], ['acao' => 'gerar_pix', 'fatura_id' => $invoice])['pix']['payload']);
    }

    public function test_cliente_do_portal_e_convidado_nao_consultam_o_escritorio(): void
    {
        $owner = $this->createTenantWithOwner();
        $portal = $this->addMember($owner['tenant']->id, 'COLLABORATOR', ['isCustomerPortal' => true]);
        $this->assertStringContainsString('portal', json_encode($this->tool('resumo_da_conta', $portal['email'])['escritorios']));
        $this->refused('consultar_app', $portal['email'], ['area' => 'contatos']);
        $this->assertSame('ACTIVE', Tenant::admin()->find($owner['tenant']->id)->status);
    }
}
