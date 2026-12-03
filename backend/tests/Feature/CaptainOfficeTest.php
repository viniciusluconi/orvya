<?php

namespace Tests\Feature;

use App\Core\Services\SettingsService;
use App\Models\Activity;
use App\Models\Alert;
use App\Models\CaptainAccount;
use App\Models\CaptainUsage;
use App\Models\Matter;
use App\Models\PlatformInvoice;
use App\Models\Publication;
use App\Models\Subscription;
use App\Modules\Captain\Office\FakeOfficeLlm;
use App\Modules\Captain\Office\OfficeAdminService;
use App\Modules\Captain\Office\OfficeLlm;
use App\Modules\Captain\Office\OfficeLlmClient;
use App\Modules\Captain\Office\OfficeLlmException;
use App\Modules\Captain\Office\OfficePolicy;
use App\Modules\Subscription\BillingUtil as B;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

require_once __DIR__.'/PlanosFixtures.php';

/**
 * Captain no app dos escritórios com o motor falso: a política do Super Admin, a conta de IA (Captain, chave do
 * Claude, ChatGPT pela assinatura com PKCE e renovação do token), as tarefas (editor, publicação com prazo calculado,
 * processo), o Copilot com as permissões de quem pergunta, os tetos, a falha da conta e a cobrança das ações extras.
 * Os dados de cada cenário são únicos; a política global é apagada ao fim de cada teste.
 */
class CaptainOfficeTest extends TestCase
{
    use PlanosFixtures;

    private FakeOfficeLlm $llm;

    protected function setUp(): void
    {
        parent::setUp();
        $this->llm = new FakeOfficeLlm;
        $this->app->instance(OfficeLlm::class, $this->llm);
        config(['orvya.captain.anthropic_key' => 'sk-ant-plataforma-'.str_repeat('x', 20)]);
    }

    protected function tearDown(): void
    {
        app(SettingsService::class)->remove(OfficePolicy::KEY);
        parent::tearDown();
    }

    /** @param array<string, mixed> $policy */
    private function enable(array $policy = []): array
    {
        $sa = $this->createSuperAdmin();
        $sa['client']->put('/superadmin/captain/offices/policy', $policy + ['enabled' => true])->assertOk()->assertJsonPath('policy.enabled', true);

        return $sa;
    }

    public function test_politica_desligada_esconde_o_captain_e_ligada_libera_o_escritorio(): void
    {
        $t = $this->createTenantWithOwner();
        $t['client']->get('/captain/status')->assertOk()->assertJsonPath('available', false);
        $t['client']->post('/captain/tasks/rewrite', ['operation' => 'fix', 'text' => 'texto'])->assertStatus(422)->assertJsonPath('error.code', 'CAPTAIN_UNAVAILABLE');

        $sa = $this->enable();
        $status = $t['client']->get('/captain/status')->assertOk();
        $this->assertTrue($status->json('available'));
        $this->assertSame('CAPTAIN', $status->json('provider'));
        $this->assertTrue($status->json('ready'));

        // Plano sem o Captain.
        $plan = $this->setPlanFunctions($t['tenant']->id, []);
        $sa['client']->put('/superadmin/captain/offices/policy', ['plans' => [['id' => $plan->id, 'enabled' => false, 'includedActions' => 0]]])->assertOk();
        $t['client']->get('/captain/status')->assertOk()->assertJsonPath('available', false);
        $p = collect($sa['client']->get('/superadmin/captain/offices/policy')->assertOk()->json('policy.plans'))->firstWhere('id', $plan->id);
        $this->assertFalse($p['enabled']);

        // Só administradores alteram a política; o suporte só lê.
        $support = $this->createSuperAdmin('SUPPORT', ['CLIENTS']);
        $support['client']->get('/superadmin/captain/offices/policy')->assertOk();
        $support['client']->put('/superadmin/captain/offices/policy', ['enabled' => false])->assertStatus(403);
    }

