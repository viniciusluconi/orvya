<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Core\Context\RequestCtx;
use App\Core\Jobs\JobsService;
use App\Models\CaptainAssistant;
use App\Models\CaptainMcpServer;
use App\Models\CaptainResponse;
use App\Models\CaptainSession;
use App\Models\SupportConversation;
use App\Models\SupportMessage;
use App\Models\SupportNote;
use App\Models\User;
use App\Modules\Captain\CaptainKnowledge;
use App\Modules\Captain\CaptainPrompt;
use App\Modules\Captain\CaptainReplyService;
use App\Modules\Captain\Engine\CaptainEngine;
use App\Modules\Captain\Engine\FakeEngine;
use App\Modules\Support\Inbox\WidgetToken;
use Illuminate\Support\Facades\DB as Database;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

/**
 * Captain (Super Admin › Captain e a resposta no Atendimento) com o motor falso no lugar dos Managed Agents:
 * configurações, assistentes e a sincronização do agente, base de conhecimento, a resposta no widget (sessão por
 * conversa, FAQ, nota, passar para a equipe, encerrar), a volta para a equipe quando o Captain falha, o playground,
 * o uso e o Copilot. Tudo numa transação desfeita.
 */
class CaptainTest extends TestCase
{
    private FakeEngine $engine;

    protected function setUp(): void
    {
        parent::setUp();
        Database::connection('admin')->beginTransaction();
        User::admin()->where('platformRole', '!=', 'NONE')->update(['isActive' => false]);
        $this->engine = new FakeEngine;
        $this->app->instance(CaptainEngine::class, $this->engine);
    }

    protected function tearDown(): void
    {
        Database::connection('admin')->rollBack();
        parent::tearDown();
    }

    /** @return array{0: array<string, mixed>, 1: array<string, mixed>} o Super Admin e o assistente */
    private function assistant(array $body = []): array
    {
        $sa = $this->createSuperAdmin();
        $sa['client']->put('/superadmin/captain/settings', ['apiKey' => 'sk-ant-test-'.str_repeat('a', 20), 'sessionBudgetCents' => 50])->assertOk();
        $a = $sa['client']->post('/superadmin/captain/assistants', $body + ['name' => 'Suporte Orvya', 'description' => 'Atende dúvidas do Orvya.'])->assertStatus(201)->json('assistant');

        return [$sa, $a];
    }

    private function widget(string $method, string $path, array $inbox, ?string $token = null, mixed $body = null): TestResponse
    {
        $server = ['HTTP_ACCEPT' => 'application/json', 'HTTP_X_WEBSITE_TOKEN' => $inbox['websiteToken'], 'REMOTE_ADDR' => '203.0.113.9', 'CONTENT_TYPE' => 'application/json'];
        if ($token) {
            $server['HTTP_X_WIDGET_TOKEN'] = $token;
        }

        return $this->call($method, '/api/v1/widget'.$path, [], [], [], $server, $body === null ? null : json_encode($body));
    }

    private function job(string $name, array $data): mixed
    {
        return Ctx::run(new RequestCtx('job'), static fn () => app(JobsService::class)->runNow($name, $data));
    }

    /** Caixa de website com o assistente e uma mensagem do visitante já respondida pelo Atendimento. */
    private function conversation(array $sa, array $a, string $text = 'Como emito uma fatura?'): array
    {
        $inbox = $sa['client']->post('/superadmin/support/inboxes', ['name' => 'Site '.self::uid(), 'allowedDomains' => ['orvya.net']])->assertStatus(201)->json('inbox');
        $sa['client']->put("/superadmin/support/inboxes/{$inbox['id']}", ['captainAssistantId' => $a['id']])->assertOk()->assertJsonPath('inbox.captainAssistantId', $a['id']);
        $token = $this->widget('POST', '/messages', $inbox, null, ['text' => $text, 'contact' => ['name' => 'Ana Lima']])->assertOk()->json('visitor.token');
        $c = SupportConversation::admin()->where('channelKey', 'web:'.WidgetToken::parse($token))->firstOrFail();
        $m = SupportMessage::admin()->where('conversationId', $c->id)->where('direction', 'IN')->orderByDesc('seq')->firstOrFail();

        return [$inbox, $token, $c, $m];
    }

