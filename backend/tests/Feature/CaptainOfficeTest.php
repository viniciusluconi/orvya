<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Core\Database\Cuid;
use App\Core\Jobs\JobsService;
use App\Core\Services\SettingsService;
use App\Models\Activity;
use App\Models\Alert;
use App\Models\CaptainAccount;
use App\Models\CaptainUsage;
use App\Models\GlobalSetting;
use App\Models\Matter;
use App\Models\OutboundMessage;
use App\Models\Publication;
use App\Models\PublicationSearch;
use App\Models\Subscription;
use App\Modules\Captain\CaptainSettings;
use App\Modules\Captain\Office\FakeOfficeLlm;
use App\Modules\Captain\Office\OfficeLlm;
use App\Modules\Captain\Office\OfficeLlmCli;
use App\Modules\Captain\Office\OfficeLlmClient;
use App\Modules\Captain\Office\OfficeLlmException;
use App\Modules\Captain\Office\OfficePolicy;
use App\Modules\Captain\Office\OfficeTriage;
use GuzzleHttp\Psr7\Response as PsrResponse;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use Psr\Http\Client\ClientInterface;
use Psr\Http\Message\RequestInterface;
use Psr\Http\Message\ResponseInterface;
use Tests\TestCase;

require_once __DIR__.'/PlanosFixtures.php';