    public function test_reescrita_pelo_captain_usa_a_chave_da_plataforma_e_registra_o_uso(): void
    {
        $this->enable(['model' => 'claude-sonnet-5-5']);
        $t = $this->createTenantWithOwner();
        $this->llm->script = [['text' => 'Texto corrigido.']];
        $r = $t['client']->post('/captain/tasks/rewrite', ['operation' => 'simple', 'text' => 'Fica Vossa Senhoria intimada'])->assertOk();
        $this->assertSame('Texto corrigido.', $r->json('text'));
        $call = $this->llm->calls[0];
        $this->assertSame('CAPTAIN', $call['credential']['provider']);
        $this->assertStringStartsWith('sk-ant-plataforma-', $call['credential']['apiKey']);
        $this->assertSame('claude-sonnet-5-5', $call['model']);
        $this->assertStringContainsString('linguagem simples', $call['system']);
        $u = CaptainUsage::admin()->where('tenantId', $t['tenant']->id)->sole();
        $this->assertSame(['CAPTAIN', 'EDITOR', 'OK', 'rewrite:simple'], [$u->provider, $u->feature, $u->status, $u->task]);
        $view = $t['client']->get('/captain/account')->assertOk();
        $this->assertSame(1, $view->json('usage.captainActions'));
    }

    public function test_chave_do_claude_validada_cifrada_e_nunca_exposta(): void
    {
        $this->enable();
        $t = $this->createTenantWithOwner();
        $key = 'sk-ant-api03-'.str_repeat('k', 30).'WXYZ';
        $t['client']->put('/captain/account/claude-key', ['apiKey' => 'chave-errada'])->assertStatus(422);
        $this->llm->validKey = false;
        $t['client']->put('/captain/account/claude-key', ['apiKey' => $key])->assertStatus(422);
        $this->llm->validKey = true;
        $view = $t['client']->put('/captain/account/claude-key', ['apiKey' => $key])->assertOk();
        $this->assertTrue($view->json('claude.connected'));
        $this->assertSame('WXYZ', $view->json('claude.last4'));
        $this->assertStringNotContainsString($key, $view->getContent());
        $acc = CaptainAccount::admin()->where('tenantId', $t['tenant']->id)->sole();
        $this->assertNotSame($key, $acc->claudeKeyEnc);

        $t['client']->put('/captain/account', ['provider' => 'CLAUDE', 'model' => 'modelo-x'])->assertStatus(422);
        $t['client']->put('/captain/account', ['provider' => 'CLAUDE', 'model' => 'claude-haiku-5-5'])->assertOk()->assertJsonPath('provider', 'CLAUDE');
        $this->llm->script = [['text' => 'ok']];
        $t['client']->post('/captain/tasks/rewrite', ['operation' => 'fix', 'text' => 'texto'])->assertOk();
        $this->assertSame(['provider' => 'CLAUDE', 'apiKey' => $key], $this->llm->calls[0]['credential']);
        $this->assertSame('claude-haiku-5-5', $this->llm->calls[0]['model']);

        // Membro comum não mexe na conta, mas usa o Captain; com "só administradores", não usa.
        $m = $this->addMember($t['tenant']->id, 'AUTONOMOUS_LAWYER');
        $m['client']->get('/captain/account')->assertStatus(403);
        $m['client']->post('/captain/tasks/rewrite', ['operation' => 'fix', 'text' => 'texto'])->assertOk();
        $t['client']->put('/captain/account', ['members' => 'ADMINS'])->assertOk();
        $m['client']->get('/captain/status')->assertOk()->assertJsonPath('canUse', false);
        $m['client']->post('/captain/tasks/rewrite', ['operation' => 'fix', 'text' => 'texto'])->assertStatus(403);

        // Provedor tirado da política.
        $sa = $this->createSuperAdmin();
        $sa['client']->put('/superadmin/captain/offices/policy', ['providers' => ['CLAUDE' => false]])->assertOk();
        $t['client']->post('/captain/tasks/rewrite', ['operation' => 'fix', 'text' => 'texto'])->assertStatus(422)->assertJsonPath('error.code', 'CAPTAIN_PROVIDER_OFF');
        $t['client']->put('/captain/account', ['provider' => 'CLAUDE'])->assertStatus(422);
    }

