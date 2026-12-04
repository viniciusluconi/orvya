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
use App\Modules\Captain\Office\ChatGptOAuth;
use App\Modules\Captain\Office\FakeOfficeLlm;
use App\Modules\Captain\Office\OfficeAdminService;
use App\Modules\Captain\Office\OfficeLlm;
use App\Modules\Captain\Office\OfficeLlmClient;
use App\Modules\Captain\Office\OfficeLlmException;
use App\Modules\Captain\Office\OfficePolicy;
use App\Modules\Subscription\BillingUtil as B;
use GuzzleHttp\Psr7\Response as PsrResponse;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use Psr\Http\Client\ClientInterface;
use Psr\Http\Message\RequestInterface;
use Psr\Http\Message\ResponseInterface;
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
        config(['orvya.captain.chatgpt_client_id' => null, 'orvya.captain.chatgpt_simulated' => false]);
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

    public function test_chatgpt_simulado_com_pkce_state_e_renovacao_local(): void
    {
        config(['orvya.captain.chatgpt_client_id' => null, 'orvya.captain.chatgpt_simulated' => true]);
        $this->enable();
        $t = $this->createTenantWithOwner();

        // O start aponta para o provedor local com o client ID simulado e PKCE S256.
        $start = $t['client']->post('/captain/account/chatgpt/start', [])->assertOk();
        $url = (string) $start->json('url');
        $this->assertStringContainsString('/api/v1/captain/chatgpt/simulado/authorize?', $url);
        parse_str((string) parse_url($url, PHP_URL_QUERY), $q);
        $this->assertSame('orvya-captain-simulado', $q['client_id']);
        $this->assertSame('S256', $q['code_challenge_method']);
        $this->assertSame(ChatGptOAuth::redirectUri(), $q['redirect_uri']);
        $this->assertNotEmpty($q['state']);
        $this->assertNotEmpty($q['nonce']);
        $this->assertNotEmpty($q['code_challenge']);

        // A autorização simula o consentimento e volta com code/state.
        $auth = $t['client']->get('/captain/chatgpt/simulado/authorize?'.(string) parse_url($url, PHP_URL_QUERY))->assertStatus(302);
        $location = (string) $auth->headers->get('Location');
        $this->assertStringStartsWith(ChatGptOAuth::redirectUri().'?', $location);
        parse_str((string) parse_url($location, PHP_URL_QUERY), $cb);
        $this->assertSame($q['state'], $cb['state']);
        $this->assertNotEmpty($cb['code']);

        // A volta conclui o OAuth local: conta e plano simulados, sem token na resposta.
        $view = $t['client']->post('/captain/account/chatgpt/finish', ['code' => $cb['code'], 'state' => $cb['state']])->assertOk();
        $this->assertSame('CHATGPT', $view->json('provider'));
        $this->assertSame('chatgpt.simulado@orvya.test', $view->json('chatgpt.email'));
        $this->assertSame('plus', $view->json('chatgpt.plan'));
        $this->assertTrue($view->json('chatgpt.simulated'));
        $this->assertStringNotContainsString('sim_at_', $view->getContent());
        $this->assertStringNotContainsString('sim_rt_', $view->getContent());

        // O token simulado alimenta o motor e a renovação acontece no próprio Orvya.
        $this->llm->script = [['text' => 'ok']];
        $t['client']->post('/captain/tasks/rewrite', ['operation' => 'fix', 'text' => 'texto'])->assertOk();
        $first = (string) $this->llm->calls[0]['credential']['accessToken'];
        $this->assertStringStartsWith('sim_at_', $first);
        CaptainAccount::admin()->where('tenantId', $t['tenant']->id)->update(['chatgptExpiresAt' => Carbon::now()->subMinute()]);
        $this->llm->script[] = ['text' => 'ok'];
        $t['client']->post('/captain/tasks/rewrite', ['operation' => 'fix', 'text' => 'texto'])->assertOk();
        $second = (string) $this->llm->calls[1]['credential']['accessToken'];
        $this->assertStringStartsWith('sim_at_', $second);
        $this->assertNotSame($first, $second);

        // O state é de uso único.
        $t['client']->post('/captain/account/chatgpt/finish', ['code' => $cb['code'], 'state' => $cb['state']])
            ->assertStatus(422)->assertJsonPath('error.code', 'CAPTAIN_CHATGPT_STATE');

        // O endpoint de token recusa PKCE que não confere com o challenge emitido.
        $start = $t['client']->post('/captain/account/chatgpt/start', [])->assertOk();
        $query = (string) parse_url((string) $start->json('url'), PHP_URL_QUERY);
        $auth = $t['client']->get('/captain/chatgpt/simulado/authorize?'.$query)->assertStatus(302);
        parse_str((string) parse_url((string) $auth->headers->get('Location'), PHP_URL_QUERY), $cb);
        $t['client']->post('/captain/chatgpt/simulado/token', [
            'grant_type' => 'authorization_code',
            'code' => $cb['code'],
            'redirect_uri' => ChatGptOAuth::redirectUri(),
            'client_id' => 'orvya-captain-simulado',
            'code_verifier' => str_repeat('a', 64),
        ])->assertStatus(422)->assertJsonPath('error.code', 'CAPTAIN_CHATGPT_OAUTH');

        // Sem client_id, ou com outro redirect_uri, a autorização é recusada.
        $start = $t['client']->post('/captain/account/chatgpt/start', [])->assertOk();
        parse_str((string) parse_url((string) $start->json('url'), PHP_URL_QUERY), $q);
        $t['client']->get('/captain/chatgpt/simulado/authorize?'.http_build_query(['client_id' => 'outro'] + $q))->assertStatus(422);
        $t['client']->get('/captain/chatgpt/simulado/authorize?'.http_build_query(['redirect_uri' => 'https://evil.test/cb'] + $q))->assertStatus(422);
        $auth = $t['client']->get('/captain/chatgpt/simulado/authorize?'.http_build_query($q))->assertStatus(302);
        parse_str((string) parse_url((string) $auth->headers->get('Location'), PHP_URL_QUERY), $cb);
        $t['client']->post('/captain/chatgpt/simulado/token', ['grant_type' => 'authorization_code', 'code' => $cb['code'], 'redirect_uri' => ChatGptOAuth::redirectUri(), 'code_verifier' => str_repeat('a', 64)])
            ->assertStatus(422)->assertJsonPath('error.code', 'CAPTAIN_CHATGPT_OAUTH');

        // Com o client ID real configurado, o simulado some e a conexão simulada não renova mais.
        config(['orvya.captain.chatgpt_client_id' => 'oaiapp_teste']);
        $t['client']->get('/captain/chatgpt/simulado/authorize?'.http_build_query($q))->assertStatus(404);
        CaptainAccount::admin()->where('tenantId', $t['tenant']->id)->update(['chatgptExpiresAt' => Carbon::now()->subMinute()]);
        Http::preventStrayRequests();
        $t['client']->post('/captain/tasks/rewrite', ['operation' => 'fix', 'text' => 'texto'])->assertStatus(502);
        $this->assertNotNull(CaptainAccount::admin()->where('tenantId', $t['tenant']->id)->value('lastError'));
    }

    public function test_chatgpt_simulado_pode_ser_habilitado_em_producao(): void
    {
        $this->app->detectEnvironment(static fn () => 'production');
        config(['orvya.captain.chatgpt_client_id' => null, 'orvya.captain.chatgpt_simulated' => true]);
        $this->assertTrue(ChatGptOAuth::simulated());
        $this->assertSame('orvya-captain-simulado', ChatGptOAuth::clientId());

        // O padrão em produção é desligado; só a variável explícita liga.
        config(['orvya.captain.chatgpt_simulated' => false]);
        $this->assertFalse(ChatGptOAuth::simulated());

        // Com o client ID real, o simulado continua fora, mesmo ligado.
        config(['orvya.captain.chatgpt_simulated' => true, 'orvya.captain.chatgpt_client_id' => 'oaiapp_teste']);
        $this->assertFalse(ChatGptOAuth::simulated());
        $this->assertSame('oaiapp_teste', ChatGptOAuth::clientId());
    }

    public function test_token_simulado_nunca_vai_para_a_api_real_do_chatgpt(): void
    {
        Http::preventStrayRequests();
        try {
            (new OfficeLlmClient)->run(['provider' => 'CHATGPT', 'accessToken' => 'sim_at_abc', 'accountId' => 'acc_simulado'], 'gpt-5.1', 'sistema', [['role' => 'user', 'content' => 'oi']]);
            $this->fail('O token simulado não deveria chegar à API.');
        } catch (OfficeLlmException $e) {
            $this->assertSame('REQUEST', $e->kind);
            $this->assertStringContainsString('simulada', $e->getMessage());
        }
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

    public function test_copilot_le_com_as_permissoes_de_quem_pergunta_e_so_propoe_a_atividade(): void
    {
        $this->enable();
        $t = $this->createTenantWithOwner();
        $open = Matter::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'Revisional Silva', 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
        Matter::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'Revisional sigilosa', 'judicialSecrecy' => true, 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
        $this->llm->script = [['tools' => [['buscar_processos', ['termo' => 'Revisional']], ['propor_atividade', ['tipo' => 'DEADLINE', 'titulo' => 'Réplica', 'data' => '2026-12-20', 'processoId' => $open->id]], ['ver_processo', ['id' => $open->id]]], 'text' => 'Encontrei o processo e propus o prazo.']];
        $r = $t['client']->post('/captain/copilot', ['message' => 'Crie o prazo da réplica na revisional', 'history' => [['role' => 'assistant', 'content' => 'Olá!']]])->assertOk();
        $this->assertSame('Encontrei o processo e propus o prazo.', $r->json('text'));
        $found = $this->llm->toolResults[0]['result'];
        $this->assertSame(['Revisional Silva'], array_column($found, 'titulo'));
        $this->assertSame([['type' => 'DEADLINE', 'title' => 'Réplica', 'date' => '2026-12-20', 'time' => null, 'matterId' => $open->id, 'matterTitle' => 'Revisional Silva', 'description' => null]], $r->json('proposals'));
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

    public function test_cliente_do_claude_por_streaming_conduz_as_ferramentas_e_para_quando_pedem(): void
    {
        $sse = static fn (array $events) => implode('', array_map(static fn (array $e) => 'event: '.$e['type']."\ndata: ".json_encode($e)."\n\n", $events));
        $start = static fn (int $in) => ['type' => 'message_start', 'message' => ['id' => 'msg_'.$in, 'type' => 'message', 'role' => 'assistant', 'model' => 'claude-opus-5-5', 'content' => [], 'stop_reason' => null, 'stop_sequence' => null, 'usage' => ['input_tokens' => $in, 'output_tokens' => 1]]];
        $text = static fn (int $i, array $chunks) => [
            ['type' => 'content_block_start', 'index' => $i, 'content_block' => ['type' => 'text', 'text' => '']],
            ...array_map(static fn (string $c) => ['type' => 'content_block_delta', 'index' => $i, 'delta' => ['type' => 'text_delta', 'text' => $c]], $chunks),
            ['type' => 'content_block_stop', 'index' => $i],
        ];
        $end = static fn (string $reason, int $out) => [['type' => 'message_delta', 'delta' => ['stop_reason' => $reason, 'stop_sequence' => null], 'usage' => ['output_tokens' => $out]], ['type' => 'message_stop']];
        $bodies = [
            $sse([$start(10), ...$text(0, ['Vou ', 'buscar.']),
                ['type' => 'content_block_start', 'index' => 1, 'content_block' => ['type' => 'tool_use', 'id' => 'tu_1', 'name' => 'buscar', 'input' => (object) []]],
                ['type' => 'content_block_delta', 'index' => 1, 'delta' => ['type' => 'input_json_delta', 'partial_json' => '{"termo":"Silva"}']],
                ['type' => 'content_block_stop', 'index' => 1], ...$end('tool_use', 20)]),
            $sse([$start(30), ...$text(0, ['Achei ', '1 processo.']), ...$end('end_turn', 8)]),
            $sse([$start(5), ...$text(0, ['Uma ', 'resposta ', 'longa.']), ...$end('end_turn', 3)]),
        ];
        $transport = new class($bodies) implements ClientInterface
        {
            /** @var list<RequestInterface> */
            public array $requests = [];

            /** @param list<string> $bodies */
            public function __construct(private array $bodies) {}

            public function sendRequest(RequestInterface $request): ResponseInterface
            {
                $this->requests[] = $request;

                return new PsrResponse(200, ['Content-Type' => 'text/event-stream'], array_shift($this->bodies) ?? '');
            }
        };
        $client = new OfficeLlmClient(['transporter' => $transport, 'streamingTransporter' => $transport, 'maxRetries' => 0]);
        $events = [];
        $seen = [];
        $tools = [['name' => 'buscar', 'description' => 'd', 'schema' => ['type' => 'object', 'properties' => (object) []]]];
        $r = $client->run(['provider' => 'CAPTAIN', 'apiKey' => 'sk-ant-x'], 'claude-opus-5-5', 's', [['role' => 'user', 'content' => 'Busque Silva']], $tools,
            function (string $name, array $in) use (&$seen) {
                $seen[] = [$name, $in];

                return ['ok' => 1];
            }, 4000, function (string $type, array $data) use (&$events) {
                $events[] = [$type, $data['text'] ?? $data['name']];

                return null;
            });
        $this->assertSame([['text', 'Vou '], ['text', 'buscar.'], ['tool', 'buscar'], ['text', "\n\nAchei "], ['text', '1 processo.']], $events);
        $this->assertSame([['buscar', ['termo' => 'Silva']]], $seen);
        $this->assertSame(['text' => "Vou buscar.\n\nAchei 1 processo.", 'tools' => ['buscar'], 'inputTokens' => 40, 'outputTokens' => 28], $r);
        // A segunda volta leva a resposta da ferramenta.
        $second = json_decode((string) $transport->requests[1]->getBody(), true);
        $this->assertTrue($second['stream']);
        $this->assertSame('tool_result', end($second['messages'])['content'][0]['type']);
        $this->assertSame('{"ok":1}', end($second['messages'])['content'][0]['content']);

        $n = 0;
        $r = $client->run(['provider' => 'CAPTAIN', 'apiKey' => 'sk-ant-x'], 'claude-opus-5-5', 's', [['role' => 'user', 'content' => 'Explique']], [], null, 4000, function () use (&$n) {
            return ++$n < 2 ? null : false;
        });
        $this->assertTrue($r['stopped']);
        $this->assertSame('Uma resposta', $r['text']);
    }

    public function test_cliente_do_chatgpt_manda_os_trechos_em_tempo_real_e_para_quando_pedem(): void
    {
        $delta = static fn (string $t) => 'data: '.json_encode(['type' => 'response.output_text.delta', 'delta' => $t])."\n\n";
        $call = 'data: '.json_encode(['type' => 'response.output_item.added', 'item' => ['type' => 'function_call', 'name' => 'buscar']])."\n\n"
            .'data: '.json_encode(['type' => 'response.completed', 'response' => ['output' => [['type' => 'function_call', 'call_id' => 'c1', 'name' => 'buscar', 'arguments' => '{}']], 'usage' => ['input_tokens' => 5, 'output_tokens' => 1]]])."\n\n";
        $answer = $delta('Achei ').$delta('1 processo.')
            .'data: '.json_encode(['type' => 'response.completed', 'response' => ['output' => [['type' => 'message', 'content' => [['type' => 'output_text', 'text' => 'Achei 1 processo.']]]], 'usage' => ['input_tokens' => 9, 'output_tokens' => 4]]])."\n\n";
        Http::fake(['chatgpt.com/*' => Http::sequence()
            ->push($delta('Vou buscar.').$call, 200, ['Content-Type' => 'text/event-stream'])
            ->push($answer, 200, ['Content-Type' => 'text/event-stream'])
            ->push($delta('Uma ').$delta('resposta ').$delta('longa.'), 200, ['Content-Type' => 'text/event-stream']),
        ]);
        $client = new OfficeLlmClient;
        $events = [];
        $tools = [['name' => 'buscar', 'description' => 'd', 'schema' => ['type' => 'object', 'properties' => (object) []]]];
        $r = $client->run(['provider' => 'CHATGPT', 'accessToken' => 'at'], 'gpt-5.1', 's', [['role' => 'user', 'content' => 'Busque']], $tools, static fn () => ['ok' => 1], 4000,
            function (string $type, array $data) use (&$events) {
                $events[] = [$type, $data['text'] ?? $data['name']];

                return null;
            });
        // O texto de cada volta chega em trechos; o da volta seguinte começa num parágrafo novo.
        $this->assertSame([['text', 'Vou buscar.'], ['tool', 'buscar'], ['text', "\n\nAchei "], ['text', '1 processo.']], $events);
        $this->assertSame("Vou buscar.\n\nAchei 1 processo.", $r['text']);

        // Interrompida no segundo trecho: volta com o que chegou.
        $n = 0;
        $r = $client->run(['provider' => 'CHATGPT', 'accessToken' => 'at'], 'gpt-5.1', 's', [['role' => 'user', 'content' => 'Explique']], [], null, 4000, function () use (&$n) {
            return ++$n < 2 ? null : false;
        });
        $this->assertTrue($r['stopped']);
        $this->assertSame('Uma resposta', $r['text']);
    }
}