/**
 * O Assistente no app dos escritórios com o motor falso: a política do Super Admin, a chave de API única da plataforma,
 * as preferências do escritório (funcionalidades, quem usa, teto), as tarefas (editor, publicação com prazo calculado,
 * processo), o Copilot com as permissões de quem pergunta, as rotas de modelo, os créditos e a chave recusada.
 * Os dados de cada cenário são únicos; as configurações globais são apagadas ao fim de cada teste.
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
        app(SettingsService::class)->remove(OfficePolicy::CATALOG_KEY);
        // A chave de API do Assistente também é global.
        app(SettingsService::class)->remove(CaptainSettings::KEY);
        parent::tearDown();
    }

    /** @param array<string, mixed> $policy */
    private function enable(array $policy = []): array
    {
        $sa = $this->createSuperAdmin();
        $sa['client']->put('/superadmin/captain/offices/policy', $policy + ['enabled' => true])->assertOk()->assertJsonPath('policy.enabled', true);

        return $sa;
    }

    public function test_atualizar_modelos_busca_na_anthropic_e_oferece_os_novos(): void
    {
        $sa = $this->enable(['routes' => ['standard' => ['model' => 'claude-sonnet-5-5', 'effort' => 'low']]]);
        $url = '/superadmin/captain/offices/';
        $sa['client']->put($url.'policy', ['routes' => ['strong' => ['model' => 'claude-opus-6-1']]])->assertStatus(422);

        // Fora da lista: gerações antigas, com data no nome e famílias que o Assistente não usa.
        $this->llm->models = ['claude-opus-6-1', 'claude-opus-5-6', 'claude-opus-5-5', 'claude-sonnet-5-6', 'claude-sonnet-6', 'claude-sonnet-7-10', 'claude-haiku-5-5', 'claude-haiku-4-5-20251001', 'claude-opus-4-8', 'claude-mythos-5-2'];
        $r = $sa['client']->post($url.'models/refresh')->assertOk()
            ->assertJsonPath('refresh.api.ok', true)->assertJsonPath('refresh.subscription.ok', false)
            ->assertJsonPath('policy.modelNames.claude-sonnet-7-10', 'Claude Sonnet 7.10')->assertJsonPath('policy.modelNames.claude-sonnet-6', 'Claude Sonnet 6');
        // As duas mais novas por família, e o Sonnet 5.5 porque a rota Padrão o usa.
        $this->assertSame(['claude-opus-6-1', 'claude-opus-5-6', 'claude-sonnet-7-10', 'claude-sonnet-6', 'claude-sonnet-5-5', 'claude-haiku-5-5'], $r->json('policy.models'));
        $this->assertSame(['claude-opus-6-1', 'claude-sonnet-7-10', 'claude-sonnet-6'], $r->json('refresh.added'));
        // Sem preço na tabela, o modelo novo herda o da família e fica marcado para conferir.
        $this->assertSame(['claude-opus-6-1', 'claude-sonnet-7-10', 'claude-sonnet-6'], $r->json('policy.estimatedPrices'));
        $this->assertEquals(4, $r->json('policy.prices.claude-opus-6-1.input'));

        $sa['client']->put($url.'policy', ['routes' => ['strong' => ['model' => 'claude-opus-6-1', 'effort' => 'high']], 'prices' => ['claude-opus-6-1' => ['input' => 3, 'output' => 15, 'cacheWrite' => 4, 'cacheRead' => 0.1]]])->assertOk()
            ->assertJsonPath('policy.routes.strong.model', 'claude-opus-6-1')->assertJsonPath('policy.routes.standard.model', 'claude-sonnet-5-5')
            ->assertJsonPath('policy.estimatedPrices', ['claude-sonnet-7-10', 'claude-sonnet-6']);

        // Falha na busca: a lista fica como estava.
        $this->llm->models = null;
        $sa['client']->post($url.'models/refresh')->assertOk()->assertJsonPath('refresh.api.ok', false)->assertJsonPath('policy.models', $r->json('policy.models'));
        $support = $this->createSuperAdmin('SUPPORT');
        $support['client']->post($url.'models/refresh')->assertStatus(403);
    }

    public function test_modelos_da_assinatura_vem_do_claude_code_sem_enviar_pergunta(): void
    {
        $bin = tempnam(sys_get_temp_dir(), 'claude-falso');
        file_put_contents($bin, "#!/bin/sh\nread line\ncase \"\$line\" in *initialize*) ;; *) exit 1 ;; esac\necho '{\"type\":\"system\"}'\necho '{\"type\":\"control_response\",\"response\":{\"subtype\":\"success\",\"response\":{\"models\":[{\"value\":\"default\",\"resolvedModel\":\"claude-sonnet-5-6\"},{\"value\":\"opus\",\"resolvedModel\":\"claude-opus-5-6[1m]\",\"displayName\":\"Opus\"},{\"value\":\"sonnet\",\"resolvedModel\":\"claude-sonnet-5-6\",\"displayName\":\"Sonnet\"}]}}}'\nsleep 5\n");
        chmod($bin, 0755);
        config(['orvya.captain.claude_bin' => $bin]);
        try {
            $this->assertSame(['claude-sonnet-5-6', 'claude-opus-5-6'], array_column((new OfficeLlmCli)->models('token'), 'id'));
            file_put_contents($bin, "#!/bin/sh\nexit 1\n");
            $this->expectException(OfficeLlmException::class);
            (new OfficeLlmCli)->models('token');
        } finally {
            unlink($bin);
        }
    }

    public function test_politica_desligada_esconde_o_captain_e_ligada_libera_o_escritorio(): void
    {
        $t = $this->createTenantWithOwner();
        $t['client']->get('/captain/status')->assertOk()->assertJsonPath('available', false);
        $t['client']->post('/captain/tasks/rewrite', ['operation' => 'fix', 'text' => 'texto'])->assertStatus(422)->assertJsonPath('error.code', 'CAPTAIN_UNAVAILABLE');

        $sa = $this->enable();
        $status = $t['client']->get('/captain/status')->assertOk();
        $this->assertTrue($status->json('available'));
        $this->assertTrue($status->json('ready'));
        $this->assertTrue($status->json('canUse'));
        $this->assertNull($status->json('reason'));

        // Plano sem o Assistente.
        $plan = $this->setPlanFunctions($t['tenant']->id, []);
        $sa['client']->put('/superadmin/captain/offices/policy', ['plans' => [['id' => $plan->id, 'enabled' => false, 'credits' => 0]]])->assertOk();
        $t['client']->get('/captain/status')->assertOk()->assertJsonPath('available', false);
        $p = collect($sa['client']->get('/superadmin/captain/offices/policy')->assertOk()->json('policy.plans'))->firstWhere('id', $plan->id);
        $this->assertFalse($p['enabled']);

        // Só administradores alteram a política; o suporte só lê.
        $support = $this->createSuperAdmin('SUPPORT', ['CLIENTS']);
        $support['client']->get('/superadmin/captain/offices/policy')->assertOk();
        $support['client']->put('/superadmin/captain/offices/policy', ['enabled' => false])->assertStatus(403);
    }

    public function test_resposta_do_captain_usa_a_chave_da_plataforma_e_registra_o_uso(): void
    {
        $this->enable(['routes' => ['standard' => ['model' => 'claude-haiku-5-5', 'effort' => 'low']]]);
        $t = $this->createTenantWithOwner();
        $this->llm->script = [['text' => 'Texto corrigido.']];
        $r = $t['client']->post('/captain/tasks/rewrite', ['operation' => 'simple', 'text' => 'Fica Vossa Senhoria intimada'])->assertOk();
        $this->assertSame('Texto corrigido.', $r->json('text'));
        $call = $this->llm->calls[0];
        $this->assertStringStartsWith('sk-ant-plataforma-', $call['apiKey']);
        $this->assertSame('claude-haiku-5-5', $call['model']);
        $this->assertStringContainsString('linguagem simples', $call['system']);
        $u = CaptainUsage::admin()->where('tenantId', $t['tenant']->id)->sole();
        $this->assertSame(['EDITOR', 'OK', 'rewrite:simple', 'STANDARD'], [$u->feature, $u->status, $u->task, $u->route]);
        // Custo real: 100 tokens de entrada e 50 de saída no preço do Haiku 5.5; abaixo do mínimo, cobra 1 crédito.
        $this->assertSame('0.000035', $u->costUsd);
        $this->assertSame('1', $u->credits);
        $view = $t['client']->get('/captain/account')->assertOk();
        $this->assertSame(1, $view->json('usage.actions'));
        // A conta do escritório não guarda credencial nenhuma.
        $acc = CaptainAccount::admin()->where('tenantId', $t['tenant']->id)->sole();
        $this->assertSame([], array_intersect(['provider', 'model', 'effort', 'claudeKeyEnc', 'claudeKeyLast4', 'chatgptAccessToken', 'lastError'], array_keys($acc->getAttributes())));
    }

    public function test_rotas_de_modelo_vem_da_politica_do_super_admin(): void
    {
        $sa = $this->enable();
        $t = $this->createTenantWithOwner();
        // Sem nada escolhido, o dia a dia vai para a rota Padrão.
        $this->llm->script = [['text' => 'ok']];
        $t['client']->post('/captain/tasks/rewrite', ['operation' => 'fix', 'text' => 'texto'])->assertOk();
        $standard = OfficePolicy::DEFAULT_ROUTES[OfficePolicy::STANDARD];
        $this->assertSame([$standard['model'], $standard['effort']], [$this->llm->calls[0]['model'], $this->llm->calls[0]['effort']]);
        $policy = $sa['client']->get('/superadmin/captain/offices/policy')->assertOk();
        $this->assertSame(OfficePolicy::DEFAULT_ROUTES[OfficePolicy::STRONG]['model'], $policy->json('policy.routes.strong.model'));
        $this->assertEquals(4, $policy->json('policy.prices.claude-opus-5-5.input'));

        $sa['client']->put('/superadmin/captain/offices/policy', ['routes' => ['standard' => ['model' => 'claude-opus-5-5', 'effort' => 'altissima']]])->assertStatus(422);
        $sa['client']->put('/superadmin/captain/offices/policy', ['routes' => ['standard' => ['model' => 'modelo-x']]])->assertStatus(422);
        $sa['client']->put('/superadmin/captain/offices/policy', ['routes' => [
            'standard' => ['model' => 'claude-haiku-5-5', 'effort' => 'high'],
            'strong' => ['model' => 'claude-sonnet-5-5', 'effort' => null],
            'fallback' => null,
        ]])->assertOk()
            ->assertJsonPath('policy.routes.standard.model', 'claude-haiku-5-5')->assertJsonPath('policy.routes.strong.effort', null)
            ->assertJsonPath('policy.routes.fallback', null)
            // Publicações sem modelo próprio seguem a Padrão.
            ->assertJsonPath('policy.routes.publications.model', 'claude-haiku-5-5');
        // Com modelo próprio, a rota Publicações muda sozinha, sem mexer na Padrão.
        $sa['client']->put('/superadmin/captain/offices/policy', ['routes' => ['publications' => ['model' => 'claude-opus-5-5', 'effort' => 'low']]])->assertOk()
            ->assertJsonPath('policy.routes.publications.model', 'claude-opus-5-5')->assertJsonPath('policy.routes.publications.effort', 'low')
            ->assertJsonPath('policy.routes.standard.model', 'claude-haiku-5-5');
        $this->llm->script = [['text' => 'ok']];
        $t['client']->post('/captain/tasks/rewrite', ['operation' => 'fix', 'text' => 'texto'])->assertOk();
        $this->assertSame(['claude-haiku-5-5', 'high'], [end($this->llm->calls)['model'], end($this->llm->calls)['effort']]);

        // O escritório não escolhe modelo nem inteligência: esses campos não existem na conta dele.
        $t['client']->put('/captain/account', ['model' => 'claude-opus-5-5'])->assertOk();
        $t['client']->get('/captain/account')->assertOk()->assertJsonMissingPath('model')->assertJsonMissingPath('effort');
    }

    public function test_forte_que_falha_antes_de_responder_passa_para_a_reserva(): void
    {
        $sa = $this->enable();
        $t = $this->createTenantWithOwner();
        $matter = Matter::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'Silva x Banco', 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
        $json = (string) json_encode(['resumo' => 'Resumo.', 'situacaoAtual' => 'Fase inicial.', 'linhaDoTempo' => [], 'proximosPassos' => [], 'pontosDeAtencao' => []]);
        $this->llm->script = [['throw' => ['UPSTREAM', 'Sobrecarga.']], ['text' => $json]];
        $t['client']->post("/captain/tasks/matters/{$matter->id}")->assertOk();
        $this->assertSame(
            [OfficePolicy::DEFAULT_ROUTES[OfficePolicy::STRONG]['model'], OfficePolicy::DEFAULT_ROUTES[OfficePolicy::FALLBACK]['model']],
            array_column($this->llm->calls, 'model'),
        );
        $routes = CaptainUsage::admin()->where('tenantId', $t['tenant']->id)->orderBy('createdAt')->get(['route', 'status', 'credits'])
            ->map(fn ($u) => [$u->route, $u->status, $u->credits])->all();
        $this->assertSame([['STRONG', 'FAILED', '0'], ['FALLBACK', 'OK', '1']], $routes);

        // Sem Reserva, a falha chega à pessoa.
        $sa['client']->put('/superadmin/captain/offices/policy', ['routes' => ['fallback' => null]])->assertOk();
        $this->llm->script = [['throw' => ['UPSTREAM', 'Sobrecarga.']]];
        $t['client']->post("/captain/tasks/matters/{$matter->id}")->assertStatus(502);
    }

    public function test_falha_no_meio_registra_o_custo_e_a_reserva_segue_dali(): void
    {
        $this->enable();
        $t = $this->createTenantWithOwner();
        $matter = Matter::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'Silva x Banco', 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
        $this->llm->script = [['tools' => [['ver_processo', ['id' => $matter->id]]], 'throw' => ['UPSTREAM', 'Sobrecarga.']], ['text' => 'Resumo pronto.']];
        $t['client']->post('/captain/chat/messages', ['content' => 'Analise o processo a fundo', 'deep' => true])->assertOk()->streamedContent();

        // A Reserva recebe o que a Forte já tinha consultado, em vez de recomeçar.
        $this->assertCount(2, $this->llm->calls);
        $this->assertSame(['user', 'assistant', 'user'], array_column($this->llm->calls[1]['messages'], 'role'));
        $this->assertSame('tool_result', $this->llm->calls[1]['messages'][2]['content'][0]['type']);
        $this->assertCount(1, $this->llm->toolResults);

        $rows = CaptainUsage::admin()->where('tenantId', $t['tenant']->id)->where('route', '!=', 'LIGHT')->orderBy('createdAt')->get()->keyBy('status');
        $this->assertSame([100, 20, '0'], [$rows['FAILED']->inputTokens, $rows['FAILED']->outputTokens, (string) $rows['FAILED']->credits]);
        $this->assertGreaterThan(0, (float) $rows['FAILED']->costUsd);
    }

    public function test_cliente_que_falha_na_segunda_volta_devolve_o_gasto_e_a_conversa(): void
    {
        $transport = new class implements ClientInterface
        {
            private int $n = 0;

            public function sendRequest(RequestInterface $request): ResponseInterface
            {
                return ++$this->n === 1
                    ? new PsrResponse(200, ['Content-Type' => 'application/json'], (string) json_encode(['id' => 'msg_1', 'type' => 'message', 'role' => 'assistant', 'model' => 'claude-opus-5-5', 'stop_reason' => 'tool_use', 'stop_sequence' => null, 'usage' => ['input_tokens' => 30, 'output_tokens' => 7], 'content' => [['type' => 'tool_use', 'id' => 'tu_1', 'name' => 'buscar', 'input' => ['termo' => 'Silva']]]]))
                    : new PsrResponse(400, ['Content-Type' => 'application/json'], (string) json_encode(['type' => 'error', 'error' => ['type' => 'invalid_request_error', 'message' => 'x']]));
            }
        };
        try {
            (new OfficeLlmClient(['transporter' => $transport, 'maxRetries' => 0]))->run('sk-ant-x', 'claude-opus-5-5', 's', [['role' => 'user', 'content' => 'Busque']], [['name' => 'buscar', 'description' => 'd', 'schema' => ['type' => 'object', 'properties' => (object) []]]], static fn () => ['ok' => 1]);
            $this->fail('Deveria ter falhado.');
        } catch (OfficeLlmException $e) {
            $this->assertSame([30, 7], [$e->usage['inputTokens'] ?? null, $e->usage['outputTokens'] ?? null]);
            $this->assertSame(['user', 'assistant', 'user'], array_column($e->transcript, 'role'));
        }
    }

    public function test_chave_da_plataforma_cifrada_nunca_exposta_e_conferida_pelo_botao_testar(): void
    {
        $sa = $this->createSuperAdmin();
        // Sem chave salva, vale a do ambiente.
        $view = $sa['client']->get('/superadmin/captain/settings')->assertOk();
        $this->assertSame(['env', null, true], [$view->json('settings.keySource'), $view->json('settings.keyLast4'), $view->json('settings.ready')]);

        $sa['client']->put('/superadmin/captain/settings', ['apiKey' => 'chave-qualquer'])->assertStatus(422);
        $key = 'sk-ant-api03-'.str_repeat('k', 40).'fim1';
        $view = $sa['client']->put('/superadmin/captain/settings', ['apiKey' => $key])->assertOk();
        $this->assertSame(['settings', 'fim1', true], [$view->json('settings.keySource'), $view->json('settings.keyLast4'), $view->json('settings.ready')]);
        // Guardada cifrada: a chave não aparece em lugar nenhum da configuração.
        $stored = (string) json_encode(GlobalSetting::admin()->where('key', CaptainSettings::KEY)->value('value'));
        $this->assertStringNotContainsString($key, $stored);
        $this->assertSame($key, app(CaptainSettings::class)->apiKey());

        // O botão "Testar" pergunta à Anthropic e guarda a recusa.
        $this->llm->validKey = false;
        $r = $sa['client']->post('/superadmin/captain/settings/test', [])->assertOk();
        $this->assertFalse($r->json('ok'));
        $this->assertSame('A Anthropic recusou esta chave de API.', $r->json('settings.lastError'));
        $this->llm->validKey = true;
        $r = $sa['client']->post('/superadmin/captain/settings/test', [])->assertOk();
        $this->assertTrue($r->json('ok'));
        $this->assertNull($r->json('settings.lastError'));

        // Removida a chave salva, volta a do ambiente; sem ela, o Assistente fica sem chave.
        $sa['client']->put('/superadmin/captain/settings', ['removeKey' => true])->assertOk()->assertJsonPath('settings.keySource', 'env');
        config(['orvya.captain.anthropic_key' => null]);
        $sa['client']->get('/superadmin/captain/settings')->assertOk()->assertJsonPath('settings.keySource', null)->assertJsonPath('settings.ready', false);
        $sa['client']->post('/superadmin/captain/settings/test', [])->assertStatus(422)->assertJsonPath('error.code', 'CAPTAIN_NOT_CONFIGURED');

        // O suporte só lê; sem a área Clientes, nem isso.
        $support = $this->createSuperAdmin('SUPPORT', ['CLIENTS']);
        $support['client']->get('/superadmin/captain/settings')->assertOk();
        $support['client']->put('/superadmin/captain/settings', ['apiKey' => $key])->assertStatus(403);
        $other = $this->createSuperAdmin('SUPER_ADMIN', ['BILLING']);
        $other['client']->get('/superadmin/captain/settings')->assertStatus(403);
    }

    public function test_assinatura_do_claude_pode_valer_para_todos_os_escritorios(): void
    {
        $sa = $this->createSuperAdmin();
        $t1 = $this->createTenantWithOwner();
        $t2 = $this->createTenantWithOwner();
        $token = 'sk-ant-oat01-'.str_repeat('t', 20).'fim2';

        $sa['client']->put('/superadmin/captain/settings', [
            'subscriptionToken' => $token,
            'subscriptionTenantId' => CaptainSettings::ALL_TENANTS,
        ])->assertOk()
            ->assertJsonPath('settings.subscription.configured', true)
            ->assertJsonPath('settings.subscription.tokenLast4', 'fim2')
            ->assertJsonPath('settings.subscription.tenantId', null)
            ->assertJsonPath('settings.subscription.allOffices', true);

        // Sem a chave da plataforma, os dois escritórios respondem pela assinatura.
        config(['orvya.captain.anthropic_key' => null]);
        $settings = app(CaptainSettings::class);
        $this->assertSame(CaptainSettings::ALL_TENANTS, $settings->subscriptionTenantId());
        $this->assertTrue($settings->usesSubscription($t1['tenant']->id));
        $this->assertTrue($settings->usesSubscription($t2['tenant']->id));
        $this->assertTrue($settings->readyFor($t1['tenant']->id));

        // A escolha de um único escritório continua restrita a ele.
        $sa['client']->put('/superadmin/captain/settings', ['subscriptionTenantId' => $t1['tenant']->id])->assertOk()
            ->assertJsonPath('settings.subscription.tenantId', $t1['tenant']->id)
            ->assertJsonPath('settings.subscription.allOffices', false);
        $this->assertTrue($settings->usesSubscription($t1['tenant']->id));
        $this->assertFalse($settings->usesSubscription($t2['tenant']->id));

        // Sem token, a escolha não vale.
        $sa['client']->put('/superadmin/captain/settings', ['removeSubscription' => true])->assertOk()
            ->assertJsonPath('settings.subscription.configured', false)
            ->assertJsonPath('settings.subscription.tenantId', null)
            ->assertJsonPath('settings.subscription.allOffices', false);
        $this->assertFalse($settings->usesSubscription($t1['tenant']->id));
    }

    public function test_publicacao_resume_e_sugere_prazo_com_os_feriados_e_respeita_o_segredo(): void
    {
        $this->enable();
        $t = $this->createTenantWithOwner();
        $pub = Publication::admin()->create(['tenantId' => $t['tenant']->id, 'source' => 'IMPORT', 'publishedAt' => Carbon::parse('2026-03-02 12:00:00'), 'content' => 'Intime-se o autor para réplica no prazo de 15 dias.', 'status' => 'RECEIVED']);
        $json = ['resumo' => 'Intimação para réplica.', 'ato' => 'INTIMACAO', 'atoDescricao' => 'Intimação para réplica', 'providencia' => 'Apresentar réplica.',
            'prazo' => ['existe' => true, 'dias' => 15, 'contagem' => 'UTEIS', 'finalidade' => 'Réplica à contestação', 'fundamento' => 'prazo de 15 dias'],
            'audiencia' => ['existe' => false], 'tarefa' => ['existe' => true, 'titulo' => 'Avisar o cliente'], 'pontosDeAtencao' => ['Conferir documentos']];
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

    public function test_triagem_automatica_urgente_avisa_quem_recebe_as_publicacoes_sem_o_conteudo(): void
    {
        $this->enable();
        $t = $this->createTenantWithOwner();
        $tenantId = $t['tenant']->id;
        PublicationSearch::admin()->create([
            'tenantId' => $tenantId, 'personKind' => 'PF', 'name' => 'Ana Ribeiro Prado', 'homonymRisk' => false, 'oabNumber' => '123456', 'oabUf' => 'SP',
            'scope' => 'ALL', 'states' => [], 'recipientIds' => [$t['user']->id], 'isActive' => true, 'activeFrom' => Carbon::now()->subDay(),
        ]);
        // A urgência é calculada pelo sistema (prazo de até 5 dias é ALTA), não pelo modelo.
        $json = static fn (int $days) => "```json\n".json_encode(['resumo' => "Intimação para pagar em $days dias.", 'ato' => 'INTIMACAO', 'atoDescricao' => 'Intimação para pagamento',
            'providencia' => 'Pagar ou impugnar.', 'prazo' => ['existe' => true, 'dias' => $days, 'contagem' => 'UTEIS', 'finalidade' => 'Pagamento', 'fundamento' => 'art. 523'],
            'audiencia' => ['existe' => false], 'tarefa' => ['existe' => false], 'pontosDeAtencao' => []])."\n```";
        $publication = fn (string $content) => Publication::admin()->create(['tenantId' => $tenantId, 'source' => 'IMPORT', 'publishedAt' => Carbon::now()->subHours(2),
            'content' => $content, 'cnjNumber' => '0001234-56.2026.8.26.0100', 'status' => 'RECEIVED']);
        // Como o executor da fila: o job roda no contexto do escritório da publicação.
        $run = static fn (Publication $p) => Ctx::runAsTenant($tenantId, static fn () => app(JobsService::class)->runNow(OfficeTriage::JOB, ['publicationId' => $p->id, '__tenantId' => $tenantId]));

        $urgent = $publication('Fica a parte executada intimada para pagar o débito em 5 dias.');
        $this->llm->script = [['text' => $json(5)]];
        $this->assertSame(['situacao' => 'OK', 'avisados' => 1], $run($urgent));
        $alert = Alert::admin()->where('tenantId', $tenantId)->where('userId', $t['user']->id)->sole();
        $this->assertSame('PUBLICATION', $alert->category);
        $this->assertSame('Publicação urgente', $alert->title);
        $this->assertSame("/app/publications/{$urgent->id}", $alert->link);
        $this->assertTrue((bool) $alert->important);
        // O push aparece na tela bloqueada: só o número do processo, nem o texto nem o resumo.
        $this->assertStringContainsString('0001234-56.2026.8.26.0100', (string) $alert->body);
        $this->assertStringNotContainsString('intimada', (string) $alert->body);
        $this->assertStringNotContainsString('Intimação', (string) $alert->body);

        // Prazo maior (urgência média): a triagem fica guardada, sem aviso.
        $this->llm->script = [['text' => $json(15)]];
        $this->assertSame(['situacao' => 'OK', 'avisados' => 0], $run($publication('Vista ao autor para manifestação.')));
        $this->assertSame(1, Alert::admin()->where('tenantId', $tenantId)->count());
    }

    /** Uma publicação que chegou agora, ainda sem triagem. */
    private function chegou(string $tenantId, string $content = 'Vista ao autor para manifestação em 15 dias.'): Publication
    {
        return Publication::admin()->create(['tenantId' => $tenantId, 'source' => 'IMPORT', 'publishedAt' => Carbon::now()->subHours(2), 'content' => $content, 'status' => 'RECEIVED']);
    }

    /** @return list<string> as publicações que a volta da triagem pôs na fila */
    private static function naFila(): array
    {
        $ids = [];
        foreach (app(JobsService::class)->records() as $job) {
            if (($job['name'] ?? '') === OfficeTriage::JOB) {
                $ids[] = (string) ($job['data']['publicationId'] ?? '');
            }
        }

        return $ids;
    }

    public function test_triagem_automatica_que_para_aos_80_por_cento_avisa_na_tela_e_uma_vez_no_mes(): void
    {
        $this->enable(['defaultCredits' => 10, 'credit' => ['minPerQuestion' => 1]]);
        $t = $this->createTenantWithOwner();
        $tenantId = $t['tenant']->id;
        $lawyer = $this->addMember($tenantId, 'SUPERVISED_LAWYER');
        PublicationSearch::admin()->create([
            'tenantId' => $tenantId, 'personKind' => 'PF', 'name' => 'Ana Ribeiro Prado', 'homonymRisk' => false, 'oabNumber' => '123456', 'oabUf' => 'SP',
            'scope' => 'ALL', 'states' => [], 'recipientIds' => [$lawyer['user']->id], 'isActive' => true, 'activeFrom' => Carbon::now()->subDay(),
        ]);
        $this->assertFalse($t['client']->get('/captain/status')->assertOk()->json('triagePaused'));

        // O gasto do chat também conta: com 8 de 10 créditos usados, a triagem para, mas a equipe ainda pergunta.
        CaptainUsage::admin()->create(['tenantId' => $tenantId, 'feature' => 'COPILOT', 'task' => 'chat', 'model' => 'claude-opus-5-5', 'route' => 'STANDARD', 'status' => 'OK', 'costUsd' => '0.1', 'credits' => '8']);
        $p = $this->chegou($tenantId);
        app(OfficeTriage::class)->due();
        $this->assertNotContains($p->id, self::naFila());
        $status = $t['client']->get('/captain/status')->assertOk();
        $this->assertSame([true, true], [$status->json('triagePaused'), $status->json('canUse')]);
        $this->assertTrue($t['client']->get('/captain/account')->assertOk()->json('triagePaused'));

        // Quem recebe as publicações e quem administra o escritório ficam sabendo, uma vez no mês.
        app(OfficeTriage::class)->due();
        $alerts = Alert::admin()->where('tenantId', $tenantId)->get();
        $this->assertEqualsCanonicalizing([$t['user']->id, $lawyer['user']->id], $alerts->pluck('userId')->all());
        $this->assertSame(['Triagem automática das publicações parada'], $alerts->pluck('title')->unique()->values()->all());
        $this->assertStringContainsString('80%', (string) $alerts[0]->body);

        // Desligada pelo escritório, não está parada: ninguém é avisado de novo.
        $t['client']->put('/captain/account', ['features' => ['triage' => false]])->assertOk()->assertJsonPath('triagePaused', false);
    }

    public function test_publicacoes_paradas_de_um_escritorio_nao_travam_a_triagem_dos_outros(): void
    {
        $this->enable();
        $parado = $this->createTenantWithOwner();
        $parado['client']->put('/captain/account', ['features' => ['triage' => false]])->assertOk();
        $outro = $this->createTenantWithOwner();
        $rows = [];
        for ($i = 0; $i < 500; $i++) {
            $rows[] = ['id' => Cuid::generate(), 'tenantId' => $parado['tenant']->id, 'source' => 'IMPORT', 'publishedAt' => Carbon::now()->subDay(), 'content' => 'Intimação.', 'status' => 'RECEIVED', 'createdAt' => Carbon::now()->subDays(2)];
        }
        Publication::insertRows($rows);
        $p = $this->chegou($outro['tenant']->id);

        app(OfficeTriage::class)->due();
        // O banco de testes segue para outros cenários: as 500 saem antes da conferência.
        Publication::admin()->where('tenantId', $parado['tenant']->id)->delete();
        $this->assertContains($p->id, self::naFila());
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
        $this->assertSame([1, ['Revisional Silva']], [$found['total'], array_column($found['itens'], 'titulo')]);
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

    public function test_creditos_do_plano_pelo_custo_real_e_teto_do_escritorio(): void
    {
        $sa = $this->enable(['defaultCredits' => 3, 'credit' => ['minPerQuestion' => 1]]);
        $t = $this->createTenantWithOwner();
        $status = $t['client']->get('/captain/status')->assertOk();
        $this->assertEquals([3, 3, false, false], [$status->json('credits.total'), $status->json('credits.left'), $status->json('credits.low'), $status->json('credits.blocked')]);
        $t['client']->post('/captain/tasks/rewrite', ['operation' => 'fix', 'text' => 'a'])->assertOk();
        $t['client']->post('/captain/tasks/rewrite', ['operation' => 'fix', 'text' => 'b'])->assertOk();
        // Sobrou 1 de 3: abaixo de 20%? Não (33%). Gastos os 3, o Assistente para.
        $this->assertFalse($t['client']->get('/captain/status')->json('credits.low'));
        $t['client']->post('/captain/tasks/rewrite', ['operation' => 'fix', 'text' => 'c'])->assertOk();
        $status = $t['client']->get('/captain/status')->assertOk();
        $this->assertEquals([0, true, true, false], [$status->json('credits.left'), $status->json('credits.low'), $status->json('credits.blocked'), $status->json('canUse')]);
        $this->assertStringContainsString('créditos do Assistente deste mês acabaram', (string) $status->json('reason'));
        $t['client']->post('/captain/tasks/rewrite', ['operation' => 'fix', 'text' => 'd'])->assertStatus(402);

        // O custo real vira crédito pelo câmbio, com a margem, dividido pelo valor do crédito.
        $sa['client']->put('/superadmin/captain/offices/policy', ['defaultCredits' => 1000, 'credit' => ['valueCents' => 1, 'marginPct' => 0, 'usdBrl' => 5, 'minPerQuestion' => 0]])->assertOk();
        $policy = app(OfficePolicy::class);
        $this->assertSame(0.5, $policy->credits(0.001, true));
        $sa['client']->put('/superadmin/captain/offices/policy', ['credit' => ['marginPct' => 50]])->assertOk();
        $this->assertSame(0.75, $policy->credits(0.001, true));

        // O teto do escritório vale quando é menor que os créditos do plano.
        $t['client']->put('/captain/account', ['monthlyCreditLimit' => 3])->assertOk();
        $t['client']->post('/captain/tasks/rewrite', ['operation' => 'fix', 'text' => 'e'])->assertStatus(402);
        $view = $t['client']->get('/captain/account')->assertOk();
        $this->assertEquals([3, 1000, 3], [$view->json('usage.actions'), $view->json('usage.planCredits'), $view->json('usage.total')]);
        // Funcionalidade desligada.
        $t['client']->put('/captain/account', ['monthlyCreditLimit' => null, 'features' => ['editor' => false]])->assertOk();
        $t['client']->post('/captain/tasks/rewrite', ['operation' => 'fix', 'text' => 'f'])->assertStatus(422)->assertJsonPath('error.code', 'CAPTAIN_FEATURE_OFF');
    }

    public function test_chave_recusada_fica_registrada_para_a_plataforma_e_o_escritorio_so_ve_indisponivel(): void
    {
        $this->enable();
        $sa = $this->createSuperAdmin();
        $t = $this->createTenantWithOwner();
        $this->llm->script = [['throw' => ['AUTH', 'authentication_error: invalid x-api-key']], ['throw' => ['LIMIT', 'Limite.']], ['text' => 'ok']];

        // O escritório recebe um texto genérico, sem falar de chave, de provedor nem de tecnologia.
        $r = $t['client']->post('/captain/tasks/rewrite', ['operation' => 'fix', 'text' => 'a'])->assertStatus(502);
        $this->assertSame('O Assistente está indisponível no momento. Tente mais tarde.', $r->json('error.message'));
        $this->assertStringNotContainsStringIgnoringCase('chave', (string) $r->json('error.message'));

        // Quem cuida da plataforma vê o motivo em Super Admin › Assistente › Configurações.
        $settings = $sa['client']->get('/superadmin/captain/settings')->assertOk();
        $this->assertSame('authentication_error: invalid x-api-key', $settings->json('settings.lastError'));
        $this->assertNotNull($settings->json('settings.lastErrorAt'));

        $t['client']->post('/captain/tasks/rewrite', ['operation' => 'fix', 'text' => 'a'])->assertStatus(429);
        $t['client']->post('/captain/tasks/rewrite', ['operation' => 'fix', 'text' => 'a'])->assertOk();
        // Respondeu: o erro guardado é apagado.
        $this->assertNull($sa['client']->get('/superadmin/captain/settings')->json('settings.lastError'));

        $usage = $t['client']->get('/captain/usage')->assertOk();
        $this->assertSame(2, $usage->json('failed'));
        $this->assertEquals(['EDITOR' => 1], $usage->json('byFeature'));
    }

    public function test_falha_do_motor_chega_ao_escritorio_sem_fornecedor_nem_codigo(): void
    {
        // Antes da primeira requisição: a rota guarda o controlador, que já teria o Claude Code de verdade.
        $this->mock(OfficeLlmCli::class)->shouldReceive('run')->andThrow(new OfficeLlmException('AUTH', 'O token da assinatura do Claude foi recusado.'));
        $sa = $this->enable(['routes' => ['fallback' => null]]);
        $t = $this->createTenantWithOwner();
        $ask = static fn () => (string) $t['client']->post('/captain/tasks/rewrite', ['operation' => 'fix', 'text' => 'a'])->json('error.message');
        $this->llm->script = [
            ['throw' => ['LIMIT', 'A conta da Anthropic atingiu o limite de uso. Tente mais tarde.']],
            ['throw' => ['REQUEST', 'A Anthropic recusou o pedido (HTTP 400).']],
            ['throw' => ['UPSTREAM', 'Falha no Claude Code: exit 1']],
        ];
        $messages = [$ask(), $ask(), $ask()];

        // A assinatura recusada, sem chave de API para responder no lugar: o que fazer é da plataforma, não do escritório.
        config(['orvya.captain.anthropic_key' => null]);
        $sa['client']->put('/superadmin/captain/settings', ['subscriptionToken' => 'sk-ant-oat01-'.str_repeat('t', 20), 'subscriptionTenantId' => $t['tenant']->id])->assertOk();
        $messages[] = $ask();
        $this->assertSame('O token da assinatura do Claude foi recusado.', $sa['client']->get('/superadmin/captain/settings')->json('settings.subscription.lastError'));

        $this->assertCount(4, array_unique($messages));
        foreach ($messages as $message) {
            $this->assertStringStartsWith('O Assistente ', $message);
            $this->assertDoesNotMatchRegularExpression('/Anthropic|Claude|HTTP|token|chave|Super Admin|exit/i', $message);
        }
        // O motivo de verdade fica no uso, para quem cuida da plataforma.
        $this->assertTrue(CaptainUsage::admin()->where('tenantId', $t['tenant']->id)->where('error', 'like', '%HTTP 400%')->exists());
    }

    /** Ninguém fica olhando a tela de configurações: a chave recusada para o Assistente de todos os escritórios, e a equipe precisa saber. */
    public function test_chave_recusada_avisa_os_super_admins_por_email_uma_vez_por_ocorrencia(): void
    {
        $sa = $this->enable();
        $t = $this->createTenantWithOwner();
        $recusa = ['throw' => ['AUTH', 'authentication_error: invalid x-api-key']];
        $this->llm->script = [$recusa, $recusa, ['text' => 'ok'], $recusa];
        $pede = static fn () => $t['client']->post('/captain/tasks/rewrite', ['operation' => 'fix', 'text' => 'a']);
        $avisos = static fn () => OutboundMessage::admin()->where('to', $sa['email'])->where('template', 'ops.alert')->pluck('subject')->all();
        $pede()->assertStatus(502);
        $pede()->assertStatus(502);
        $this->assertSame(['Assistente parado: chave recusada — Orvya'], $avisos());
        $pede()->assertOk();
        $pede()->assertStatus(502);
        $this->assertCount(2, $avisos());
    }

    /** Assinatura para todos os escritórios, com o token recusado a cada pergunta. */
    private function assinaturaRecusada(array $sa): void
    {
        $sa['client']->put('/superadmin/captain/settings', ['subscriptionToken' => 'sk-ant-oat01-'.str_repeat('t', 24), 'subscriptionTenantId' => CaptainSettings::ALL_TENANTS])->assertOk();
        $this->app->instance(OfficeLlmCli::class, new class extends OfficeLlmCli
        {
            public function run(string $apiKey, string $model, string $system, array $messages, array $tools = [], ?callable $execute = null, int $maxTokens = 4000, ?callable $onEvent = null, ?string $effort = null): array
            {
                throw new OfficeLlmException('AUTH', 'token recusado');
            }
        });
    }

    /** @return list<array{0: string, 1: string}> assunto e texto dos alertas deste administrador */
    private static function alertas(string $email): array
    {
        return OutboundMessage::admin()->where('to', $email)->where('template', 'ops.alert')->orderBy('createdAt')->get()
            ->map(static fn (OutboundMessage $m) => [$m->subject, (string) $m->payload['text']])->all();
    }

    public function test_token_da_assinatura_recusado_com_a_chave_respondendo_nao_diz_que_o_assistente_parou(): void
    {
        $sa = $this->enable();
        $t = $this->createTenantWithOwner();
        $this->assinaturaRecusada($sa);
        $this->llm->script = [['text' => 'respondeu pela chave'], ['text' => 'de novo']];
        $pede = static fn () => $t['client']->post('/captain/tasks/rewrite', ['operation' => 'fix', 'text' => 'a']);
        $pede()->assertOk()->assertJsonPath('text', 'respondeu pela chave');
        $pede()->assertOk();
        $alertas = self::alertas($sa['email']);
        $this->assertSame(['Assistente: token da assinatura recusado — Orvya'], array_column($alertas, 0));
        $this->assertStringContainsString('continuam atendidos pela chave de API, com custo por uso', $alertas[0][1]);
        $this->assertStringNotContainsString('indisponível', $alertas[0][1]);
    }

    public function test_token_da_assinatura_recusado_sem_chave_que_responda_diz_que_o_assistente_parou(): void
    {
        $sa = $this->enable();
        $t = $this->createTenantWithOwner();
        $this->assinaturaRecusada($sa);
        $pede = static fn () => $t['client']->post('/captain/tasks/rewrite', ['operation' => 'fix', 'text' => 'a'])->assertStatus(502);
        // A chave de API também é recusada: ninguém responde no lugar da assinatura.
        $this->llm->script = [['throw' => ['AUTH', 'authentication_error: invalid x-api-key']]];
        $pede();
        $this->assertEqualsCanonicalizing(['Assistente parado: token recusado — Orvya', 'Assistente parado: chave recusada — Orvya'], array_column(self::alertas($sa['email']), 0));

        // Sem chave de API nenhuma.
        app(CaptainSettings::class)->clearFailure(true);
        config(['orvya.captain.anthropic_key' => null]);
        $pede();
        $this->assertSame(2, array_count_values(array_column(self::alertas($sa['email']), 0))['Assistente parado: token recusado — Orvya']);
    }

    public function test_super_admin_ve_os_creditos_por_escritorio_e_o_gasto_por_rota(): void
    {
        $t = $this->ativo();
        $sa = $this->enable(['defaultCredits' => 50, 'credit' => ['usdBrl' => 5]]);
        $plan = Subscription::admin()->where('tenantId', $t['tenant']->id)->value('planId');
        $sa['client']->put('/superadmin/captain/offices/policy', ['plans' => [['id' => $plan, 'enabled' => true, 'credits' => 40]]])->assertOk();
        $last = Carbon::now('America/Sao_Paulo')->startOfMonth()->subDays(10);
        $month = $last->format('Y-m');
        // O gasto por rota soma todos os escritórios: conta o que este teste acrescentou.
        $routes = static fn () => collect($sa['client']->get('/superadmin/captain/offices?month='.$month)->assertOk()->json('routes'))->keyBy('route');
        $before = $routes();
        $base = ['tenantId' => $t['tenant']->id, 'feature' => 'COPILOT', 'task' => 'chat', 'model' => 'claude-opus-5-5', 'createdAt' => $last->copy()->utc()];
        foreach (range(1, 3) as $i) {
            CaptainUsage::admin()->create($base + ['route' => 'STRONG', 'status' => 'OK', 'inputTokens' => 1000, 'outputTokens' => 100, 'costUsd' => '0.006', 'credits' => '2']);
        }
        CaptainUsage::admin()->create($base + ['route' => 'LIGHT', 'model' => 'claude-haiku-5-5', 'status' => 'OK', 'costUsd' => '0.0001', 'credits' => '0.01']);
        CaptainUsage::admin()->create($base + ['route' => 'STRONG', 'status' => 'FAILED']);
        $list = $sa['client']->get('/superadmin/captain/offices?month='.$month)->assertOk();
        $row = collect($list->json('offices'))->firstWhere('tenantId', $t['tenant']->id);
        $this->assertSame([3, 40], [$row['actions'], $row['totalCredits']]);
        $this->assertEqualsWithDelta(6.01, $row['credits'], 0.0001);
        $this->assertEqualsWithDelta(0.09, $row['costBrl'], 0.001);
        $after = $routes();
        $added = static fn (string $route, string $field) => $after[$route][$field] - $before[$route][$field];
        $this->assertSame([3, 1, 3300], [$added('strong', 'answers'), $added('strong', 'failed'), $added('strong', 'inputTokens') + $added('strong', 'outputTokens')]);
        $this->assertSame([1, 0], [$added('light', 'answers'), $added('standard', 'answers')]);
        // A cobrança de respostas extras saiu: o Assistente para quando os créditos acabam.
        $sa['client']->post("/superadmin/captain/offices/{$t['tenant']->id}/invoice", ['month' => $month])->assertStatus(404);
    }

    public function test_cliente_da_anthropic_por_streaming_conduz_as_ferramentas_e_para_quando_pedem(): void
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
        $r = $client->run('sk-ant-x', 'claude-opus-5-5', 's', [['role' => 'user', 'content' => 'Busque Silva']], $tools,
            function (string $name, array $in) use (&$seen) {
                $seen[] = [$name, $in];

                return ['ok' => 1];
            }, 4000, function (string $type, array $data) use (&$events) {
                $events[] = [$type, $data['text'] ?? $data['name']];

                return null;
            });
        $this->assertSame([['text', 'Vou '], ['text', 'buscar.'], ['tool', 'buscar'], ['text', "\n\nAchei "], ['text', '1 processo.']], $events);
        $this->assertSame([['buscar', ['termo' => 'Silva']]], $seen);
        $this->assertSame(['text' => "Vou buscar.\n\nAchei 1 processo.", 'tools' => ['buscar'], 'inputTokens' => 40, 'outputTokens' => 28, 'cacheReadTokens' => 0, 'cacheWriteTokens' => 0, 'cacheWrite1hTokens' => 0], $r);
        // A segunda volta leva a resposta da ferramenta.
        $second = json_decode((string) $transport->requests[1]->getBody(), true);
        $this->assertTrue($second['stream']);
        $this->assertSame(['type' => 'ephemeral'], $second['cache_control']);
        $this->assertSame('tool_result', end($second['messages'])['content'][0]['type']);
        $this->assertSame('{"ok":1}', end($second['messages'])['content'][0]['content']);

        $n = 0;
        $r = $client->run('sk-ant-x', 'claude-opus-5-5', 's', [['role' => 'user', 'content' => 'Explique']], [], null, 4000, function () use (&$n) {
            return ++$n < 2 ? null : false;
        });
        $this->assertTrue($r['stopped']);
        $this->assertSame('Uma resposta', $r['text']);
    }

    public function test_chave_recusada_com_429_sem_os_cabecalhos_de_limite_nao_vira_limite_de_uso(): void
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
        $ask = fn () => $client->run('sk-ant-api03-'.str_repeat('t', 40), 'claude-opus-5-5', 's', [['role' => 'user', 'content' => 'oi']]);
        try {
            $ask();
            $this->fail('Deveria ter falhado.');
        } catch (OfficeLlmException $e) {
            $this->assertSame('UPSTREAM', $e->kind);
        }
        // Com os cabeçalhos de um limite de verdade, continua sendo limite de uso.
        $transport->headers = ['retry-after' => '30'];
        try {
            $ask();
            $this->fail('Deveria ter falhado.');
        } catch (OfficeLlmException $e) {
            $this->assertSame('LIMIT', $e->kind);
        }
    }

    public function test_cliente_confere_a_chave_na_anthropic_com_o_cabecalho_da_api(): void
    {
        $key = 'sk-ant-api03-'.str_repeat('k', 40);

        // Uma resposta por vez, trocada aqui: um segundo `Http::fake` não substituiria o primeiro, e a conferência
        // continuaria recebendo o 200 do começo.
        $resposta = Http::response(['data' => []]);
        Http::fake(function () use (&$resposta) {
            return $resposta;
        });

        $this->assertTrue((new OfficeLlmClient)->validateKey($key));
        Http::assertSent(fn ($r) => $r->url() === 'https://api.anthropic.com/v1/models?limit=1'
            && $r->hasHeader('x-api-key', $key) && $r->hasHeader('anthropic-version', '2023-06-01') && ! $r->hasHeader('Authorization'));

        // 401 e 403 são a chave recusada; os outros erros são falha de momento.
        $resposta = Http::response(['error' => ['message' => 'invalid x-api-key']], 401);
        $this->assertFalse((new OfficeLlmClient)->validateKey($key));

        $resposta = Http::response([], 403);
        $this->assertFalse((new OfficeLlmClient)->validateKey($key));

        $resposta = Http::response([], 500);
        try {
            (new OfficeLlmClient)->validateKey($key);
            $this->fail('Deveria ter falhado.');
        } catch (OfficeLlmException $e) {
            $this->assertSame('UPSTREAM', $e->kind);
            $this->assertStringContainsString('HTTP 500', $e->getMessage());
        }
    }
}