    private static function idToken(array $claims): string
    {
        $b = static fn (array $v) => rtrim(strtr(base64_encode((string) json_encode($v)), '+/', '-_'), '=');

        return $b(['alg' => 'RS256']).'.'.$b($claims).'.assinatura';
    }

    public function test_chatgpt_pela_assinatura_com_pkce_state_e_renovacao_do_token(): void
    {
        $this->enable();
        $t = $this->createTenantWithOwner();
        $t['client']->post('/captain/account/chatgpt/start', [])->assertStatus(422)->assertJsonPath('error.code', 'CAPTAIN_CHATGPT_UNAVAILABLE');
        config(['orvya.captain.chatgpt_client_id' => 'oaiapp_teste']);
        $start = $t['client']->post('/captain/account/chatgpt/start', [])->assertOk();
        parse_str((string) parse_url($start->json('url'), PHP_URL_QUERY), $q);
        $this->assertSame('oaiapp_teste', $q['client_id']);
        $this->assertSame('S256', $q['code_challenge_method']);
        $this->assertStringEndsWith('/app/config/captain/chatgpt', $q['redirect_uri']);
        $this->assertNotEmpty($q['state']);

        // O state é do titular: outro administrador não conclui.
        $other = $this->addMember($t['tenant']->id, 'COORDINATOR', ['isAdmin' => true]);
        $other['client']->post('/captain/account/chatgpt/finish', ['code' => 'codigo-1', 'state' => $q['state']])->assertStatus(422)->assertJsonPath('error.code', 'CAPTAIN_CHATGPT_STATE');
        // A tentativa é de uso único: depois da recusa acima, recomeça.
        $start = $t['client']->post('/captain/account/chatgpt/start', [])->assertOk();
        parse_str((string) parse_url($start->json('url'), PHP_URL_QUERY), $q);
        Http::fake(['auth.openai.com/oauth/token' => Http::sequence()
            ->push(['access_token' => 'at-1', 'refresh_token' => 'rt-1', 'expires_in' => 3600, 'id_token' => self::idToken(['email' => 'helena@exemplo.com', 'nonce' => $q['nonce'], 'https://api.openai.com/auth' => ['chatgpt_account_id' => 'acc_1', 'chatgpt_plan_type' => 'plus']])])
            ->push(['access_token' => 'at-2', 'refresh_token' => 'rt-2', 'expires_in' => 3600]),
        ]);
        $view = $t['client']->post('/captain/account/chatgpt/finish', ['code' => 'codigo-1', 'state' => $q['state']])->assertOk();
        $this->assertSame('CHATGPT', $view->json('provider'));
        $this->assertSame(['available' => true, 'connected' => true, 'email' => 'helena@exemplo.com', 'plan' => 'plus'], array_intersect_key($view->json('chatgpt'), array_flip(['available', 'connected', 'email', 'plan'])));
        $this->assertStringNotContainsString('at-1', $view->getContent());
        Http::assertSent(static fn ($r) => $r['grant_type'] === 'authorization_code' && $r['code'] === 'codigo-1' && strlen((string) $r['code_verifier']) >= 43);

        $this->llm->script = [['text' => 'ok'], ['text' => 'ok']];
        $t['client']->post('/captain/tasks/rewrite', ['operation' => 'fix', 'text' => 'texto'])->assertOk();
        $this->assertSame(['provider' => 'CHATGPT', 'accessToken' => 'at-1', 'accountId' => 'acc_1'], $this->llm->calls[0]['credential']);
        $this->assertSame('gpt-5.1', $this->llm->calls[0]['model']);

        // Token vencendo: renova com o refresh antes de chamar.
        CaptainAccount::admin()->where('tenantId', $t['tenant']->id)->update(['chatgptExpiresAt' => Carbon::now()->subMinute()]);
        $t['client']->post('/captain/tasks/rewrite', ['operation' => 'fix', 'text' => 'texto'])->assertOk();
        $this->assertSame('at-2', $this->llm->calls[1]['credential']['accessToken']);
        Http::assertSent(static fn ($r) => ($r['grant_type'] ?? null) === 'refresh_token' && $r['refresh_token'] === 'rt-1');

        $t['client']->del('/captain/account/chatgpt')->assertOk()->assertJsonPath('chatgpt.connected', false);
    }