    public function test_configuracoes_assistente_e_sincronizacao_do_agente(): void
    {
        $sa = $this->createSuperAdmin();
        $this->assertFalse($sa['client']->get('/superadmin/captain/settings')->assertOk()->json('settings.configured'));
        $sa['client']->put('/superadmin/captain/settings', ['apiKey' => 'chave-errada'])->assertStatus(422);
        $view = $sa['client']->put('/superadmin/captain/settings', ['apiKey' => 'sk-ant-api03-'.str_repeat('x', 20).'WXYZ', 'monthlyLimitCents' => 5000])->assertOk()->json('settings');
        $this->assertSame([true, 'settings', 'WXYZ', 5000], [$view['configured'], $view['keySource'], $view['keyLast4'], $view['monthlyLimitCents']]);
        $this->assertStringNotContainsString('sk-ant', json_encode($view));

        $a = $sa['client']->post('/superadmin/captain/assistants', [
            'name' => 'Suporte', 'description' => 'Responde sobre o Orvya.', 'model' => 'claude-opus-5-5',
            'config' => ['productName' => 'Orvya', 'featureNotes' => false], 'responseGuidelines' => ['Seja breve'], 'guardrails' => ['Não fale de preços de concorrentes'],
        ])->assertStatus(201)->json('assistant');
        $this->assertSame(['pending', 'Orvya', false], [$a['sync']['status'], $a['config']['productName'], $a['config']['featureNotes']]);
        $tools = array_column($a['tools'], 'name');
        $this->assertContains(CaptainPrompt::TOOL_FAQ, $tools);
        $this->assertNotContains(CaptainPrompt::TOOL_NOTE, $tools, 'notas desligadas no assistente');

        $sa['client']->put("/superadmin/captain/assistants/{$a['id']}/scenarios", ['title' => 'Cobrança', 'description' => 'Dúvidas sobre boletos', 'instruction' => 'Explique a segunda via.'])->assertOk();
        $synced = $sa['client']->post("/superadmin/captain/assistants/{$a['id']}/sync")->assertOk()->json('assistant');
        $this->assertSame(['synced', 1], [$synced['sync']['status'], $synced['sync']['version']]);
        $spec = end($this->engine->agents);
        $this->assertSame(['Captain · Suporte', 'claude-opus-5-5'], [$spec['name'], $spec['model']]);
        $this->assertStringContainsString('You are Suporte', $spec['system']);
        $this->assertStringContainsString('- Seja breve', $spec['system']);
        $this->assertStringContainsString('## Cobrança', $spec['system']);
        $this->assertStringContainsString('Core Rules', $spec['system']);

        $sa['client']->put("/superadmin/captain/assistants/{$a['id']}", ['name' => 'Suporte 2'])->assertOk()->assertJsonPath('assistant.sync.status', 'pending');
        $this->assertSame('SYNCED', $this->job('captain.sync', ['assistantId' => $a['id']]));
        $agent = CaptainAssistant::admin()->findOrFail($a['id']);
        $this->assertSame([$synced['sync']['agentId'], 2], [$agent->anthropicAgentId, $agent->anthropicAgentVersion], 'nova versão do mesmo agente');

        $list = $sa['client']->get('/superadmin/captain/assistants')->assertOk()->json();
        $this->assertSame(['Suporte 2'], array_column($list['assistants'], 'name'));
        $sa['client']->del("/superadmin/captain/assistants/{$a['id']}")->assertOk();
        $this->assertContains($synced['sync']['agentId'], $this->engine->archived);
    }

