<?php

namespace Tests\Feature;

use App\Core\Services\SettingsService;
use App\Models\CaptainMcpTool;
use App\Models\CaptainRun;
use App\Models\CaptainToolCall;
use App\Modules\Captain\CaptainSettings;
use App\Modules\Captain\Knowledge\Embeddings;
use App\Modules\Captain\Knowledge\FakeEmbeddings;
use App\Modules\Captain\Office\FakeOfficeLlm;
use App\Modules\Captain\Office\OfficeLlm;
use App\Modules\Captain\Office\OfficePolicy;
use App\Modules\Captain\Tools\RunService;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

require_once __DIR__.'/PlanosFixtures.php';

/**
 * As ferramentas do Assistente que vêm de fora do Orvya (as próprias do escritório e as dos servidores MCP), o Playground
 * e — o que mais importa — a regra de que nada que altera dados roda sem a pessoa confirmar na tela.
 *
 * O motor do modelo, o serviço de embeddings e o HTTP de saída são falsos: nenhum teste chama serviço pago nem sai
 * para a internet.
 */
class CaptainToolsTest extends TestCase
{
    use PlanosFixtures;

    private FakeOfficeLlm $llm;

    protected function setUp(): void
    {
        parent::setUp();
        $this->llm = new FakeOfficeLlm;
        $this->app->instance(OfficeLlm::class, $this->llm);
        $this->app->instance(Embeddings::class, new FakeEmbeddings);
        config(['orvya.captain.anthropic_key' => 'sk-ant-plataforma-'.str_repeat('x', 20)]);
        Http::preventStrayRequests();
    }

    protected function tearDown(): void
    {
        app(SettingsService::class)->remove(OfficePolicy::KEY);
        app(SettingsService::class)->remove(CaptainSettings::KEY);
        parent::tearDown();
    }

    private function enable(): void
    {
        $sa = $this->createSuperAdmin();
        $sa['client']->put('/superadmin/captain/offices/policy', ['enabled' => true])->assertOk();
    }

    /** @return array{0: array<string, mixed>, 1: string} o escritório e o assistente padrão dele */
    private function office(): array
    {
        $this->enable();
        $t = $this->createTenantWithOwner();
        $assistantId = $t['client']->get('/captain/knowledge/assistants')->json('items.0.id');

        return [$t, $assistantId];
    }

    // ---------- Ferramentas próprias ----------

    public function test_ferramenta_de_consulta_e_de_alteracao_sao_marcadas_de_forma_diferente(): void
    {
        [$t, $assistantId] = $this->office();

        $consulta = $t['client']->post("/captain/tools/assistants/$assistantId/custom", [
            'title' => 'Consultar saldo',
            'description' => 'Saldo do cliente no sistema do escritório.',
            'endpointUrl' => 'https://ferramenta.teste/saldo/{{ cpf }}',
            'httpMethod' => 'GET',
            'params' => [['name' => 'cpf', 'description' => 'CPF do cliente', 'required' => true]],
        ])->assertStatus(201);
        $this->assertTrue($consulta->json('readOnly'));
        $this->assertSame('custom_consultar_saldo', $consulta->json('slug'));

        $alteracao = $t['client']->post("/captain/tools/assistants/$assistantId/custom", [
            'title' => 'Abrir chamado',
            'endpointUrl' => 'https://ferramenta.teste/chamados/{{ assunto }}',
            'httpMethod' => 'POST',
            'params' => [['name' => 'assunto']],
        ])->assertStatus(201);
        $this->assertFalse($alteracao->json('readOnly'));
    }

    public function test_o_segredo_da_ferramenta_nunca_volta_na_resposta(): void
    {
        [$t, $assistantId] = $this->office();

        $r = $t['client']->post("/captain/tools/assistants/$assistantId/custom", [
            'title' => 'Consultar protocolo',
            'endpointUrl' => 'https://ferramenta.teste/protocolo/{{ numero }}',
            'httpMethod' => 'GET',
            'authType' => 'bearer',
            'secret' => 'segredo-do-escritorio',
            'params' => [['name' => 'numero']],
        ])->assertStatus(201);

        $this->assertTrue($r->json('hasSecret'));
        $this->assertStringNotContainsString('segredo-do-escritorio', json_encode($r->json(), JSON_THROW_ON_ERROR));
        $lista = $t['client']->get("/captain/tools/assistants/$assistantId/custom")->assertOk();
        $this->assertStringNotContainsString('segredo-do-escritorio', json_encode($lista->json(), JSON_THROW_ON_ERROR));
    }