    public function test_publicacao_resume_e_sugere_prazo_com_os_feriados_e_respeita_o_segredo(): void
    {
        $this->enable();
        $t = $this->createTenantWithOwner();
        $pub = Publication::admin()->create(['tenantId' => $t['tenant']->id, 'source' => 'IMPORT', 'publishedAt' => Carbon::parse('2026-03-02 12:00:00'), 'content' => 'Intime-se o autor para réplica no prazo de 15 dias.', 'status' => 'RECEIVED']);
        $json = ['resumo' => 'Intimação para réplica.', 'ato' => 'INTIMACAO', 'atoDescricao' => 'Intimação para réplica', 'providencia' => 'Apresentar réplica.',
            'prazo' => ['existe' => true, 'dias' => 15, 'contagem' => 'UTEIS', 'finalidade' => 'Réplica à contestação', 'fundamento' => 'prazo de 15 dias'],
            'audiencia' => ['existe' => false], 'tarefa' => ['existe' => true, 'titulo' => 'Avisar o cliente'], 'urgencia' => 'MEDIA', 'pontosDeAtencao' => ['Conferir documentos'], 'confianca' => 'ALTA'];
        $this->llm->script = [['text' => "Aqui está:\n```json\n".json_encode($json)."\n```"]];
        $r = $t['client']->post("/captain/tasks/publications/{$pub->id}", [])->assertOk();
        $this->assertSame('Intimação para réplica.', $r->json('result.summary'));
        $this->assertSame('Intimação', $r->json('result.actLabel'));
        $s = $r->json('result.suggestions');
        $this->assertSame(['DEADLINE', 'TASK'], array_column($s, 'type'));
        $this->assertSame('Réplica à contestação', $s[0]['title']);
        // 02/03/2026 (segunda) tratada como publicação: 15 dias úteis a partir de 03/03 vencem em 23/03/2026.
        $this->assertSame('2026-03-23', $s[0]['dueDate']);
        $this->assertStringContainsString('Intime-se o autor', $this->llm->calls[0]['messages'][0]['content']);

        $secret = Matter::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'Processo sigiloso', 'judicialSecrecy' => true, 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
        $pub->update(['matterId' => $secret->id]);
        $t['client']->post("/captain/tasks/publications/{$pub->id}", [])->assertStatus(422)->assertJsonPath('error.code', 'CAPTAIN_SECRECY');
        $t['client']->post("/captain/tasks/matters/{$secret->id}", [])->assertStatus(422)->assertJsonPath('error.code', 'CAPTAIN_SECRECY');

        // Colaborador não acessa publicações.
        $c = $this->addMember($t['tenant']->id, 'COLLABORATOR');
        $c['client']->post("/captain/tasks/publications/{$pub->id}", [])->assertStatus(403);
        $this->assertCount(1, $this->llm->calls);
    }

    public function test_resumo_do_processo_e_resposta_fora_do_formato(): void
    {
        $this->enable();
        $t = $this->createTenantWithOwner();
        $m = Matter::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'Ação de cobrança', 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
        $this->llm->script = [
            ['text' => json_encode(['resumo' => 'Cobrança em fase inicial.', 'situacaoAtual' => 'Aguardando citação.', 'linhaDoTempo' => [['data' => '2026-01-10', 'evento' => 'Distribuição'], ['data' => 'ontem', 'evento' => 'Despacho']], 'proximosPassos' => ['Citação'], 'pontosDeAtencao' => []])],
            ['text' => 'não sei responder'],
        ];
        $r = $t['client']->post("/captain/tasks/matters/{$m->id}", [])->assertOk();
        $this->assertSame('Aguardando citação.', $r->json('result.current'));
        $this->assertSame([['date' => '2026-01-10', 'event' => 'Distribuição'], ['date' => null, 'event' => 'Despacho']], $r->json('result.timeline'));
        $this->assertStringContainsString('Ação de cobrança', $this->llm->calls[0]['messages'][0]['content']);
        $t['client']->post("/captain/tasks/matters/{$m->id}", [])->assertStatus(502);
    }