    public function test_base_de_conhecimento_busca_em_portugues(): void
    {
        [$sa, $a] = $this->assistant();
        $sa['client']->post("/superadmin/captain/assistants/{$a['id']}/responses", ['question' => 'Como emitir a segunda via do boleto?', 'answer' => 'Em Financeiro › Faturas, clique em Segunda via.'])->assertStatus(201);
        $sa['client']->post("/superadmin/captain/assistants/{$a['id']}/responses", ['question' => 'Posso cancelar?', 'answer' => 'Sim.', 'status' => 'pending'])->assertStatus(201);
        $sa['client']->post("/superadmin/captain/assistants/{$a['id']}/documents", ['title' => 'Prazos', 'content' => 'Os prazos processuais são contados em dias úteis no Orvya.'])->assertStatus(201);
        $sa['client']->post("/superadmin/captain/assistants/{$a['id']}/documents", ['url' => 'https://127.0.0.1/interno'])->assertStatus(422);
        $sa['client']->post("/superadmin/captain/assistants/{$a['id']}/documents", ['url' => 'http://orvya.net'])->assertStatus(422);

        $k = app(CaptainKnowledge::class);
        $hits = $k->search($a['id'], 'boletos segunda via');
        $this->assertSame(['faq', 'Como emitir a segunda via do boleto?'], [$hits[0]['type'], $hits[0]['title']]);
        $this->assertSame([], array_filter($k->search($a['id'], 'cancelar'), static fn ($h) => $h['type'] === 'faq'), 'FAQ pendente não entra na busca');
        $this->assertSame('document', $k->search($a['id'], 'prazo processual')[0]['type']);
        $this->assertStringStartsWith('No relevant', $k->lookupText($a['id'], 'xyzw'));

        $pending = $sa['client']->get("/superadmin/captain/assistants/{$a['id']}/responses?status=pending")->assertOk()->json('responses');
        $sa['client']->put("/superadmin/captain/assistants/{$a['id']}/responses/{$pending[0]['id']}", ['status' => 'approved'])->assertOk();
        $this->assertSame('faq', $k->search($a['id'], 'cancelar')[0]['type']);
    }

    public function test_captain_responde_no_widget_com_sessao_por_conversa_e_passa_para_a_equipe(): void
    {
        [$sa, $a] = $this->assistant();
        $sa['client']->post("/superadmin/captain/assistants/{$a['id']}/responses", ['question' => 'Como emitir fatura?', 'answer' => 'Em Financeiro › Faturas.'])->assertStatus(201);
        [$inbox, $token, $c, $m] = $this->conversation($sa, $a);
        $this->assertSame('CAPTAIN', $this->job('support.answer', ['messageId' => $m->id]));
        $this->assertSame('AI', $c->refresh()->mode, 'com o Captain, a conversa não vai para a fila da equipe');

        $this->engine->script = [['tools' => [[CaptainPrompt::TOOL_FAQ, ['query' => 'emitir fatura']], [CaptainPrompt::TOOL_NOTE, ['note' => 'Cliente novo']]], 'messages' => ['Você emite em Financeiro › Faturas.'], 'costCents' => 4]];
        $this->assertSame('CAPTAIN', $this->job(CaptainReplyService::JOB, ['conversationId' => $c->id, 'messageId' => $m->id]));
        $this->assertStringContainsString('Em Financeiro › Faturas.', $this->engine->toolResults[0][1], 'a busca devolve o FAQ ao agente');
        $this->assertSame('[Captain] Cliente novo', SupportNote::admin()->where('conversationId', $c->id)->value('body'));
        $session = $this->engine->sessions[0];
        $this->assertSame([50, 'agent_1', 1], [$session['budgetCents'], $session['agentId'], $session['version']]);
        $events = $this->engine->runs[0]['events'];
        $this->assertSame(['system.message', 'user.message'], array_column($events, 'type'));
        $this->assertStringContainsString('Ana Lima', $events[0]['content'][0]['text']);
        $this->assertSame('Como emito uma fatura?', $events[1]['content'][0]['text']);
        $reply = SupportMessage::admin()->where('conversationId', $c->id)->where('direction', 'OUT')->where('author', 'AI')->firstOrFail();
        $this->assertSame(['Você emite em Financeiro › Faturas.', 'captain_reply'], [$reply->body, $reply->action]);
        $poll = $this->widget('GET', '/messages?after=0', $inbox, $token)->assertOk()->json('conversation.messages');
        $this->assertContains('AI', array_column($poll, 'author'));
        $row = CaptainSession::admin()->where('conversationId', $c->id)->firstOrFail();
        $this->assertSame([4, 1, 0], [$row->costCents, $row->replies, $row->handoffs]);

        // Segunda mensagem: a mesma sessão, sem repetir o contexto; o agente pede a equipe.
        $this->widget('POST', '/messages', $inbox, $token, ['text' => 'Deu erro na emissão da fatura'])->assertOk();
        $m2 = SupportMessage::admin()->where('conversationId', $c->id)->where('direction', 'IN')->orderByDesc('seq')->firstOrFail();
        $this->assertSame('CAPTAIN', $this->job('support.answer', ['messageId' => $m2->id]));
        $this->engine->script = [['tools' => [[CaptainPrompt::TOOL_HANDOFF, ['reason' => 'Erro na emissão']]], 'messages' => ['Certo, vou passar para a equipe.']]];
        $this->assertSame('CAPTAIN_HANDOFF', $this->job(CaptainReplyService::JOB, ['conversationId' => $c->id, 'messageId' => $m2->id]));
        $this->assertCount(1, $this->engine->sessions);
        $this->assertSame(['user.message'], array_column($this->engine->runs[1]['events'], 'type'));
        $c->refresh();
        $this->assertSame(['HUMAN', null, 'Captain: Erro na emissão'], [$c->mode, $c->assignedToId, $c->handoffReason]);
        $this->assertSame(1, CaptainSession::admin()->where('conversationId', $c->id)->value('handoffs'));

        // Com a equipe, o Captain não responde mais.
        $this->widget('POST', '/messages', $inbox, $token, ['text' => 'Alô?'])->assertOk();
        $m3 = SupportMessage::admin()->where('conversationId', $c->id)->where('direction', 'IN')->orderByDesc('seq')->firstOrFail();
        $this->assertSame('TEAM', $this->job('support.answer', ['messageId' => $m3->id]));
    }

