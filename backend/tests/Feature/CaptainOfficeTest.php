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
use App\Modules\Captain\AnthropicClient;
use App\Modules\Captain\CaptainSettings;
use App\Modules\Captain\Engine\ChatGptEngine;
use App\Modules\Captain\Engine\RoutedEngine;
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
 * Amicus no app dos escritórios com o motor falso: a política do Super Admin, a conta de IA (Amicus, chave do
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
        // As configurações do Motor (chave, ChatGPT, contas) e os agentes do ChatGPT também são globais.
        app(SettingsService::class)->remove(CaptainSettings::KEY);
        app(SettingsService::class)->remove('captain_chatgpt_agents');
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

        // Plano sem o Amicus.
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

    public function test_inteligencia_do_amicus_e_a_do_claude_do_escritorio(): void
    {
        $sa = $this->enable();
        $sa['client']->put('/superadmin/captain/offices/policy', ['effort' => 'altissima'])->assertStatus(422);
        $sa['client']->put('/superadmin/captain/offices/policy', ['effort' => 'high'])->assertOk()->assertJsonPath('policy.effort', 'high');
        $t = $this->createTenantWithOwner();
        $this->llm->script = [['text' => 'ok']];
        $t['client']->post('/captain/tasks/rewrite', ['operation' => 'fix', 'text' => 'texto'])->assertOk();
        $this->assertSame(['CAPTAIN', 'high'], [$this->llm->calls[0]['credential']['provider'], $this->llm->calls[0]['effort']]);

        // Com o Claude do próprio escritório: o padrão do modelo, até o escritório escolher a inteligência.
        $t['client']->put('/captain/account/claude-key', ['apiKey' => 'sk-ant-oat01-'.str_repeat('e', 40)])->assertOk();
        $t['client']->put('/captain/account', ['provider' => 'CLAUDE'])->assertOk()->assertJsonPath('effort', null);
        $this->llm->script = [['text' => 'ok']];
        $t['client']->post('/captain/tasks/rewrite', ['operation' => 'fix', 'text' => 'texto'])->assertOk();
        $this->assertNull(end($this->llm->calls)['effort']);
        $t['client']->put('/captain/account', ['effort' => 'altissima'])->assertStatus(422);
        $t['client']->put('/captain/account', ['effort' => 'xhigh'])->assertOk()->assertJsonPath('effort', 'xhigh');
        $this->llm->script = [['text' => 'ok']];
        $t['client']->post('/captain/tasks/rewrite', ['operation' => 'fix', 'text' => 'texto'])->assertOk();
        $this->assertSame('xhigh', end($this->llm->calls)['effort']);
    }

    public function test_chatgpt_do_escritorio_escolhe_modelo_e_inteligencia_ate_alta(): void
    {
        $this->enable();
        config(['orvya.captain.chatgpt_client_id' => null, 'orvya.captain.chatgpt_model' => 'gpt-5.1', 'orvya.captain.chatgpt_models' => ['gpt-5.1', 'gpt-5.1-codex']]);
        $t = $this->createTenantWithOwner();
        $t['client']->put('/captain/account/chatgpt/codex', ['auth' => self::codexAuth(time() + 3600)])->assertOk()->assertJsonPath('models.CHATGPT', ['gpt-5.1', 'gpt-5.1-codex'])
            ->assertJsonPath('efforts.CHATGPT', ['low', 'medium', 'high']);
        $t['client']->put('/captain/account', ['model' => 'gpt-9'])->assertStatus(422);
        $t['client']->put('/captain/account', ['effort' => 'max'])->assertStatus(422);
        $t['client']->put('/captain/account', ['model' => 'gpt-5.1-codex', 'effort' => 'high'])->assertOk()->assertJsonPath('model', 'gpt-5.1-codex');
        $this->llm->script = [['text' => 'ok']];
        $t['client']->post('/captain/tasks/rewrite', ['operation' => 'fix', 'text' => 'texto'])->assertOk();
        $this->assertSame(['CHATGPT', 'gpt-5.1-codex', 'high'], [$this->llm->calls[0]['credential']['provider'], $this->llm->calls[0]['model'], $this->llm->calls[0]['effort']]);
        // Trocar de conta zera modelo e inteligência.
        $t['client']->put('/captain/account', ['provider' => 'CAPTAIN'])->assertOk()->assertJsonPath('model', null)->assertJsonPath('effort', null);
    }

    public function test_chave_do_claude_validada_cifrada_e_nunca_exposta(): void
    {
        $this->enable();
        $t = $this->createTenantWithOwner();
        $key = 'sk-ant-oat01-'.str_repeat('k', 30).'WXYZ';
        $t['client']->put('/captain/account/claude-key', ['apiKey' => 'chave-errada'])->assertStatus(422);
        // Escritório conecta o Claude só pela assinatura: a chave de API do Console é recusada.
        $t['client']->put('/captain/account/claude-key', ['apiKey' => 'sk-ant-api03-'.str_repeat('k', 30).'WXYZ'])->assertStatus(422)
            ->assertJsonPath('error.details.fieldErrors.0.path', 'apiKey');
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

        // Membro comum não mexe na conta, mas usa o Amicus; com "só administradores", não usa.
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
        config(['orvya.captain.chatgpt_client_id' => null]);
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
        $this->assertSame(1, Alert::admin()->where('tenantId', $t['tenant']->id)->where('title', 'Reconecte ou revise a conta de IA do Amicus')->count());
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

    public function test_token_do_claude_code_conecta_o_claude_e_respeita_a_opcao(): void
    {
        $this->enable();
        $t = $this->createTenantWithOwner();
        $token = 'sk-ant-oat01-'.str_repeat('t', 40).'QRST';
        $view = $t['client']->put('/captain/account/claude-key', ['apiKey' => $token])->assertOk();
        $this->assertSame(['connected' => true, 'last4' => 'QRST', 'kind' => 'CLAUDE_CODE', 'codeTokenAvailable' => true], array_intersect_key($view->json('claude'), array_flip(['connected', 'last4', 'kind', 'codeTokenAvailable'])));
        $this->assertStringNotContainsString($token, $view->getContent());

        $t['client']->put('/captain/account', ['provider' => 'CLAUDE', 'model' => 'claude-opus-5-5'])->assertOk();
        $this->llm->script = [['text' => 'ok']];
        $t['client']->post('/captain/tasks/rewrite', ['operation' => 'fix', 'text' => 'texto'])->assertOk();
        $this->assertSame(['provider' => 'CLAUDE', 'apiKey' => $token], $this->llm->calls[0]['credential']);

        // Com a opção desligada, um token novo é recusado (a chave de API continua valendo).
        config(['orvya.captain.claude_code_token' => false]);
        $t['client']->put('/captain/account/claude-key', ['apiKey' => $token])->assertStatus(422);
        $this->assertFalse($t['client']->get('/captain/account')->assertOk()->json('claude.codeTokenAvailable'));
        $t['client']->put('/captain/account/claude-key', ['apiKey' => 'sk-ant-api03-'.str_repeat('k', 30).'WXYZ'])->assertStatus(422);
    }

    /** JWT sem assinatura, só para o teste ler as declarações. */
    private static function jwt(array $claims): string
    {
        $b = static fn (array $x) => rtrim(strtr(base64_encode(json_encode($x)), '+/', '-_'), '=');

        return $b(['alg' => 'none']).'.'.$b($claims).'.sig';
    }

    public function test_login_do_codex_conecta_o_chatgpt_e_renova_com_o_client_do_codex(): void
    {
        $this->enable();
        config(['orvya.captain.chatgpt_client_id' => null, 'orvya.captain.codex_client_id' => null]);
        $t = $this->createTenantWithOwner();
        $valid = time() + 3600;
        $auth = fn (int $exp) => json_encode(['OPENAI_API_KEY' => null, 'tokens' => [
            'access_token' => self::jwt(['exp' => $exp]),
            'refresh_token' => 'rt_codex_1',
            'id_token' => self::jwt(['email' => 'ana@exemplo.com', 'https://api.openai.com/auth' => ['chatgpt_plan_type' => 'plus', 'chatgpt_account_id' => 'acc_1']]),
            'account_id' => 'acc_1',
        ]]);

        $t['client']->put('/captain/account/chatgpt/codex', ['auth' => '{"tokens": {}, "outro": "campo qualquer"}'])->assertStatus(422);
        $view = $t['client']->put('/captain/account/chatgpt/codex', ['auth' => $auth($valid)])->assertOk();
        $this->assertSame(['connected' => true, 'via' => 'CODEX', 'codexAvailable' => true, 'email' => 'ana@exemplo.com', 'plan' => 'plus'],
            array_intersect_key($view->json('chatgpt'), array_flip(['connected', 'via', 'codexAvailable', 'email', 'plan'])));
        $this->assertSame('CHATGPT', $view->json('provider'));
        $this->assertTrue($view->json('ready'), 'sem client ID do OAuth, a conexão pelo Codex vale sozinha');
        $this->assertStringNotContainsString('rt_codex_1', $view->getContent());

        $this->llm->script = [['text' => 'ok']];
        $t['client']->post('/captain/tasks/rewrite', ['operation' => 'fix', 'text' => 'texto'])->assertOk();
        $this->assertSame(['provider' => 'CHATGPT', 'accessToken' => self::jwt(['exp' => $valid]), 'accountId' => 'acc_1'], $this->llm->calls[0]['credential']);

        // Vencido e sem o client ID do Codex: pede para colar de novo.
        $t['client']->put('/captain/account/chatgpt/codex', ['auth' => $auth(time() - 10)])->assertOk();
        $this->llm->script = [['text' => 'ok']];
        $t['client']->post('/captain/tasks/rewrite', ['operation' => 'fix', 'text' => 'texto'])->assertStatus(502);

        // Com o client ID do Codex, renova com o refresh token sem a marca e guarda o novo, ainda marcado.
        config(['orvya.captain.codex_client_id' => 'app_codex_teste']);
        Http::fake([(string) config('orvya.captain.chatgpt_token_url') => Http::response(['access_token' => 'at_novo', 'refresh_token' => 'rt_codex_2', 'expires_in' => 3600])]);
        $this->llm->script = [['text' => 'ok']];
        $t['client']->post('/captain/tasks/rewrite', ['operation' => 'fix', 'text' => 'texto'])->assertOk();
        Http::assertSent(fn ($r) => $r['grant_type'] === 'refresh_token' && $r['refresh_token'] === 'rt_codex_1' && $r['client_id'] === 'app_codex_teste');
        $this->assertSame('at_novo', end($this->llm->calls)['credential']['accessToken']);
        $this->assertSame('CODEX', $t['client']->get('/captain/account')->json('chatgpt.via'));

        config(['orvya.captain.chatgpt_codex' => false]);
        $t['client']->put('/captain/account/chatgpt/codex', ['auth' => $auth(time() + 3600)])->assertStatus(422);
    }

    /** auth.json do `codex login` para os testes (JWTs sem assinatura). */
    private static function codexAuth(int $exp, string $refresh = 'rt_codex_1'): string
    {
        return (string) json_encode(['tokens' => [
            'access_token' => self::jwt(['exp' => $exp]),
            'refresh_token' => $refresh,
            'id_token' => self::jwt(['email' => 'motor@orvya.com', 'https://api.openai.com/auth' => ['chatgpt_plan_type' => 'pro', 'chatgpt_account_id' => 'acc_motor']]),
            'account_id' => 'acc_motor',
        ]]);
    }

    public function test_motor_conecta_claude_e_chatgpt_e_escolhe_a_conta_do_app_e_do_atendimento(): void
    {
        $sa = $this->enable();
        $exp = time() + 3600;
        $token = 'sk-ant-oat01-'.str_repeat('m', 40).'MOTR';
        $sa['client']->put('/superadmin/captain/settings', ['apiKey' => $token])->assertOk()->assertJsonPath('settings.keyKind', 'CLAUDE_CODE');
        $sa['client']->put('/superadmin/captain/settings', ['officeProvider' => 'CHATGPT'])->assertStatus(422);

        $sa['client']->put('/superadmin/captain/settings/chatgpt', ['auth' => '{"tokens": {}}'])->assertStatus(422);
        $view = $sa['client']->put('/superadmin/captain/settings/chatgpt', ['auth' => self::codexAuth($exp)])->assertOk();
        $this->assertSame(['connected' => true, 'email' => 'motor@orvya.com', 'plan' => 'pro'], array_intersect_key($view->json('settings.chatgpt'), array_flip(['connected', 'email', 'plan'])));
        $this->assertStringNotContainsString('rt_codex_1', $view->getContent());
        $this->assertSame(['ANTHROPIC' => true, 'CHATGPT' => true], $view->json('settings.ready'));

        // O Amicus do escritório passa a usar o ChatGPT do motor.
        $sa['client']->put('/superadmin/captain/settings', ['officeProvider' => 'CHATGPT', 'supportProvider' => 'CHATGPT'])->assertOk()
            ->assertJsonPath('settings.officeProvider', 'CHATGPT')->assertJsonPath('settings.supportProvider', 'CHATGPT');
        $t = $this->createTenantWithOwner();
        $this->llm->script = [['text' => 'ok']];
        $t['client']->post('/captain/tasks/rewrite', ['operation' => 'fix', 'text' => 'texto'])->assertOk();
        $this->assertSame(['provider' => 'CHATGPT', 'accessToken' => self::jwt(['exp' => $exp]), 'accountId' => 'acc_motor'], $this->llm->calls[0]['credential']);
        $this->assertSame((string) config('orvya.captain.chatgpt_model'), $this->llm->calls[0]['model']);

        // Sem o ChatGPT, as duas contas voltam para a Anthropic (o token do Claude).
        $view = $sa['client']->del('/superadmin/captain/settings/chatgpt')->assertOk();
        $this->assertSame(['ANTHROPIC', 'ANTHROPIC', false], [$view->json('settings.officeProvider'), $view->json('settings.supportProvider'), $view->json('settings.chatgpt.connected')]);
        $this->llm->script = [['text' => 'ok']];
        $t['client']->post('/captain/tasks/rewrite', ['operation' => 'fix', 'text' => 'texto'])->assertOk();
        $this->assertSame(['provider' => 'CAPTAIN', 'apiKey' => $token], end($this->llm->calls)['credential']);

        config(['orvya.captain.claude_code_token' => false]);
        $sa['client']->put('/superadmin/captain/settings', ['apiKey' => $token])->assertStatus(422);
    }

    public function test_atendimento_pelo_chatgpt_guarda_o_agente_a_conversa_e_roda_as_ferramentas(): void
    {
        app(CaptainSettings::class)->saveChatgpt(app(ChatGptOAuth::class)->fromCodexAuth(self::codexAuth(time() + 3600)), null);
        $engine = app(ChatGptEngine::class);
        $spec = ['name' => 'Amicus · Suporte', 'description' => 'd', 'model' => 'claude-opus-5-5', 'system' => 'Você atende clientes.',
            'tools' => [['name' => 'buscar_faq', 'description' => 'Busca na FAQ', 'input_schema' => ['type' => 'object', 'properties' => ['q' => ['type' => 'string']]]]],
            'mcpServers' => [], 'metadata' => []];
        $agent = $engine->syncAgent($spec, null, null);
        $this->assertStringStartsWith(ChatGptEngine::AGENT_PREFIX, $agent['id']);
        $this->assertSame(2, $engine->syncAgent($spec, $agent['id'], $agent['version'])['version']);
        $sid = $engine->createSession($agent['id'], 2, $engine->environment(null), ['budgetCents' => 100, 'vaultIds' => [], 'title' => 't', 'metadata' => []]);

        $this->llm->script = [['text' => 'Achei na FAQ.', 'tools' => [['buscar_faq', ['q' => 'prazo']]]], ['text' => 'Pode deixar.']];
        $calls = [];
        $tool = function (string $name, array $input) use (&$calls) {
            $calls[] = [$name, $input];

            return ['Resposta da FAQ', false];
        };
        $r = app(RoutedEngine::class)->run($sid, [
            ['type' => 'system.message', 'content' => [['type' => 'text', 'text' => 'Contato: Ana']]],
            ['type' => 'user.message', 'content' => [['type' => 'text', 'text' => 'Qual o prazo?']]],
        ], $tool);
        $this->assertSame(['Achei na FAQ.'], $r['messages']);
        $this->assertSame(['buscar_faq'], $r['tools']);
        $this->assertSame([['buscar_faq', ['q' => 'prazo']]], $calls);
        $this->assertSame(['resultado' => 'Resposta da FAQ'], $this->llm->toolResults[0]['result']);
        $this->assertSame('CHATGPT', $this->llm->calls[0]['credential']['provider']);
        $this->assertStringContainsString('Você atende clientes.', $this->llm->calls[0]['system']);
        $this->assertStringContainsString('Contato: Ana', $this->llm->calls[0]['system']);
        $this->assertSame(['buscar_faq'], $this->llm->calls[0]['tools']);

        // A conversa continua na mesma sessão: o ChatGPT recebe as mensagens anteriores.
        $engine->run($sid, [['type' => 'user.message', 'content' => [['type' => 'text', 'text' => 'Obrigada']]]], $tool);
        $this->assertSame([['role' => 'user', 'content' => 'Qual o prazo?'], ['role' => 'assistant', 'content' => 'Achei na FAQ.'], ['role' => 'user', 'content' => 'Obrigada']], $this->llm->calls[1]['messages']);
    }

    public function test_login_pelo_servidor_gera_o_link_conclui_e_guarda_a_credencial_do_dono(): void
    {
        $this->enable();
        config(['orvya.captain.ai_login_url' => 'http://ai-login.test', 'orvya.captain.ai_login_secret' => 'segredo-teste']);
        $token = 'sk-ant-oat01-'.str_repeat('s', 40).'SERV';
        $id = '11111111-2222-3333-4444-555555555555';
        Http::fake([
            'ai-login.test/sessions' => Http::response(['id' => $id, 'provider' => 'CLAUDE', 'status' => 'starting', 'needsCode' => true], 201),
            'ai-login.test/sessions/'.$id.'/code' => Http::response(['id' => $id, 'provider' => 'CLAUDE', 'status' => 'completing', 'needsCode' => true]),
            'ai-login.test/sessions/'.$id => Http::sequence()
                ->push(['id' => $id, 'provider' => 'CLAUDE', 'status' => 'waiting', 'url' => 'https://claude.ai/oauth/authorize?x', 'needsCode' => true])
                ->push(['id' => $id, 'provider' => 'CLAUDE', 'status' => 'done', 'needsCode' => true, 'credential' => $token]),
        ]);
        $t = $this->createTenantWithOwner();
        $this->assertTrue($t['client']->get('/captain/account')->assertOk()->json('claude.serverLogin'));

        $t['client']->post('/captain/account/cli-login', ['provider' => 'CLAUDE'])->assertStatus(201)->assertJsonPath('login.id', $id);
        Http::assertSent(fn ($r) => $r->url() === 'http://ai-login.test/sessions' && $r->hasHeader('x-ai-login-secret', 'segredo-teste') && str_starts_with((string) $r['owner'], 'tenant:'.$t['tenant']->id.':'));
        $t['client']->get('/captain/account/cli-login/'.$id)->assertOk()->assertJsonPath('login.status', 'waiting')->assertJsonPath('login.url', 'https://claude.ai/oauth/authorize?x');

        // Outro escritório não lê nem conclui o login.
        $other = $this->createTenantWithOwner();
        $other['client']->get('/captain/account/cli-login/'.$id)->assertStatus(404);

        $t['client']->post('/captain/account/cli-login/'.$id.'/code', ['code' => 'codigo#estado'])->assertOk()->assertJsonPath('login.status', 'completing');
        Http::assertSent(fn ($r) => $r->url() === 'http://ai-login.test/sessions/'.$id.'/code' && $r['code'] === 'codigo#estado');
        $done = $t['client']->get('/captain/account/cli-login/'.$id)->assertOk();
        $this->assertSame('done', $done->json('login.status'));
        $this->assertNull($done->json('login.credential'));
        $this->assertSame(['connected' => true, 'kind' => 'CLAUDE_CODE'], array_intersect_key($done->json('account.claude'), array_flip(['connected', 'kind'])));
        $this->assertStringNotContainsString($token, $done->getContent());
        // Concluído, o login sai do cache: não dá para ler de novo.
        $t['client']->get('/captain/account/cli-login/'.$id)->assertStatus(404);
    }

    public function test_token_do_claude_code_so_e_recusado_com_401_e_o_popup_recebe_o_motivo(): void
    {
        $token = 'sk-ant-oat01-'.str_repeat('v', 40);
        // O token do setup-token é de inferência: a listagem de modelos pode responder 403 com o token válido.
        Http::fake(['api.anthropic.com/v1/models*' => Http::sequence()
            ->push(['error' => ['type' => 'permission_error']], 403)
            ->push(['error' => ['message' => 'OAuth access token is invalid.']], 401)]);
        $this->assertTrue((new OfficeLlmClient)->validateClaudeKey($token));
        $this->assertFalse((new OfficeLlmClient)->validateClaudeKey($token));

        // Recusado na hora de salvar: o login volta com o motivo, sem erro de formulário.
        $this->enable();
        config(['orvya.captain.ai_login_url' => 'http://ai-login.test', 'orvya.captain.ai_login_secret' => 'segredo-teste']);
        $id = '22222222-3333-4444-5555-666666666666';
        Http::fake([
            'ai-login.test/sessions' => Http::response(['id' => $id, 'provider' => 'CLAUDE', 'status' => 'starting', 'needsCode' => true], 201),
            'ai-login.test/sessions/'.$id => Http::response(['id' => $id, 'provider' => 'CLAUDE', 'status' => 'done', 'needsCode' => true, 'credential' => $token]),
        ]);
        $this->llm->validKey = false;
        $t = $this->createTenantWithOwner();
        $t['client']->post('/captain/account/cli-login', ['provider' => 'CLAUDE'])->assertStatus(201);
        $r = $t['client']->get('/captain/account/cli-login/'.$id)->assertOk();
        $this->assertSame('error', $r->json('login.status'));
        $this->assertStringContainsString('recusou este token', (string) $r->json('login.error'));
        $this->assertNull($r->json('account'));
    }

    public function test_login_do_codex_pelo_servidor_conecta_o_chatgpt_do_escritorio_e_do_motor(): void
    {
        $sa = $this->enable();
        config(['orvya.captain.ai_login_url' => 'http://ai-login.test', 'orvya.captain.ai_login_secret' => 'segredo-teste']);
        $exp = time() + 3600;
        $auth = self::codexAuth($exp);
        $ids = ['aaaaaaaa-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000002'];
        Http::fake([
            'ai-login.test/sessions' => Http::sequence()
                ->push(['id' => $ids[0], 'provider' => 'CODEX', 'status' => 'starting', 'needsCode' => false], 201)
                ->push(['id' => $ids[1], 'provider' => 'CODEX', 'status' => 'starting', 'needsCode' => false], 201),
            'ai-login.test/sessions/'.$ids[0] => Http::sequence()
                ->push(['id' => $ids[0], 'provider' => 'CODEX', 'status' => 'waiting', 'url' => 'https://auth.openai.com/codex/device', 'userCode' => 'ABCD-12345', 'needsCode' => false])
                ->push(['id' => $ids[0], 'provider' => 'CODEX', 'status' => 'done', 'needsCode' => false, 'credential' => $auth]),
            'ai-login.test/sessions/'.$ids[1] => Http::response(['id' => $ids[1], 'provider' => 'CODEX', 'status' => 'done', 'needsCode' => false, 'credential' => $auth]),
        ]);
        $t = $this->createTenantWithOwner();
        $t['client']->post('/captain/account/cli-login', ['provider' => 'CODEX'])->assertStatus(201);
        $t['client']->get('/captain/account/cli-login/'.$ids[0])->assertOk()->assertJsonPath('login.userCode', 'ABCD-12345');
        $done = $t['client']->get('/captain/account/cli-login/'.$ids[0])->assertOk();
        $this->assertSame(['connected' => true, 'via' => 'CODEX'], array_intersect_key($done->json('account.chatgpt'), array_flip(['connected', 'via'])));

        // No Motor, o mesmo login vale para o ChatGPT da plataforma.
        $sa['client']->post('/superadmin/captain/settings/cli-login', ['provider' => 'CODEX'])->assertStatus(201);
        $view = $sa['client']->get('/superadmin/captain/settings/cli-login/'.$ids[1])->assertOk();
        $this->assertTrue($view->json('settings.chatgpt.connected'));
        $this->assertSame('motor@orvya.com', $view->json('settings.chatgpt.email'));

        // Sem o segredo, não há login pelo servidor.
        config(['orvya.captain.ai_login_secret' => null]);
        $t['client']->post('/captain/account/cli-login', ['provider' => 'CODEX'])->assertStatus(422);
        $this->assertFalse($t['client']->get('/captain/account')->json('chatgpt.serverLogin'));
    }

    public function test_cliente_da_anthropic_soma_o_beta_de_oauth_ao_beta_do_pedido(): void
    {
        $body = (string) json_encode(['id' => 'msg_1', 'type' => 'message', 'role' => 'assistant', 'model' => 'claude-opus-5-5', 'content' => [['type' => 'text', 'text' => 'ok']],
            'stop_reason' => 'end_turn', 'stop_sequence' => null, 'usage' => ['input_tokens' => 1, 'output_tokens' => 1]]);
        $transport = new class($body) implements ClientInterface
        {
            /** @var list<RequestInterface> */
            public array $requests = [];

            public function __construct(private string $body) {}

            public function sendRequest(RequestInterface $request): ResponseInterface
            {
                $this->requests[] = $request;

                return new PsrResponse(200, ['Content-Type' => 'application/json'], $this->body);
            }
        };
        AnthropicClient::for('sk-ant-oat01-'.str_repeat('t', 40), ['transporter' => $transport, 'maxRetries' => 0])
            ->beta->messages->create(maxTokens: 10, messages: [['role' => 'user', 'content' => 'oi']], model: 'claude-opus-5-5', betas: ['context-management-2025-06-27']);
        $beta = $transport->requests[0]->getHeaderLine('anthropic-beta');
        $this->assertStringContainsString('context-management-2025-06-27', $beta);
        $this->assertStringContainsString(AnthropicClient::OAUTH_BETA, $beta);

        AnthropicClient::for('sk-ant-api03-'.str_repeat('k', 40), ['transporter' => $transport, 'maxRetries' => 0])
            ->messages->create(maxTokens: 10, messages: [['role' => 'user', 'content' => 'oi']], model: 'claude-opus-5-5');
        $this->assertStringNotContainsString(AnthropicClient::OAUTH_BETA, $transport->requests[1]->getHeaderLine('anthropic-beta'));
    }

    public function test_token_da_assinatura_responde_pelo_claude_code_oficial_no_servico_isolado(): void
    {
        config(['orvya.captain.ai_login_url' => 'http://ai-login.test', 'orvya.captain.ai_login_secret' => 'segredo-teste']);
        Http::fake(['ai-login.test/run' => Http::sequence()
            ->push(['text' => 'Resposta do Claude Code.', 'inputTokens' => 50, 'outputTokens' => 7])
            ->push(['error' => 'Invalid OAuth token', 'status' => 'auth'], 502)]);
        $token = 'sk-ant-oat01-'.str_repeat('r', 40);
        $events = [];
        $r = (new OfficeLlmClient)->run(['provider' => 'CLAUDE', 'apiKey' => $token], 'claude-opus-5-5', 'sistema', [
            ['role' => 'user', 'content' => 'Primeira'], ['role' => 'assistant', 'content' => 'Resposta'], ['role' => 'user', 'content' => 'Segunda'],
        ], [], null, 500, function (string $t, array $d) use (&$events) {
            $events[] = [$t, $d['text'] ?? null];

            return null;
        }, 'high');
        $this->assertSame(['text' => 'Resposta do Claude Code.', 'tools' => [], 'inputTokens' => 50, 'outputTokens' => 7], $r);
        $this->assertSame([['text', 'Resposta do Claude Code.']], $events);
        Http::assertSent(fn ($req) => $req->url() === 'http://ai-login.test/run' && $req->hasHeader('x-ai-login-secret', 'segredo-teste')
            && $req['token'] === $token && $req['model'] === 'claude-opus-5-5' && $req['effort'] === 'high' && $req['system'] === 'sistema'
            && str_contains($req['prompt'], 'Pessoa: Primeira') && str_contains($req['prompt'], 'Amicus: Resposta') && str_ends_with($req['prompt'], 'Segunda'));
        try {
            (new OfficeLlmClient)->run(['provider' => 'CLAUDE', 'apiKey' => $token], 'claude-opus-5-5', 's', [['role' => 'user', 'content' => 'oi']]);
            $this->fail('Deveria ter falhado.');
        } catch (OfficeLlmException $e) {
            $this->assertSame('AUTH', $e->kind);
        }
    }

    public function test_ponte_mcp_executa_as_ferramentas_na_requisicao_do_orvya(): void
    {
        config(['orvya.captain.ai_login_url' => 'http://ai-login.test', 'orvya.captain.ai_login_secret' => 'segredo-teste']);
        $run = 'aaaaaaaa-1111-2222-3333-444444444444';
        $call = 'bbbbbbbb-1111-2222-3333-444444444444';
        Http::fake([
            'ai-login.test/runs' => Http::response(['id' => $run], 201),
            'ai-login.test/runs/'.$run.'/next*' => Http::sequence()
                ->push(['type' => 'pending'])
                ->push(['type' => 'tool', 'callId' => $call, 'name' => 'buscar_processos', 'input' => ['termo' => 'Silva']])
                ->push(['type' => 'done', 'text' => 'Achei 1 processo.', 'inputTokens' => 900, 'outputTokens' => 20]),
            'ai-login.test/runs/'.$run.'/tools/'.$call => Http::response(['ok' => true]),
        ]);
        $seen = [];
        $events = [];
        $tools = [['name' => 'buscar_processos', 'description' => 'Busca processos', 'schema' => ['type' => 'object', 'properties' => ['termo' => ['type' => 'string']]]]];
        $r = (new OfficeLlmClient)->run(['provider' => 'CLAUDE', 'apiKey' => 'sk-ant-oat01-'.str_repeat('m', 40)], 'claude-opus-5-5', 'sistema', [['role' => 'user', 'content' => 'Processos do Silva?']], $tools,
            function (string $name, array $input) use (&$seen) {
                $seen[] = [$name, $input];

                return ['processos' => [['numero' => '0001234-56.2025.8.26.0100']]];
            }, 1000, function (string $type, array $data) use (&$events) {
                $events[] = [$type, $data['name'] ?? $data['text'] ?? null];

                return null;
            });
        $this->assertSame([['buscar_processos', ['termo' => 'Silva']]], $seen);
        $this->assertSame([['tool', 'buscar_processos'], ['text', 'Achei 1 processo.']], $events);
        $this->assertSame(['text' => 'Achei 1 processo.', 'tools' => ['buscar_processos'], 'inputTokens' => 900, 'outputTokens' => 20], $r);
        Http::assertSent(fn ($req) => $req->url() === 'http://ai-login.test/runs' && $req['tools'][0]['name'] === 'buscar_processos' && $req['tools'][0]['inputSchema']['properties']['termo']['type'] === 'string');
        Http::assertSent(fn ($req) => $req->url() === 'http://ai-login.test/runs/'.$run.'/tools/'.$call && str_contains((string) $req['result'], '0001234-56.2025.8.26.0100'));
    }

    public function test_token_da_assinatura_recusado_com_429_sem_limite_nao_vira_limite_de_uso(): void
    {
        $transport = new class implements ClientInterface
        {
            /** @var array<string, string> */
            public array $headers = [];

            public function sendRequest(RequestInterface $request): ResponseInterface
            {
                return new PsrResponse(429, ['Content-Type' => 'application/json', 'x-should-retry' => 'false'] + $this->headers, (string) json_encode(['type' => 'error', 'error' => ['type' => 'rate_limit_error', 'message' => 'Error']]));
            }
        };
        $client = new OfficeLlmClient(['transporter' => $transport, 'maxRetries' => 0]);
        $ask = fn (string $key) => $client->run(['provider' => 'CLAUDE', 'apiKey' => $key], 'claude-opus-5-5', 's', [['role' => 'user', 'content' => 'oi']]);
        try {
            $ask('sk-ant-oat01-'.str_repeat('t', 40));
            $this->fail('Deveria ter falhado.');
        } catch (OfficeLlmException $e) {
            $this->assertStringContainsString('não aceitou o token da assinatura', $e->getMessage());
        }
        // Com os cabeçalhos de um limite de verdade, continua sendo limite de uso.
        $transport->headers = ['retry-after' => '30'];
        try {
            $ask('sk-ant-oat01-'.str_repeat('t', 40));
            $this->fail('Deveria ter falhado.');
        } catch (OfficeLlmException $e) {
            $this->assertSame('LIMIT', $e->kind);
        }
    }

    public function test_cliente_usa_o_token_do_claude_code_como_bearer_com_o_beta_de_oauth(): void
    {
        $token = 'sk-ant-oat01-'.str_repeat('t', 40);
        Http::fake(['api.anthropic.com/v1/models*' => Http::response(['data' => []])]);
        $this->assertTrue((new OfficeLlmClient)->validateClaudeKey($token));
        Http::assertSent(fn ($r) => $r->hasHeader('Authorization', 'Bearer '.$token) && $r->hasHeader('anthropic-beta', OfficeLlmClient::OAUTH_BETA) && ! $r->hasHeader('x-api-key'));

        $body = json_encode(['id' => 'msg_1', 'type' => 'message', 'role' => 'assistant', 'model' => 'claude-opus-5-5', 'content' => [['type' => 'text', 'text' => 'Olá.']],
            'stop_reason' => 'end_turn', 'stop_sequence' => null, 'usage' => ['input_tokens' => 3, 'output_tokens' => 2]]);
        $transport = new class($body) implements ClientInterface
        {
            /** @var list<RequestInterface> */
            public array $requests = [];

            public function __construct(private string $body) {}

            public function sendRequest(RequestInterface $request): ResponseInterface
            {
                $this->requests[] = $request;

                return new PsrResponse(200, ['Content-Type' => 'application/json'], $this->body);
            }
        };
        $r = (new OfficeLlmClient(['transporter' => $transport, 'maxRetries' => 0]))->run(['provider' => 'CLAUDE', 'apiKey' => $token], 'claude-opus-5-5', 's', [['role' => 'user', 'content' => 'oi']]);
        $this->assertSame('Olá.', $r['text']);
        $req = $transport->requests[0];
        $this->assertSame('Bearer '.$token, $req->getHeaderLine('Authorization'));
        $this->assertStringContainsString(OfficeLlmClient::OAUTH_BETA, $req->getHeaderLine('anthropic-beta'));
        $this->assertSame('', $req->getHeaderLine('x-api-key'));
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