    public function test_copilot_le_com_as_permissoes_de_quem_pergunta_e_so_propoe_o_prazo(): void
    {
        $this->enable();
        $t = $this->createTenantWithOwner();
        $open = Matter::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'Revisional Silva', 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
        Matter::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'Revisional sigilosa', 'judicialSecrecy' => true, 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
        $this->llm->script = [['tools' => [['buscar_processos', ['termo' => 'Revisional']], ['propor_prazo', ['titulo' => 'Réplica', 'data' => '2026-12-20', 'processoId' => $open->id]], ['ver_processo', ['id' => $open->id]]], 'text' => 'Encontrei o processo e propus o prazo.']];
        $r = $t['client']->post('/captain/copilot', ['message' => 'Crie o prazo da réplica na revisional', 'history' => [['role' => 'assistant', 'content' => 'Olá!']]])->assertOk();
        $this->assertSame('Encontrei o processo e propus o prazo.', $r->json('text'));
        $found = $this->llm->toolResults[0]['result'];
        $this->assertSame(['Revisional Silva'], array_column($found, 'titulo'));
        $this->assertSame([['type' => 'DEADLINE', 'title' => 'Réplica', 'dueDate' => '2026-12-20', 'matterId' => $open->id, 'matterTitle' => 'Revisional Silva', 'description' => null]], $r->json('proposals'));
        $this->assertContains('Título: Revisional Silva', $this->llm->toolResults[2]['result']['cadastro']);
        $this->assertSame(0, Activity::admin()->where('tenantId', $t['tenant']->id)->where('title', 'Réplica')->count());
        $tools = $this->llm->calls[0]['tools'];
        $this->assertContains('listar_publicacoes', $tools);
        $this->assertContains('resumo_financeiro', $tools);

        // Colaborador sem financeiro nem publicações não recebe essas ferramentas nem consegue chamá-las.
        $c = $this->addMember($t['tenant']->id, 'COLLABORATOR');
        $this->llm->script = [['tools' => [['resumo_financeiro', []]], 'text' => 'ok']];
        $c['client']->post('/captain/copilot', ['message' => 'Quanto recebemos?'])->assertOk();
        $this->assertNotContains('resumo_financeiro', $this->llm->calls[1]['tools']);
        $this->assertNotContains('listar_publicacoes', $this->llm->calls[1]['tools']);
        $this->assertArrayHasKey('erro', $this->llm->toolResults[3]['result']);
    }

    public function test_tetos_franquia_do_plano_e_teto_do_escritorio(): void
    {
        $sa = $this->enable(['defaultIncludedActions' => 2, 'extraActionCents' => 0]);
        $t = $this->createTenantWithOwner();
        $t['client']->post('/captain/tasks/rewrite', ['operation' => 'fix', 'text' => 'a'])->assertOk();
        $t['client']->post('/captain/tasks/rewrite', ['operation' => 'fix', 'text' => 'b'])->assertOk();
        $t['client']->post('/captain/tasks/rewrite', ['operation' => 'fix', 'text' => 'c'])->assertStatus(402);
        // Com preço da ação extra, a franquia deixa de ser teto; o teto do escritório vale.
        $sa['client']->put('/superadmin/captain/offices/policy', ['extraActionCents' => 50])->assertOk();
        $t['client']->post('/captain/tasks/rewrite', ['operation' => 'fix', 'text' => 'c'])->assertOk();
        $t['client']->put('/captain/account', ['monthlyActionLimit' => 3])->assertOk();
        $t['client']->post('/captain/tasks/rewrite', ['operation' => 'fix', 'text' => 'd'])->assertStatus(402);
        $view = $t['client']->get('/captain/account')->assertOk();
        $this->assertSame([3, 2, 1], [$view->json('usage.captainActions'), $view->json('usage.includedActions'), $view->json('usage.extraActions')]);
        // Funcionalidade desligada.
        $t['client']->put('/captain/account', ['monthlyActionLimit' => null, 'features' => ['editor' => false]])->assertOk();
        $t['client']->post('/captain/tasks/rewrite', ['operation' => 'fix', 'text' => 'e'])->assertStatus(422)->assertJsonPath('error.code', 'CAPTAIN_FEATURE_OFF');
    }