    public function test_falha_do_captain_e_teto_do_mes_mandam_para_a_equipe(): void
    {
        [$sa, $a] = $this->assistant();
        [, , $c, $m] = $this->conversation($sa, $a);
        $this->engine->script = [['throw' => 'overloaded']];
        $this->assertSame('FALLBACK', $this->job(CaptainReplyService::JOB, ['conversationId' => $c->id, 'messageId' => $m->id]));
        $c->refresh();
        $this->assertSame(['HUMAN', 'Nova mensagem'], [$c->mode, $c->handoffReason]);

        // Sem resposta (teto da sessão) também vai para a equipe.
        [, , $c2, $m2] = $this->conversation($sa, $a, 'Outra dúvida');
        $this->engine->script = [['messages' => [], 'stop' => 'budget_reached']];
        $this->assertSame('FALLBACK', $this->job(CaptainReplyService::JOB, ['conversationId' => $c2->id, 'messageId' => $m2->id]));
        $this->assertSame('HUMAN', $c2->refresh()->mode);

        // Teto do mês atingido: o Atendimento nem chama o Captain.
        $sa['client']->put('/superadmin/captain/settings', ['monthlyLimitCents' => 0])->assertOk();
        [, , , $m3] = $this->conversation($sa, $a, 'Mais uma');
        $this->assertSame('QUEUED', $this->job('support.answer', ['messageId' => $m3->id]));
    }