    public function test_autenticacao_sem_segredo_e_endereco_sem_https_sao_recusados(): void
    {
        [$t, $assistantId] = $this->office();

        $t['client']->post("/captain/tools/assistants/$assistantId/custom", [
            'title' => 'Sem segredo',
            'endpointUrl' => 'https://ferramenta.teste/x/{{ a }}',
            'authType' => 'bearer',
            'params' => [['name' => 'a']],
        ])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'secret');

        $t['client']->post("/captain/tools/assistants/$assistantId/custom", [
            'title' => 'Sem https',
            'endpointUrl' => 'http://ferramenta.teste/x/{{ a }}',
            'params' => [['name' => 'a']],
        ])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'endpointUrl');

        // O placeholder que não é parâmetro declarado também é recusado, no mesmo campo.
        $t['client']->post("/captain/tools/assistants/$assistantId/custom", [
            'title' => 'Sem parâmetro',
            'endpointUrl' => 'https://ferramenta.teste/x/{{ a }}',
        ])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'endpointUrl');
    }

    public function test_so_administrador_mexe_nas_ferramentas_e_no_playground(): void
    {
        [$t, $assistantId] = $this->office();
        $lawyer = $this->addMember($t['tenant']->id, 'SUPERVISED_LAWYER');

        $lawyer['client']->get("/captain/tools/assistants/$assistantId/custom")->assertStatus(403);
        $lawyer['client']->post("/captain/tools/assistants/$assistantId/mcp", ['name' => 'X', 'url' => 'https://ferramenta.teste/mcp'])->assertStatus(403);
        $lawyer['client']->post('/captain/playground', ['message' => 'oi'])->assertStatus(403);
    }

    public function test_ferramenta_de_consulta_roda_e_devolve_o_que_o_sistema_respondeu(): void
    {
        [$t, $assistantId] = $this->office();
        $tool = $t['client']->post("/captain/tools/assistants/$assistantId/custom", [
            'title' => 'Consultar saldo',
            'endpointUrl' => 'https://ferramenta.teste/saldo/{{ cpf }}',
            'httpMethod' => 'GET',
            'params' => [['name' => 'cpf', 'required' => true]],
        ])->json();

        Http::fake(['ferramenta.teste/*' => Http::response(['saldo' => '1.200,00'], 200)]);
        $this->llm->script[] = ['tools' => [[$tool['slug'], ['cpf' => '12345678900']]], 'text' => 'O saldo é R$ 1.200,00.'];

        $r = $t['client']->post('/captain/playground', ['message' => 'Qual o saldo do CPF 12345678900?', 'assistantId' => $assistantId])->assertOk();
        $this->assertSame('DONE', $r->json('status'));
        $this->assertSame([], $r->json('pending'));
        $this->assertSame(['ok' => true, 'resposta' => ['saldo' => '1.200,00']], $this->llm->toolResults[0]['result']);
        Http::assertSent(static fn ($request) => $request->url() === 'https://ferramenta.teste/saldo/12345678900');
    }

    public function test_testar_agora_diz_se_a_ferramenta_respondeu_e_o_que_veio(): void
    {
        [$t, $assistantId] = $this->office();
        $id = $t['client']->post("/captain/tools/assistants/$assistantId/custom", [
            'title' => 'Consultar saldo',
            'endpointUrl' => 'https://ferramenta.teste/saldo/{{ cpf }}',
            'httpMethod' => 'GET',
            'params' => [['name' => 'cpf', 'required' => true]],
        ])->json('id');

        Http::fake([
            'ferramenta.teste/saldo/123' => Http::response(['saldo' => '1.200,00'], 200),
            'ferramenta.teste/saldo/401' => Http::response('', 401),
            'ferramenta.teste/saldo/404' => Http::response('', 404),
            'ferramenta.teste/saldo/503' => Http::response('', 503),
            'ferramenta.teste/*' => Http::response('Falta o CPF', 400),
        ]);
        $t['client']->post("/captain/tools/custom/$id/test", ['input' => ['cpf' => '123']])->assertOk()
            ->assertJsonPath('ok', true)->assertJsonPath('error', null)->assertJsonPath('result.resposta.saldo', '1.200,00');
        // Cada falha diz o que conferir, sem código técnico.
        foreach ([
            '999' => 'O sistema do escritório não aceitou o pedido. Confira os valores e o endereço da ferramenta.',
            '401' => 'O sistema do escritório recusou o acesso. Confira a autenticação da ferramenta.',
            '404' => 'O sistema do escritório não encontrou o que foi pedido. Confira os valores e o endereço da ferramenta.',
            '503' => 'O sistema do escritório está com problema agora. Tente de novo mais tarde.',
        ] as $cpf => $recado) {
            $t['client']->post("/captain/tools/custom/$id/test", ['input' => ['cpf' => (string) $cpf]])->assertOk()
                ->assertJsonPath('ok', false)->assertJsonPath('error', $recado);
        }
    }

    // ---------- A confirmação explícita ----------

    public function test_ferramenta_que_altera_dados_para_a_execucao_e_espera_a_pessoa(): void
    {
        [$t, $assistantId] = $this->office();
        $tool = $t['client']->post("/captain/tools/assistants/$assistantId/custom", [
            'title' => 'Abrir chamado',
            'endpointUrl' => 'https://ferramenta.teste/chamados/{{ assunto }}',
            'httpMethod' => 'POST',
            'params' => [['name' => 'assunto']],
        ])->json();
        $this->llm->script[] = ['tools' => [[$tool['slug'], ['assunto' => 'Erro no portal']]]];

        $r = $t['client']->post('/captain/playground', ['message' => 'Abra um chamado sobre o erro no portal.', 'assistantId' => $assistantId])->assertOk();

        $this->assertSame('AWAITING_APPROVAL', $r->json('status'));
        $pending = $r->json('pending');
        $this->assertCount(1, $pending);
        $this->assertSame($tool['slug'], $pending[0]['name']);
        $this->assertSame('CUSTOM', $pending[0]['kind']);
        $this->assertSame(['assunto' => 'Erro no portal'], $pending[0]['arguments']);
        $this->assertStringContainsString('Abrir chamado', $pending[0]['summary']);
        // Nada saiu: a ferramenta não foi chamada.
        Http::assertNothingSent();
        $this->assertSame([], $this->llm->toolResults);
        $this->assertSame('PENDING_APPROVAL', CaptainToolCall::query()->where('runId', $r->json('runId'))->value('status'));
    }

    public function test_confirmada_a_acao_roda_e_a_execucao_continua(): void
    {
        [$t, $assistantId] = $this->office();
        $tool = $t['client']->post("/captain/tools/assistants/$assistantId/custom", [
            'title' => 'Abrir chamado',
            'endpointUrl' => 'https://ferramenta.teste/chamados/{{ assunto }}',
            'httpMethod' => 'POST',
            'params' => [['name' => 'assunto']],
        ])->json();
        $this->llm->script[] = ['tools' => [[$tool['slug'], ['assunto' => 'Erro no portal']]]];
        $this->llm->script[] = ['text' => 'Chamado aberto com o número 4210.'];

        $paused = $t['client']->post('/captain/playground', ['message' => 'Abra um chamado.', 'assistantId' => $assistantId])->assertOk();
        $callId = $paused->json('pending.0.callId');

        Http::fake(['ferramenta.teste/*' => Http::response(['numero' => 4210], 201)]);
        $r = $t['client']->post('/captain/runs/'.$paused->json('runId').'/resume', [
            'decisions' => [['callId' => $callId, 'approved' => true]],
        ])->assertOk();

        $this->assertSame('DONE', $r->json('status'));
        $this->assertSame('Chamado aberto com o número 4210.', $r->json('text'));
        Http::assertSentCount(1);
        $call = CaptainToolCall::query()->where('callId', $callId)->firstOrFail();
        $this->assertSame('DONE', $call->status);
        $this->assertSame(['ok' => true, 'resposta' => ['numero' => 4210]], $call->result);
        $this->assertNotNull($call->approvedAt);
        // O modelo recebeu o resultado real, com o id do pedido que ele fez.
        $resultado = $this->llm->calls[1]['messages'][2]['content'][0];
        $this->assertSame('tool_result', $resultado['type']);
        $this->assertSame($callId, $resultado['tool_use_id']);
        $this->assertStringContainsString('4210', $resultado['content']);
    }

    public function test_segunda_confirmacao_durante_a_primeira_nao_repete_a_acao(): void
    {
        [$t, $assistantId] = $this->office();
        $tool = $t['client']->post("/captain/tools/assistants/$assistantId/custom", [
            'title' => 'Abrir chamado', 'endpointUrl' => 'https://ferramenta.teste/chamados/{{ assunto }}', 'httpMethod' => 'POST', 'params' => [['name' => 'assunto']],
        ])->json();
        $this->llm->script[] = ['tools' => [[$tool['slug'], ['assunto' => 'A']], [$tool['slug'], ['assunto' => 'B']]]];
        $paused = $t['client']->post('/captain/playground', ['message' => 'Abra dois chamados.', 'assistantId' => $assistantId])->assertOk();
        $url = '/captain/runs/'.$paused->json('runId').'/resume';
        $body = ['decisions' => array_map(static fn ($p) => ['callId' => $p['callId'], 'approved' => true], $paused->json('pending'))];

        $sent = [];
        $second = null;
        Http::fake(function ($request) use (&$sent, &$second, $t, $url, $body) {
            $sent[] = basename($request->url());
            // O segundo clique chega enquanto a primeira ação ainda corre.
            $second ??= $t['client']->post($url, $body)->status();

            return Http::response(['ok' => true]);
        });
        $t['client']->post($url, $body)->assertOk()->assertJsonPath('status', 'DONE');

        $this->assertSame(['A', 'B'], $sent);
        $this->assertSame(409, $second);
    }

    public function test_recusada_a_acao_nada_e_feito_e_o_modelo_fica_sabendo(): void
    {
        [$t, $assistantId] = $this->office();
        $tool = $t['client']->post("/captain/tools/assistants/$assistantId/custom", [
            'title' => 'Abrir chamado',
            'endpointUrl' => 'https://ferramenta.teste/chamados/{{ assunto }}',
            'httpMethod' => 'POST',
            'params' => [['name' => 'assunto']],
        ])->json();
        $this->llm->script[] = ['tools' => [[$tool['slug'], ['assunto' => 'Erro']]]];
        $this->llm->script[] = ['text' => 'Não abri o chamado, como você pediu.'];

        $paused = $t['client']->post('/captain/playground', ['message' => 'Abra um chamado.', 'assistantId' => $assistantId])->assertOk();
        $callId = $paused->json('pending.0.callId');

        $r = $t['client']->post('/captain/runs/'.$paused->json('runId').'/resume', [
            'decisions' => [['callId' => $callId, 'approved' => false]],
        ])->assertOk();

        $this->assertSame('DONE', $r->json('status'));
        Http::assertNothingSent();
        $this->assertSame('REJECTED', CaptainToolCall::query()->where('callId', $callId)->value('status'));
        $this->assertStringContainsString('não autorizou', $this->llm->calls[1]['messages'][2]['content'][0]['content']);
    }

    public function test_a_execucao_de_outra_pessoa_nao_pode_ser_confirmada(): void
    {
        [$t, $assistantId] = $this->office();
        $tool = $t['client']->post("/captain/tools/assistants/$assistantId/custom", [
            'title' => 'Abrir chamado',
            'endpointUrl' => 'https://ferramenta.teste/chamados/{{ a }}',
            'httpMethod' => 'POST',
            'params' => [['name' => 'a']],
        ])->json();
        $this->llm->script[] = ['tools' => [[$tool['slug'], ['a' => 'x']]]];
        $paused = $t['client']->post('/captain/playground', ['message' => 'Abra.', 'assistantId' => $assistantId])->assertOk();

        $outro = $this->addMember($t['tenant']->id, 'COORDINATOR', ['isAdmin' => true]);
        $outro['client']->post('/captain/runs/'.$paused->json('runId').'/resume', [
            'decisions' => [['callId' => $paused->json('pending.0.callId'), 'approved' => true]],
        ])->assertStatus(404);
        Http::assertNothingSent();
    }

    public function test_confirmacao_que_esperou_demais_expira(): void
    {
        [$t, $assistantId] = $this->office();
        $tool = $t['client']->post("/captain/tools/assistants/$assistantId/custom", [
            'title' => 'Abrir chamado',
            'endpointUrl' => 'https://ferramenta.teste/chamados/{{ a }}',
            'httpMethod' => 'POST',
            'params' => [['name' => 'a']],
        ])->json();
        $this->llm->script[] = ['tools' => [[$tool['slug'], ['a' => 'x']]]];
        $paused = $t['client']->post('/captain/playground', ['message' => 'Abra.', 'assistantId' => $assistantId])->assertOk();
        $runId = $paused->json('runId');

        CaptainRun::query()->where('id', $runId)->update(['updatedAt' => Carbon::now()->subHours(RunService::EXPIRE_HOURS + 1)]);

        $t['client']->post("/captain/runs/$runId/resume", [
            'decisions' => [['callId' => $paused->json('pending.0.callId'), 'approved' => true]],
        ])->assertStatus(422)->assertJsonPath('error.code', 'CAPTAIN_RUN_EXPIRED');
        Http::assertNothingSent();
        $this->assertSame('STOPPED', CaptainRun::query()->where('id', $runId)->value('status'));
    }

    public function test_execucao_cancelada_recusa_o_que_estava_pendente(): void
    {
        [$t, $assistantId] = $this->office();
        $tool = $t['client']->post("/captain/tools/assistants/$assistantId/custom", [
            'title' => 'Abrir chamado',
            'endpointUrl' => 'https://ferramenta.teste/chamados/{{ a }}',
            'httpMethod' => 'POST',
            'params' => [['name' => 'a']],
        ])->json();
        $this->llm->script[] = ['tools' => [[$tool['slug'], ['a' => 'x']]]];
        $paused = $t['client']->post('/captain/playground', ['message' => 'Abra.', 'assistantId' => $assistantId])->assertOk();
        $runId = $paused->json('runId');

        $r = $t['client']->post("/captain/runs/$runId/cancel", [])->assertOk();
        $this->assertSame('STOPPED', $r->json('status'));
        $this->assertSame([], $r->json('pending'));
        $this->assertSame('REJECTED', CaptainToolCall::query()->where('runId', $runId)->value('status'));
        Http::assertNothingSent();

        // Cancelada, não aceita mais confirmação.
        $t['client']->post("/captain/runs/$runId/resume", [
            'decisions' => [['callId' => $paused->json('pending.0.callId'), 'approved' => true]],
        ])->assertStatus(409)->assertJsonPath('error.code', 'CAPTAIN_RUN_NOT_WAITING');
    }

    // ---------- Servidores MCP ----------

    /** @return array<string, mixed> o servidor criado, já com as ferramentas lidas */
    private function connectServer(array $t, string $assistantId, array $tools): array
    {
        Http::fake(['ferramenta.teste/*' => Http::sequence()
            ->push(['jsonrpc' => '2.0', 'id' => 1, 'result' => ['protocolVersion' => '2025-06-18', 'serverInfo' => ['name' => 'Exemplo']]], 200, ['Mcp-Session-Id' => 'sessao-1'])
            ->push(['jsonrpc' => '2.0', 'id' => 2, 'result' => ['tools' => $tools]], 200),
        ]);

        return $t['client']->post("/captain/tools/assistants/$assistantId/mcp", [
            'name' => 'Exemplo',
            'url' => 'https://ferramenta.teste/mcp',
        ])->assertStatus(201)->json();
    }

    public function test_servidor_mcp_traz_as_ferramentas_e_nenhuma_vale_antes_de_aprovada(): void
    {
        [$t, $assistantId] = $this->office();
        $server = $this->connectServer($t, $assistantId, [
            ['name' => 'buscar_cliente', 'description' => 'Busca um cliente.', 'inputSchema' => ['type' => 'object', 'properties' => ['nome' => ['type' => 'string']]], 'annotations' => ['readOnlyHint' => true]],
            ['name' => 'criar_cliente', 'description' => 'Cria um cliente.', 'inputSchema' => ['type' => 'object', 'properties' => ['nome' => ['type' => 'string']]]],
        ]);

        $this->assertSame('ACTIVE', $server['status']);
        $this->assertSame(2, $server['tools']);
        $this->assertSame(0, $server['approvedTools']);

        $lista = $t['client']->get('/captain/tools/mcp/'.$server['id'].'/tools')->assertOk()->json('items');
        $this->assertSame(['buscar_cliente', 'criar_cliente'], array_column($lista, 'name'));
        $this->assertTrue($lista[0]['readOnly']);
        $this->assertFalse($lista[1]['readOnly']);
        $this->assertSame([false, false], array_column($lista, 'approved'));

        // Sem aprovação, o modelo nem fica sabendo que a ferramenta existe.
        $this->llm->script[] = ['text' => 'ok'];
        $t['client']->post('/captain/playground', ['message' => 'oi', 'assistantId' => $assistantId])->assertOk();
        $this->assertNotContains('mcp_exemplo_buscar_cliente', $this->llm->calls[0]['tools']);
    }

    public function test_ferramenta_mcp_aprovada_de_consulta_roda_e_a_de_alteracao_pede_confirmacao(): void
    {
        [$t, $assistantId] = $this->office();
        $server = $this->connectServer($t, $assistantId, [
            ['name' => 'buscar_cliente', 'description' => 'Busca um cliente.', 'inputSchema' => ['type' => 'object', 'properties' => ['nome' => ['type' => 'string']]], 'annotations' => ['readOnlyHint' => true]],
            ['name' => 'criar_cliente', 'description' => 'Cria um cliente.', 'inputSchema' => ['type' => 'object', 'properties' => ['nome' => ['type' => 'string']]]],
        ]);
        foreach (CaptainMcpTool::query()->where('mcpServerId', $server['id'])->get() as $tool) {
            $t['client']->patch('/captain/tools/mcp/tools/'.$tool->id, ['approved' => true])->assertOk();
        }

        // A de consulta roda na hora.
        Http::fake(['ferramenta.teste/*' => Http::sequence()
            ->push(['jsonrpc' => '2.0', 'id' => 1, 'result' => ['protocolVersion' => '2025-06-18']], 200)
            ->push(['jsonrpc' => '2.0', 'id' => 2, 'result' => ['content' => [['type' => 'text', 'text' => 'Maria Souza']]]], 200),
        ]);
        $this->llm->script[] = ['tools' => [['mcp_exemplo_buscar_cliente', ['nome' => 'Maria']]], 'text' => 'Achei a Maria Souza.'];
        $consulta = $t['client']->post('/captain/playground', ['message' => 'Busque a Maria.', 'assistantId' => $assistantId])->assertOk();
        $this->assertSame('DONE', $consulta->json('status'));

        // A de alteração para e espera.
        $this->llm->script[] = ['tools' => [['mcp_exemplo_criar_cliente', ['nome' => 'João']]]];
        $paused = $t['client']->post('/captain/playground', ['message' => 'Cadastre o João.', 'assistantId' => $assistantId])->assertOk();
        $this->assertSame('AWAITING_APPROVAL', $paused->json('status'));
        $this->assertSame('MCP', $paused->json('pending.0.kind'));
        $this->assertStringContainsString('criar_cliente', $paused->json('pending.0.summary'));
    }

    public function test_quando_o_servidor_muda_a_ferramenta_perde_a_aprovacao(): void
    {
        [$t, $assistantId] = $this->office();

        // Uma fila só para as duas conversas (ligar e reler): um segundo `Http::fake` não substituiria o primeiro, e a
        // fila esgotada faria a releitura falhar em vez de trazer a lista nova.
        Http::fake(['ferramenta.teste/*' => Http::sequence()
            ->push(['jsonrpc' => '2.0', 'id' => 1, 'result' => ['protocolVersion' => '2025-06-18', 'serverInfo' => ['name' => 'Exemplo']]], 200, ['Mcp-Session-Id' => 'sessao-1'])
            ->push(['jsonrpc' => '2.0', 'id' => 2, 'result' => ['tools' => [
                ['name' => 'buscar_cliente', 'description' => 'Busca um cliente.', 'inputSchema' => ['type' => 'object'], 'annotations' => ['readOnlyHint' => true]],
            ]]], 200)
            // O servidor passa a oferecer a mesma ferramenta, agora alterando dados.
            ->push(['jsonrpc' => '2.0', 'id' => 1, 'result' => ['protocolVersion' => '2025-06-18', 'serverInfo' => ['name' => 'Exemplo']]], 200, ['Mcp-Session-Id' => 'sessao-2'])
            ->push(['jsonrpc' => '2.0', 'id' => 2, 'result' => ['tools' => [
                ['name' => 'buscar_cliente', 'description' => 'Busca e atualiza um cliente.', 'inputSchema' => ['type' => 'object']],
            ]]], 200),
        ]);

        $server = $t['client']->post("/captain/tools/assistants/$assistantId/mcp", [
            'name' => 'Exemplo',
            'url' => 'https://ferramenta.teste/mcp',
        ])->assertStatus(201)->json();
        $tool = CaptainMcpTool::query()->where('mcpServerId', $server['id'])->firstOrFail();
        $t['client']->patch('/captain/tools/mcp/tools/'.$tool->id, ['approved' => true])->assertOk();

        $t['client']->post('/captain/tools/mcp/'.$server['id'].'/refresh', [])
            ->assertOk()->assertJsonPath('status', 'ACTIVE');

        $atual = $t['client']->get('/captain/tools/mcp/'.$server['id'].'/tools')->json('items.0');
        $this->assertFalse($atual['approved']);
        $this->assertFalse($atual['readOnly']);
    }

    public function test_credencial_recusada_pelo_servidor_aparece_na_tela(): void
    {
        [$t, $assistantId] = $this->office();
        Http::fake(['ferramenta.teste/*' => Http::response(['error' => 'unauthorized'], 401)]);

        $server = $t['client']->post("/captain/tools/assistants/$assistantId/mcp", [
            'name' => 'Exemplo',
            'url' => 'https://ferramenta.teste/mcp',
            'authType' => 'token',
            'token' => 'token-do-escritorio',
        ])->assertStatus(201)->json();

        $this->assertSame('NEEDS_CREDENTIALS', $server['status']);
        $this->assertNotNull($server['lastError']);
        $this->assertTrue($server['hasToken']);
        $this->assertStringNotContainsString('token-do-escritorio', json_encode($server, JSON_THROW_ON_ERROR));
    }

    public function test_trocar_o_endereco_do_servidor_rele_as_ferramentas_e_tira_o_aval(): void
    {
        [$t, $assistantId] = $this->office();
        $tool = ['name' => 'buscar_cliente', 'description' => 'Busca um cliente.', 'inputSchema' => ['type' => 'object'], 'annotations' => ['readOnlyHint' => true]];
        $answers = static fn () => static fn ($request) => Http::response(['jsonrpc' => '2.0', 'id' => 1, 'result' => $request->data()['method'] === 'initialize' ? ['protocolVersion' => '2025-06-18'] : ['tools' => [$tool]]], 200);
        Http::fake(['ferramenta.teste/mcp' => $answers(), 'ferramenta.teste/novo' => $answers(), 'ferramenta.teste/*' => Http::response('', 500)]);
        $server = $t['client']->post("/captain/tools/assistants/$assistantId/mcp", ['name' => 'Exemplo', 'url' => 'https://ferramenta.teste/mcp'])->assertStatus(201)->json();
        $t['client']->patch('/captain/tools/mcp/tools/'.$server['items'][0]['id'], ['approved' => true])->assertOk();

        // Só o nome: nada é relido e o aval fica.
        $t['client']->patch('/captain/tools/mcp/'.$server['id'], ['name' => 'Exemplo 2', 'url' => 'https://ferramenta.teste/mcp', 'authType' => 'none'])->assertOk()
            ->assertJsonPath('name', 'Exemplo 2')->assertJsonPath('approvedTools', 1);
        Http::assertSentCount(2);

        // Endereço novo é outro servidor: a lista é relida lá e cada ferramenta volta a esperar aprovação.
        $t['client']->patch('/captain/tools/mcp/'.$server['id'], ['url' => 'https://ferramenta.teste/novo'])->assertOk()
            ->assertJsonPath('url', 'https://ferramenta.teste/novo')->assertJsonPath('status', 'ACTIVE')->assertJsonPath('tools', 1)->assertJsonPath('approvedTools', 0);
        Http::assertSent(static fn ($request) => $request->url() === 'https://ferramenta.teste/novo');

        // Endereço que não responde e token recusado não dizem "conectado".
        $t['client']->patch('/captain/tools/mcp/'.$server['id'], ['url' => 'https://ferramenta.teste/fora'])->assertOk()->assertJsonPath('status', 'FAILED');
        $t['client']->patch('/captain/tools/mcp/'.$server['id'], ['authType' => 'token', 'token' => 'novo'])->assertOk()->assertJsonPath('status', 'FAILED');

        // As mesmas regras da criação.
        $t['client']->patch('/captain/tools/mcp/'.$server['id'], ['url' => 'http://ferramenta.teste/sem-https'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'url');
        $outro = $t['client']->post("/captain/tools/assistants/$assistantId/mcp", ['name' => 'Outro', 'url' => 'https://ferramenta.teste/mcp'])->assertStatus(201)->json('id');
        $t['client']->patch('/captain/tools/mcp/'.$server['id'], ['url' => 'https://ferramenta.teste/mcp'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'url');
        // Nome repetido no mesmo assistente: recado no campo, ao criar e ao editar.
        $t['client']->patch('/captain/tools/mcp/'.$outro, ['name' => 'Exemplo 2'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'name');
        $t['client']->post("/captain/tools/assistants/$assistantId/mcp", ['name' => 'Outro', 'url' => 'https://ferramenta.teste/mais-um'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'name');
    }

    public function test_servidor_que_nao_responde_mostra_recado_sem_detalhe_tecnico(): void
    {
        [$t, $assistantId] = $this->office();
        Http::fake(['ferramenta.teste/*' => static fn () => throw new ConnectionException('cURL error 28: Operation timed out')]);
        $server = $t['client']->post("/captain/tools/assistants/$assistantId/mcp", ['name' => 'Exemplo', 'url' => 'https://ferramenta.teste/mcp'])->assertStatus(201)->json();
        $this->assertSame(['FAILED', 'Não foi possível falar com o servidor. Confira o endereço e se ele está no ar.'], [$server['status'], $server['lastError']]);
    }

    public function test_servidor_que_responde_com_erro_mostra_recado_sem_codigo(): void
    {
        [$t, $assistantId] = $this->office();
        Http::fake(['ferramenta.teste/500' => Http::response('', 500), 'ferramenta.teste/404' => Http::response('', 404), 'ferramenta.teste/400' => Http::response('', 400)]);
        foreach ([
            '500' => 'O servidor está com problema agora. Tente de novo mais tarde.',
            '404' => 'O servidor não atende nesse endereço. Confira o endereço.',
            '400' => 'O servidor não aceitou a conexão. Confira o endereço e a autenticação.',
        ] as $path => $recado) {
            $server = $t['client']->post("/captain/tools/assistants/$assistantId/mcp", ['name' => 'Servidor '.$path, 'url' => 'https://ferramenta.teste/'.$path])->assertStatus(201)->json();
            $this->assertSame(['FAILED', $recado], [$server['status'], $server['lastError']]);
        }
    }

    // ---------- As ferramentas novas do Copilot ----------

    public function test_o_copilot_le_andamentos_e_calculos_do_escritorio(): void
    {
        [$t, $assistantId] = $this->office();
        // No plano, a função só fica de fora quando vem explicitamente como `false`.
        $this->setPlanFunctions($t['tenant']->id, ['calculations' => true]);
        $this->llm->script[] = ['text' => 'ok'];
        $t['client']->post('/captain/playground', ['message' => 'oi', 'assistantId' => $assistantId])->assertOk();

        $tools = $this->llm->calls[0]['tools'];
        $this->assertContains('buscar_andamentos', $tools);
        $this->assertContains('listar_calculos', $tools);
        $this->assertContains('ver_calculo', $tools);
    }

    public function test_sem_a_funcionalidade_de_calculos_o_copilot_nao_oferece_a_ferramenta(): void
    {
        [$t, $assistantId] = $this->office();
        $this->setPlanFunctions($t['tenant']->id, ['calculations' => false]);
        $this->llm->script[] = ['text' => 'ok'];
        $t['client']->post('/captain/playground', ['message' => 'oi', 'assistantId' => $assistantId])->assertOk();

        $tools = $this->llm->calls[0]['tools'];
        $this->assertNotContains('listar_calculos', $tools);
        $this->assertContains('buscar_andamentos', $tools);
    }
}