    public function test_chave_recusada_grava_o_erro_e_avisa_os_administradores_uma_vez(): void
    {
        $this->enable();
        $t = $this->createTenantWithOwner();
        $this->llm->script = [['throw' => ['AUTH', 'A chave foi recusada.']], ['throw' => ['AUTH', 'A chave foi recusada.']], ['throw' => ['LIMIT', 'Limite.']], ['text' => 'ok']];
        $t['client']->post('/captain/tasks/rewrite', ['operation' => 'fix', 'text' => 'a'])->assertStatus(502);
        $t['client']->post('/captain/tasks/rewrite', ['operation' => 'fix', 'text' => 'a'])->assertStatus(502);
        $this->assertSame('A chave foi recusada.', $t['client']->get('/captain/status')->json('error'));
        $this->assertSame(1, Alert::admin()->where('tenantId', $t['tenant']->id)->where('title', 'Reconecte ou revise a conta de IA do Captain')->count());
        $t['client']->post('/captain/tasks/rewrite', ['operation' => 'fix', 'text' => 'a'])->assertStatus(429);
        $t['client']->post('/captain/tasks/rewrite', ['operation' => 'fix', 'text' => 'a'])->assertOk();
        $this->assertNull($t['client']->get('/captain/status')->json('error'));
        $usage = $t['client']->get('/captain/usage')->assertOk();
        $this->assertSame(3, $usage->json('failed'));
        $this->assertSame(['EDITOR' => 1], $usage->json('byFeature'));
    }

    public function test_super_admin_lista_os_escritorios_e_cobra_as_acoes_extras_do_mes_fechado(): void
    {
        $t = $this->ativo();
        $sa = $this->enable(['defaultIncludedActions' => 2, 'extraActionCents' => 150]);
        $plan = Subscription::admin()->where('tenantId', $t['tenant']->id)->value('planId');
        $sa['client']->put('/superadmin/captain/offices/policy', ['plans' => [['id' => $plan, 'enabled' => true, 'includedActions' => 2]]])->assertOk();
        $last = Carbon::now('America/Sao_Paulo')->startOfMonth()->subDays(10);
        $month = $last->format('Y-m');
        foreach (range(1, 6) as $i) {
            CaptainUsage::admin()->create(['tenantId' => $t['tenant']->id, 'provider' => 'CAPTAIN', 'feature' => 'EDITOR', 'task' => 'rewrite:fix', 'model' => 'claude-opus-5-5', 'status' => 'OK', 'createdAt' => $last->copy()->utc()]);
        }
        CaptainUsage::admin()->create(['tenantId' => $t['tenant']->id, 'provider' => 'CAPTAIN', 'feature' => 'EDITOR', 'task' => 'rewrite:fix', 'model' => 'claude-opus-5-5', 'status' => 'FAILED', 'createdAt' => $last->copy()->utc()]);
        $list = $sa['client']->get('/superadmin/captain/offices?month='.$month)->assertOk();
        $row = collect($list->json('offices'))->firstWhere('tenantId', $t['tenant']->id);
        $this->assertSame([6, 2, 4, 600, true], [$row['actions'], $row['includedActions'], $row['extraActions'], $row['extraCents'], $row['canInvoice']]);

        $due = B::addDaysIso(B::todaySP(), 5);
        $sa['client']->post("/superadmin/captain/offices/{$t['tenant']->id}/invoice", ['month' => Carbon::now('America/Sao_Paulo')->format('Y-m'), 'dueDate' => $due])->assertStatus(422);
        $billingless = $this->createSuperAdmin('SUPER_ADMIN', ['CLIENTS']);
        $billingless['client']->post("/superadmin/captain/offices/{$t['tenant']->id}/invoice", ['month' => $month, 'dueDate' => $due])->assertStatus(403);
        $inv = $sa['client']->post("/superadmin/captain/offices/{$t['tenant']->id}/invoice", ['month' => $month, 'dueDate' => $due, 'billingType' => 'PIX'])->assertOk();
        $this->assertSame('6.00', $inv->json('invoice.value'));
        $this->assertSame('manual_'.OfficeAdminService::operationId($t['tenant']->id, $month), $inv->json('invoice.id'));
        $again = $sa['client']->post("/superadmin/captain/offices/{$t['tenant']->id}/invoice", ['month' => $month, 'dueDate' => $due, 'billingType' => 'PIX'])->assertOk();
        $this->assertSame($inv->json('invoice.id'), $again->json('invoice.id'));
        $this->assertSame(1, PlatformInvoice::admin()->where('id', $inv->json('invoice.id'))->count());
        $row = collect($sa['client']->get('/superadmin/captain/offices?month='.$month)->json('offices'))->firstWhere('tenantId', $t['tenant']->id);
        $this->assertFalse($row['canInvoice']);
        $this->assertNotNull($row['invoice']);
    }