    public function test_encerrar_pelo_captain_playground_uso_e_copilot(): void
    {
        [$sa, $a] = $this->assistant(['config' => ['resolutionMessage' => 'Que bom que resolveu!', 'featureMemory' => true]]);
        [, , $c, $m] = $this->conversation($sa, $a, 'Era só isso, obrigado');
        $this->engine->script = [['tools' => [[CaptainPrompt::TOOL_RESOLVE, ['reason' => 'Dúvida respondida']]]]];
        $this->assertSame('CAPTAIN_RESOLVED', $this->job(CaptainReplyService::JOB, ['conversationId' => $c->id, 'messageId' => $m->id]));
        $this->assertNotNull($c->refresh()->closedAt);
        $this->assertSame('Que bom que resolveu!', SupportMessage::admin()->where('conversationId', $c->id)->where('action', 'captain_resolve')->value('body'));

        // FAQs da conversa encerrada (pendentes).
        $this->engine->completion = '{"faqs": [{"question": "Como emitir fatura?", "answer": "Em Financeiro."}]}';
        $this->assertSame(1, $this->job('captain.faqs', ['conversationId' => $c->id]));
        $this->assertSame('pending', CaptainResponse::admin()->where('assistantId', $a['id'])->where('conversationId', $c->id)->value('status'));

        // Playground: sessão própria, nada muda de verdade.
        $this->engine->script = [['tools' => [[CaptainPrompt::TOOL_HANDOFF, ['reason' => 'teste']]], 'messages' => ['Oi do playground']]];
        $p = $sa['client']->post("/superadmin/captain/assistants/{$a['id']}/playground", ['message' => 'Oi'])->assertOk()->json();
        $this->assertSame([['Oi do playground'], 'teste'], [$p['messages'], $p['effects']['handoff']]);
        $this->assertTrue((bool) CaptainSession::admin()->where('assistantId', $a['id'])->where('playground', true)->value('playground'));

        $usage = $sa['client']->get('/superadmin/captain/usage')->assertOk()->json();
        $this->assertSame([1, 1], [$usage['totals']['conversations'], $usage['assistants'][0]['playground']]);

        // Copilot do Atendimento.
        $this->engine->completion = 'Texto revisado.';
        $sa['client']->post('/superadmin/captain/copilot/rewrite', ['operation' => 'professional', 'content' => 'oi blz', 'conversationId' => $c->id])->assertOk()->assertJsonPath('text', 'Texto revisado.');
        $this->assertStringContainsString('Formal, polished', end($this->engine->completions)['system']);
        $sa['client']->post('/superadmin/captain/copilot/rewrite', ['operation' => 'pirata', 'content' => 'oi'])->assertStatus(422);
        $sa['client']->post("/superadmin/captain/copilot/conversations/{$c->id}/summary")->assertOk();
        $this->assertStringContainsString('User: Era só isso, obrigado', end($this->engine->completions)['messages'][0]['content']);
        $sa['client']->post("/superadmin/captain/copilot/conversations/{$c->id}/suggest")->assertOk();
        $sa['client']->post("/superadmin/captain/copilot/conversations/{$c->id}/ask", ['question' => 'O que a cliente quer?'])->assertOk();
    }

    public function test_ferramentas_http_e_servidores_mcp(): void
    {
        [$sa, $a] = $this->assistant();
        $base = ['slug' => 'pedido', 'title' => 'Pedido', 'description' => 'Consulta um pedido', 'httpMethod' => 'GET', 'params' => [['name' => 'numero', 'type' => 'string', 'required' => true]]];
        $sa['client']->put("/superadmin/captain/assistants/{$a['id']}/tools", $base + ['endpointUrl' => 'https://10.0.0.5/pedidos'])->assertStatus(422);
        $sa['client']->put("/superadmin/captain/assistants/{$a['id']}/tools", ['slug' => 'Pedido!', 'endpointUrl' => 'https://1.1.1.1/x'] + $base)->assertStatus(422);
        $tools = $sa['client']->put("/superadmin/captain/assistants/{$a['id']}/tools", $base + ['endpointUrl' => 'https://1.1.1.1/pedidos/{{numero}}', 'authType' => 'bearer', 'authSecret' => 'segredo'])->assertOk()->json('tools');
        $this->assertSame([true, 'pedido'], [$tools[0]['hasSecret'], $tools[0]['slug']]);
        $this->assertStringNotContainsString('segredo', json_encode($tools));
        $detail = $sa['client']->get("/superadmin/captain/assistants/{$a['id']}")->assertOk()->json('assistant');
        $this->assertContains('custom_pedido', array_column($detail['tools'], 'name'));

        $sa['client']->put("/superadmin/captain/assistants/{$a['id']}/mcp", ['name' => 'crm', 'url' => 'https://1.1.1.1/mcp', 'token' => 'tok'])->assertOk();
        $sa['client']->post("/superadmin/captain/assistants/{$a['id']}/sync")->assertOk();
        $server = CaptainMcpServer::admin()->where('assistantId', $a['id'])->firstOrFail();
        $this->assertNotNull($server->anthropicVaultId);
        $this->assertSame([['name' => 'crm', 'url' => 'https://1.1.1.1/mcp']], end($this->engine->agents)['mcpServers']);
        $servers = $sa['client']->get("/superadmin/captain/assistants/{$a['id']}/mcp")->assertOk()->json('servers');
        $this->assertSame([true, true], [$servers[0]['hasToken'], $servers[0]['vaulted']]);
        $sa['client']->del("/superadmin/captain/assistants/{$a['id']}/mcp/{$server->id}")->assertOk();
        $this->assertContains($server->anthropicVaultId, $this->engine->archived);
    }
}