    public function test_cliente_do_chatgpt_le_os_eventos_e_conduz_as_ferramentas(): void
    {
        $sse = static fn (array $response) => "event: response.created\ndata: {\"type\":\"response.created\"}\n\nevent: response.completed\ndata: ".json_encode(['type' => 'response.completed', 'response' => $response])."\n\n";
        Http::fake(['chatgpt.com/*' => Http::sequence()
            ->push($sse(['output' => [['type' => 'function_call', 'call_id' => 'c1', 'name' => 'buscar', 'arguments' => '{"termo":"Silva"}']], 'usage' => ['input_tokens' => 10, 'output_tokens' => 5]]), 200, ['Content-Type' => 'text/event-stream'])
            ->push($sse(['output' => [['type' => 'message', 'content' => [['type' => 'output_text', 'text' => 'Achei 1 processo.']]]], 'usage' => ['input_tokens' => 20, 'output_tokens' => 7]]), 200, ['Content-Type' => 'text/event-stream'])
            ->push('', 401),
        ]);
        $client = new OfficeLlmClient;
        $seen = [];
        $r = $client->run(['provider' => 'CHATGPT', 'accessToken' => 'at', 'accountId' => 'acc'], 'gpt-5.1', 'sistema', [['role' => 'user', 'content' => 'Busque Silva']],
            [['name' => 'buscar', 'description' => 'd', 'schema' => ['type' => 'object', 'properties' => (object) []]]],
            function (string $name, array $in) use (&$seen) {
                $seen[] = [$name, $in];

                return ['ok' => 1];
            });
        $this->assertSame(['text' => 'Achei 1 processo.', 'tools' => ['buscar'], 'inputTokens' => 30, 'outputTokens' => 12], $r);
        $this->assertSame([['buscar', ['termo' => 'Silva']]], $seen);
        Http::assertSent(static fn ($req) => $req->hasHeader('ChatGPT-Account-Id', 'acc') && $req->hasHeader('Authorization', 'Bearer at')
            && collect($req['input'])->contains(static fn ($i) => ($i['type'] ?? null) === 'function_call_output' && $i['call_id'] === 'c1' && $i['output'] === '{"ok":1}'));
        try {
            $client->run(['provider' => 'CHATGPT', 'accessToken' => 'at'], 'gpt-5.1', 's', [['role' => 'user', 'content' => 'oi']]);
            $this->fail('Esperava a falha de autenticação.');
        } catch (OfficeLlmException $e) {
            $this->assertSame('AUTH', $e->kind);
        }
    }
}
