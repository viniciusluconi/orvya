<?php

namespace Tests\Feature;

use App\Core\Services\SettingsService;
use App\Core\Services\StorageService;
use App\Core\Support\Crypto;
use App\Models\Activity;
use App\Models\ActivityTitleItem;
use App\Models\CaptainChat;
use App\Models\CaptainChatMessage;
use App\Models\CaptainUsage;
use App\Models\Contact;
use App\Models\Matter;
use App\Modules\Captain\Office\FakeOfficeLlm;
use App\Modules\Captain\Office\OfficeChat;
use App\Modules\Captain\Office\OfficeContext;
use App\Modules\Captain\Office\OfficeLlm;
use App\Modules\Captain\Office\OfficePolicy;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

/**
 * Chat do Assistente (página "Perguntar ao Assistente") com o motor falso: a conversa guardada só para a pessoa, a resposta em
 * eventos (texto, consultas às ferramentas, propostas), os itens citados com @ lidos com as permissões de quem pergunta
 * e sem os processos em segredo de justiça, as habilidades, a falha, o refazer e a interrupção.
 */
class CaptainChatTest extends TestCase
{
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
        OfficeChat::$aborted = null;
        app(SettingsService::class)->remove(OfficePolicy::KEY);
        parent::tearDown();
    }

    private function enable(): void
    {
        $sa = $this->createSuperAdmin();
        $sa['client']->put('/superadmin/captain/offices/policy', ['enabled' => true])->assertOk();
    }

    /** @return list<array{0: string, 1: array<string, mixed>}> eventos do corpo SSE, na ordem */
    private static function events(TestResponse $r): array
    {
        $r->assertOk();
        $out = [];
        foreach (preg_split('/\n\n/', trim((string) $r->streamedContent())) ?: [] as $frame) {
            if (preg_match('/^event: (\w+)\ndata: (.*)$/s', $frame, $m)) {
                $out[] = [$m[1], json_decode($m[2], true)];
            }
        }

        return $out;
    }

    /** @param list<array{0: string, 1: array<string, mixed>}> $events */
    private static function last(array $events, string $name): ?array
    {
        $found = array_values(array_filter($events, static fn ($e) => $e[0] === $name));

        return $found !== [] ? end($found)[1] : null;
    }

    public function test_conversa_e_guardada_so_para_a_pessoa_e_a_resposta_chega_em_eventos(): void
    {
        $this->enable();
        $t = $this->createTenantWithOwner();
        Matter::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'Revisional Silva', 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
        $this->llm->script = [['tools' => [['buscar_processos', ['termo' => 'Silva']]], 'text' => 'Encontrei **1 processo**: Revisional Silva.']];

        $events = self::events($t['client']->post('/captain/chat/messages', ['content' => 'Quais processos do Silva estão ativos?']));
        $names = array_column($events, 0);
        $this->assertSame('start', $names[0]);
        $this->assertSame(['tool', 'tool_done'], array_values(array_intersect($names, ['tool', 'tool_done'])));
        $this->assertSame('done', end($names));
        $this->assertSame('Buscando processos', self::last($events, 'tool')['label']);
        $this->assertSame('1 resultado', self::last($events, 'tool_done')['summary']);
        $streamed = implode('', array_map(static fn ($e) => $e[1]['text'], array_filter($events, static fn ($e) => $e[0] === 'text')));
        $this->assertSame('Encontrei **1 processo**: Revisional Silva.', $streamed);
        $done = self::last($events, 'done');
        $this->assertSame('Encontrei **1 processo**: Revisional Silva.', $done['message']['content']);
        $this->assertSame(['tool', 'text'], array_column($done['message']['parts'], 'type'));
        $this->assertSame('OK', $done['message']['status']);
        $this->assertSame(OfficePolicy::DEFAULT_ROUTES[OfficePolicy::STANDARD]['model'], CaptainChatMessage::admin()->where('role', 'ASSISTANT')->orderByDesc('createdAt')->value('model'));
        $chatId = $done['chat']['id'];
        $this->assertSame('Quais processos do Silva estão ativos?', $done['chat']['title']);

        // A ação conta como Copilot, a conversa e as mensagens ficam guardadas.
        $usage = CaptainUsage::admin()->where('tenantId', $t['tenant']->id)->where('task', 'chat')->sole();
        $this->assertSame(['COPILOT', 'chat', 'OK'], [$usage->feature, $usage->task, $usage->status]);
        $this->assertSame(['USER', 'ASSISTANT'], CaptainChatMessage::admin()->where('chatId', $chatId)->orderBy('createdAt')->orderBy('id')->pluck('role')->all());
        $this->assertSame([$chatId], array_column($t['client']->get('/captain/chats')->assertOk()->json(), 'id'));
        $view = $t['client']->get("/captain/chats/{$chatId}")->assertOk();
        $this->assertCount(2, $view->json('messages'));

        // A pergunta seguinte leva o histórico.
        $this->llm->script = [['text' => 'Sim.']];
        self::events($t['client']->post('/captain/chat/messages', ['chatId' => $chatId, 'content' => 'E está ativo?']));
        $sent = $this->llm->calls[1]['messages'];
        $this->assertSame(['user', 'assistant', 'user'], array_column($sent, 'role'));
        $this->assertStringStartsWith("Encontrei **1 processo**: Revisional Silva.\n\n[Consultas feitas nesta resposta: buscar_processos ", $sent[1]['content']);

        // Outra pessoa do escritório não vê nem altera a conversa.
        $other = $this->addMember($t['tenant']->id, 'COORDINATOR');
        $other['client']->get("/captain/chats/{$chatId}")->assertStatus(404);
        $this->assertSame([], $other['client']->get('/captain/chats')->assertOk()->json());
        $other['client']->post('/captain/chat/messages', ['chatId' => $chatId, 'content' => 'oi'])->assertStatus(404);

        // Renomear, fixar, buscar e excluir.
        $t['client']->patch("/captain/chats/{$chatId}", ['title' => 'Silva', 'pinned' => true])->assertOk()->assertJsonPath('pinned', true)->assertJsonPath('title', 'Silva');
        $this->assertSame([$chatId], array_column($t['client']->get('/captain/chats?q=ativo')->assertOk()->json(), 'id'));
        $this->assertSame([], $t['client']->get('/captain/chats?q=inexistente')->assertOk()->json());
        $t['client']->del("/captain/chats/{$chatId}")->assertStatus(204);
        $t['client']->get("/captain/chats/{$chatId}")->assertStatus(404);
        $this->assertSame(0, CaptainChatMessage::admin()->where('chatId', $chatId)->count());
    }

    public function test_panorama_da_carteira_conta_sem_termo_e_deixa_o_segredo_so_no_numero(): void
    {
        $this->enable();
        $t = $this->createTenantWithOwner();
        $other = $this->addMember($t['tenant']->id, 'COORDINATOR');
        $make = static fn (array $a) => Matter::admin()->create($a + ['tenantId' => $t['tenant']->id, 'type' => 'LAWSUIT', 'createdById' => $t['user']->id, 'responsibleId' => $t['user']->id]);
        $make(['title' => 'Revisional Silva']);
        $make(['title' => 'Consultoria Souza', 'type' => 'CASE', 'responsibleId' => $other['user']->id]);
        $make(['title' => 'Trabalhista Lima', 'status' => 'CLOSED']);
        $make(['title' => 'Inventário sigiloso', 'judicialSecrecy' => true]);
        $this->llm->script = [['tools' => [['panorama_processos', []], ['panorama_processos', ['meus' => true, 'situacao' => 'todos']], ['buscar_processos', []]], 'text' => 'Você vê 4 processos e casos.']];

        $events = self::events($t['client']->post('/captain/chat/messages', ['content' => 'Quantos processos eu tenho?']));
        [$all, $mine, $search] = array_column($this->llm->toolResults, 'result');

        // Sem termo: as contagens incluem o processo em segredo de justiça, a lista não.
        $this->assertSame([4, 3, 1, ['processos' => 3, 'casos' => 1], 1, 3], [$all['total'], $all['ativos'], $all['encerrados'], $all['porTipo'], $all['emSegredoDeJustica'], $all['ondeVoceEResponsavel']]);
        $this->assertEquals(['Revisional Silva' => true, 'Consultoria Souza' => false], array_column($all['lista'], 'meu', 'titulo'));

        // Só os da pessoa, em todas as situações.
        $this->assertSame([3, 2, 1, 1, true], [$mine['total'], $mine['ativos'], $mine['encerrados'], $mine['emSegredoDeJustica'], $mine['somenteOsSeus']]);
        $this->assertArrayNotHasKey('ondeVoceEResponsavel', $mine);
        $this->assertEqualsCanonicalizing(['Revisional Silva', 'Trabalhista Lima'], array_column($mine['lista'], 'titulo'));

        // A busca sem termo indica o panorama; o nome do processo em segredo de justiça nunca vai ao modelo.
        $this->assertStringContainsString('panorama_processos', $search['erro']);
        $this->assertStringNotContainsString('sigiloso', (string) json_encode($this->llm->toolResults, JSON_UNESCAPED_UNICODE));
        $first = static fn (string $name) => array_values(array_filter($events, static fn ($e) => $e[0] === $name))[0][1];
        $this->assertSame(['Contando os processos', '4 no total, 3 ativos'], [$first('tool')['label'], $first('tool_done')['summary']]);
    }

    public function test_proposta_de_atividade_usa_o_titulo_da_tabela_do_escritorio(): void
    {
        $this->enable();
        $t = $this->createTenantWithOwner();
        $other = $this->createTenantWithOwner();
        $title = static fn (array $office, string $type, string $name) => ActivityTitleItem::admin()->create(['tenantId' => $office['tenant']->id, 'type' => $type, 'name' => $name]);
        $contestacao = $title($t, 'DEADLINE', 'Contestação');
        $title($t, 'DEADLINE', 'Impugnação à contestação');
        $title($t, 'DEADLINE', 'Réplica');
        $title($t, 'HEARING', 'Audiência de Conciliação');
        $title($other, 'DEADLINE', 'Título de outro escritório');
        $this->llm->script = [['tools' => [
            ['propor_atividade', ['tipo' => 'DEADLINE', 'titulo' => 'Apresentar contestação', 'data' => '2026-12-15']],
            ['propor_atividade', ['tipo' => 'DEADLINE', 'titulo' => 'Audiência de Conciliação', 'data' => '2026-12-15']],
            ['propor_atividade', ['tipo' => 'DEADLINE', 'titulo' => ' CONTESTACAO ', 'data' => '2026-12-15', 'descricao' => 'Contestação da ação de cobrança.']],
            ['propor_atividade', ['tipo' => 'TASK', 'titulo' => 'Pedir documentos ao cliente', 'data' => '2026-12-10']],
        ], 'text' => 'Propus o prazo e a tarefa.']];

        $events = self::events($t['client']->post('/captain/chat/messages', ['content' => 'Crie o prazo da contestação e a tarefa dos documentos']));
        [$free, $otherType, $exact, $noTitles] = array_column($this->llm->toolResults, 'result');

        // A tabela do escritório, por tipo, vai nas instruções (a descrição da ferramenta é igual para todos os escritórios,
        // pelo cache); a de outro escritório fica de fora.
        $this->assertStringContainsString('«Títulos de atividade do escritório»', $this->llm->calls[0]['descriptions']['propor_atividade']);
        $titles = $this->llm->calls[0]['system'];
        $this->assertStringContainsString('## Títulos de atividade do escritório (para propor_atividade)', $titles);
        $this->assertStringContainsString('- prazo (DEADLINE): "Contestação", "Impugnação à contestação", "Réplica".', $titles);
        $this->assertStringContainsString('- audiência (HEARING): "Audiência de Conciliação".', $titles);
        $this->assertStringContainsString('- tarefa (TASK): nenhum cadastrado', $titles);
        $this->assertStringNotContainsString('Título de outro escritório', $titles);

        // Fora da tabela do tipo: nenhuma proposta; a IA recebe os títulos do tipo, o mais parecido primeiro, e tenta de novo.
        $this->assertStringContainsString('não está na tabela de títulos de prazo', $free['erro']);
        $this->assertSame(['Contestação', 'Impugnação à contestação', 'Réplica'], $free['titulos']);
        $this->assertEqualsCanonicalizing(['Contestação', 'Impugnação à contestação', 'Réplica'], $otherType['titulos']);

        // Sem acento, caixa ou espaços de sobra, vale o título cadastrado, com o id: o formulário abre com ele selecionado.
        $proposals = array_values(array_map(static fn ($e) => $e[1]['proposal'], array_filter($events, static fn ($e) => $e[0] === 'proposal')));
        $this->assertCount(2, $proposals);
        $this->assertSame(['type' => 'DEADLINE', 'title' => 'Contestação', 'titleItemId' => $contestacao->id, 'date' => '2026-12-15', 'time' => null, 'matterId' => null, 'matterTitle' => null, 'description' => 'Contestação da ação de cobrança.'], $proposals[0]);
        $this->assertArrayHasKey('ok', $exact);

        // Tipo sem títulos cadastrados: segue o título sugerido, sem item; a pessoa escolhe ou cadastra no formulário.
        $this->assertSame(['TASK', 'Pedir documentos ao cliente'], [$proposals[1]['type'], $proposals[1]['title']]);
        $this->assertArrayNotHasKey('titleItemId', $proposals[1]);
        $this->assertArrayHasKey('ok', $noTitles);

        // A etapa resume a nova tentativa em poucas palavras, sem o recado inteiro para a IA.
        $summaries = array_map(static fn ($e) => $e[1]['summary'], array_values(array_filter($events, static fn ($e) => $e[0] === 'tool_done')));
        $retry = 'Escolhendo um título da tabela do escritório';
        $this->assertSame([$retry, $retry, 'Proposta pronta para conferir', 'Proposta pronta para conferir'], $summaries);
    }

    public function test_mencoes_respeitam_as_permissoes_e_deixam_o_segredo_de_justica_de_fora(): void
    {
        $this->enable();
        $t = $this->createTenantWithOwner();
        $open = Matter::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'Revisional Ângela', 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
        $secret = Matter::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'Revisional sigilosa', 'judicialSecrecy' => true, 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
        $contact = Contact::admin()->create(['tenantId' => $t['tenant']->id, 'kind' => 'PERSON', 'name' => 'Ângela Souza', 'isClient' => true, 'documents' => ['cpf' => '52998224725'], 'createdById' => $t['user']->id]);
        $replica = Activity::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'DEADLINE', 'title' => 'Réplica da revisional', 'dueDate' => now()->addDays(3)->toDateString(), 'matterId' => $open->id, 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);

        // Busca sem acento e sem o processo em segredo.
        $found = $t['client']->get('/captain/chat/mentions?q=revisional')->assertOk()->json();
        $this->assertSame([['matter', $open->id], ['activity', $replica->id]], array_map(static fn ($i) => [$i['type'], $i['id']], $found));
        $this->assertSame([$contact->id], array_column($t['client']->get('/captain/chat/mentions?q=angela&type=contact')->assertOk()->json(), 'id'));
        $recent = $t['client']->get('/captain/chat/mentions')->assertOk()->json();
        $this->assertNotContains($secret->id, array_column($recent, 'id'));

        // Os itens citados vão ao modelo com os dados lidos no servidor; o nome guardado é o do Orvya.
        $this->llm->script = [['text' => 'Resumo pronto.']];
        $events = self::events($t['client']->post('/captain/chat/messages', ['content' => 'Resuma', 'skill' => 'resumo', 'mentions' => [
            ['type' => 'matter', 'id' => $open->id], ['type' => 'matter', 'id' => $secret->id], ['type' => 'contact', 'id' => $contact->id],
        ]]));
        $question = end($this->llm->calls[0]['messages'])['content'];
        $this->assertStringContainsString('Itens do Orvya citados pela pessoa', $question);
        $this->assertStringContainsString('Título: Revisional Ângela', $question);
        $this->assertStringContainsString('529.982.247-25', $question);
        $this->assertStringContainsString(OfficeContext::SECRECY, $question);
        $this->assertStringNotContainsString('Revisional sigilosa', $question);
        $this->assertStringContainsString('Habilidade escolhida pela pessoa: Resumir processo', $this->llm->calls[0]['system']);
        $start = self::last($events, 'start');
        // assertEquals: o JSONB guarda as chaves na ordem dele.
        $this->assertEquals([['type' => 'matter', 'id' => $open->id, 'label' => 'Revisional Ângela'], ['type' => 'contact', 'id' => $contact->id, 'label' => 'Ângela Souza']], $start['message']['mentions']);
        $this->assertSame('resumo', $start['message']['skill']);

        // Colaborador sem publicações nem financeiro não recebe essas habilidades nem o @ de publicação.
        $c = $this->addMember($t['tenant']->id, 'COLLABORATOR');
        $config = $c['client']->get('/captain/chat/config')->assertOk();
        $skills = array_column($config->json('skills'), 'id');
        $this->assertContains('resumo', $skills);
        $this->assertNotContains('financeiro', $skills);
        $this->assertNotContains('publicacoes', $skills);
        $this->assertNotContains('publication', $config->json('mentionTypes'));
        $c['client']->post('/captain/chat/messages', ['content' => 'Mês', 'skill' => 'financeiro'])->assertStatus(422);
        $owner = array_column($t['client']->get('/captain/chat/config')->assertOk()->json('skills'), 'id');
        $this->assertContains('financeiro', $owner);
    }

    public function test_calculo_do_prazo_e_do_servidor_e_a_proposta_vira_cartao(): void
    {
        $this->enable();
        $t = $this->createTenantWithOwner();
        $m = Matter::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'Ação de cobrança', 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
        $this->llm->script = [['tools' => [
            ['calcular_prazo', ['data' => '2026-03-02', 'dias' => 15]],
            ['propor_atividade', ['tipo' => 'DEADLINE', 'titulo' => 'Contestação', 'data' => '2026-03-23', 'processoId' => $m->id]],
            // Peça com pendência: o gerador recusa antes de gerar e devolve o que corrigir (Parte 11.4).
            ['gerar_documento', ['titulo' => 'Notificação extrajudicial', 'formato' => 'PDF', 'conteudo' => "@TITULO: NOTIFICAÇÃO\nPrezado Senhor [NOME],", 'processoId' => $m->id]],
        ], 'text' => 'O prazo vence em 23/03/2026.']];
        $events = self::events($t['client']->post('/captain/chat/messages', ['content' => '15 dias úteis da publicação de 02/03/2026', 'skill' => 'prazo']));

        // 02/03/2026 (segunda) como publicação: contagem a partir de 03/03, 15 dias úteis vencem em 23/03.
        $calc = $this->llm->toolResults[0]['result'];
        $this->assertSame('2026-03-23', $calc['vencimento']);
        $this->assertSame('03/03/2026', $calc['inicioDaContagem']);
        $proposals = array_values(array_map(static fn ($e) => $e[1]['proposal'], array_filter($events, static fn ($e) => $e[0] === 'proposal')));
        $this->assertSame(['DEADLINE'], array_column($proposals, 'type'));
        $this->assertSame(['type' => 'DEADLINE', 'title' => 'Contestação', 'date' => '2026-03-23', 'time' => null, 'matterId' => $m->id, 'matterTitle' => 'Ação de cobrança', 'description' => null], $proposals[0]);
        $this->assertNotEmpty($this->llm->toolResults[2]['result']['pendencias']);
        $done = self::last($events, 'done');
        $this->assertCount(1, $done['message']['proposals']);
        $this->assertSame(['tool', 'tool', 'tool', 'text'], array_column($done['message']['parts'], 'type'));
        $this->assertSame('Vence em 23/03/2026 (segunda-feira)', $done['message']['parts'][0]['summary']);
        // Nada é criado sem a pessoa confirmar.
        $this->assertSame(0, Activity::admin()->where('tenantId', $t['tenant']->id)->count());
    }

    public function test_falha_refazer_e_interrupcao_ficam_registradas(): void
    {
        $this->enable();
        $t = $this->createTenantWithOwner();
        $this->llm->script = [['throw' => ['UPSTREAM', 'A Anthropic está sobrecarregada.']]];
        $events = self::events($t['client']->post('/captain/chat/messages', ['content' => 'Olá']));
        $error = self::last($events, 'error');
        $this->assertSame('O Assistente não conseguiu responder agora. Tente de novo.', $error['message']);
        $this->assertSame('FAILED', $error['assistant']['status']);
        $chatId = self::last($events, 'start')['chat']['id'];
        $this->assertSame(['OK', 'FAILED'], CaptainChatMessage::admin()->where('chatId', $chatId)->orderBy('createdAt')->orderBy('id')->pluck('status')->all());

        // Refazer troca a resposta que falhou e repete a pergunta, sem duplicar a mensagem da pessoa.
        $this->llm->script = [['text' => 'Olá! Como posso ajudar?']];
        $done = self::last(self::events($t['client']->post('/captain/chat/messages', ['chatId' => $chatId, 'regenerate' => true])), 'done');
        $this->assertSame('Olá! Como posso ajudar?', $done['message']['content']);
        $this->assertSame([['USER', 'OK'], ['ASSISTANT', 'OK']], CaptainChatMessage::admin()->where('chatId', $chatId)->orderBy('createdAt')->orderBy('id')->get()->map(static fn ($m) => [$m->role, $m->status])->all());
        $this->assertSame('Olá', end($this->llm->calls[1]['messages'])['content']);

        // A pessoa interrompe: a resposta fica até onde chegou e a ação conta.
        $calls = 0;
        OfficeChat::$aborted = static function () use (&$calls) {
            return ++$calls >= 2;
        };
        $this->llm->script = [['text' => 'Uma resposta bem longa que a pessoa parou.']];
        $done = self::last(self::events($t['client']->post('/captain/chat/messages', ['chatId' => $chatId, 'content' => 'Explique tudo'])), 'done');
        $this->assertSame('STOPPED', $done['message']['status']);
        $this->assertSame('Uma resposta', $done['message']['content']);
        $this->assertSame(2, CaptainUsage::admin()->where('tenantId', $t['tenant']->id)->where('task', 'chat')->where('status', 'OK')->count());
    }

    public function test_resposta_segue_em_segundo_plano_e_so_para_a_pedido(): void
    {
        $this->enable();
        $t = $this->createTenantWithOwner();
        $chat = CaptainChat::admin()->create(['tenantId' => $t['tenant']->id, 'userId' => $t['user']->id, 'title' => 'Conversa', 'lastMessageAt' => now()]);
        $send = fn (string $text) => self::last(self::events($t['client']->post('/captain/chat/messages', ['chatId' => $chat->id, 'content' => $text])), 'done');

        // Quem abre a conversa com a resposta em curso vê até onde ela chegou; sem pedido de parar, ela vai até o fim.
        $seen = [];
        OfficeChat::$aborted = static function () use (&$seen, $chat) {
            $seen[] = app(OfficeChat::class)->get($chat->id)['messages'];

            return false;
        };
        $this->llm->script = [['text' => 'Resposta completa.']];
        $done = $send('Explique');
        $this->assertSame('OK', $done['message']['status']);
        $this->assertSame('Resposta completa.', $done['message']['content']);
        $this->assertSame(['USER', 'ASSISTANT'], array_column($seen[0], 'role'));
        $this->assertSame(['STREAMING', true, $done['message']['id']], [$seen[0][1]['status'], $seen[0][1]['live'], $seen[0][1]['id']]);
        $messages = $t['client']->get("/captain/chats/{$chat->id}")->json('messages');
        $this->assertSame(['OK', 'OK'], array_column($messages, 'status'));
        $this->assertArrayNotHasKey('live', $messages[1]);

        // O pedido de parar interrompe e guarda até onde chegou; o de outra pessoa não acha a conversa.
        OfficeChat::$aborted = static function () use ($chat) {
            app(OfficeChat::class)->stop($chat->id);

            return app(OfficeChat::class)->get($chat->id)['messages'][3]['status'] === 'STOPPED';
        };
        $this->llm->script = [['text' => 'Uma resposta bem longa.']];
        $this->assertSame('STOPPED', $send('Explique mais')['message']['status']);
        OfficeChat::$aborted = null;
        $this->createTenantWithOwner()['client']->post("/captain/chats/{$chat->id}/stop")->assertNotFound();
        $t['client']->post("/captain/chats/{$chat->id}/stop")->assertNoContent();

        // Excluída no meio, a resposta não tem onde ficar e nada quebra.
        OfficeChat::$aborted = static function () use ($chat) {
            app(OfficeChat::class)->remove($chat->id);

            return true;
        };
        $this->llm->script = [['text' => 'Não será guardada.']];
        $this->assertNull($send('E agora?'));
        $this->assertSame(0, CaptainChatMessage::admin()->where('chatId', $chat->id)->count());
    }

    public function test_a_resposta_interrompida_guarda_o_que_fez_e_a_seguinte_retoma_dali(): void
    {
        $this->enable();
        $t = $this->createTenantWithOwner();
        Matter::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'Ação de cobrança', 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
        $post = fn (array $body) => self::events($t['client']->post('/captain/chat/messages', $body));
        $sent = fn () => (string) end($this->llm->calls[array_key_last($this->llm->calls)]['messages'])['content'];

        // Durante a resposta, o ponto já fica no banco, com o que foi consultado: é o que resta se o servidor parar.
        $kept = null;
        $calls = 0;
        OfficeChat::$aborted = static function () use (&$kept, &$calls, $t) {
            $kept = CaptainChatMessage::admin()->where('tenantId', $t['tenant']->id)->where('role', 'ASSISTANT')->first();

            return ++$calls >= 2;
        };
        $this->llm->script = [['tools' => [['buscar_processos', ['termo' => 'cobrança']]], 'text' => 'Achei o processo e vou redigir.']];
        $events = $post(['content' => 'Analise e gere a petição']);
        $chatId = self::last($events, 'start')['chat']['id'];
        $this->assertSame('STOPPED', $kept?->status);
        $this->assertSame('STOPPED', self::last($events, 'done')['message']['status']);
        $this->assertStringNotContainsString('"memory"', (string) json_encode($events), 'a memória não vai à tela');
        $this->assertSame(1, CaptainChatMessage::admin()->where('chatId', $chatId)->where('role', 'ASSISTANT')->count());
        OfficeChat::$aborted = null;

        // Refazer a interrompida leva o que ela já fez; e, se a nova também parar, nada se perde.
        $this->llm->script = [['throw' => ['UPSTREAM', 'Sobrecarga.']]];
        $post(['chatId' => $chatId, 'regenerate' => true]);
        $this->assertStringContainsString('<trabalho_interrompido>', $sent());
        $this->assertStringContainsString('Ação de cobrança', $sent());

        // Seguir a conversa também retoma; terminada a resposta, o bloco não volta e o histórico cita só as consultas.
        $this->llm->script = [['text' => 'Pronto, terminei.']];
        $post(['chatId' => $chatId, 'content' => 'continue']);
        $this->assertStringStartsWith('continue', $sent());
        $this->assertStringContainsString('<passo ferramenta="buscar_processos"', $sent());
        $this->assertStringContainsString('Rascunho incompleto: Achei', $sent());
        $this->llm->script = [['text' => 'De nada.']];
        $post(['chatId' => $chatId, 'content' => 'obrigada']);
        $this->assertSame('obrigada', $sent());
    }

    public function test_rotas_do_chat_titulo_pelo_leve_e_continuacao_sem_cobranca(): void
    {
        $this->enable();
        $t = $this->createTenantWithOwner();
        [$standard, $strong, $light] = array_map(static fn (string $r) => OfficePolicy::DEFAULT_ROUTES[$r]['model'], [OfficePolicy::STANDARD, OfficePolicy::STRONG, OfficePolicy::LIGHT]);
        $send = fn (array $body) => self::events($t['client']->post('/captain/chat/messages', $body));

        // O Leve diz que o Padrão dá conta e dá o título da conversa nova, que chega depois do `done`.
        $this->llm->title = 'Prazos de hoje';
        $this->llm->script = [['text' => 'Nada vence hoje.']];
        $events = $send(['content' => 'o que vence hoje?']);
        $this->assertSame($standard, $this->llm->calls[0]['model']);
        $this->assertSame(['route', 'title'], array_column($this->llm->lightCalls, 'kind'));
        $this->assertSame($light, $this->llm->lightCalls[0]['model']);
        $this->assertSame(['done', 'chat'], array_slice(array_column($events, 0), -2));
        $this->assertSame('Prazos de hoje', self::last($events, 'chat')['chat']['title']);
        $chatId = self::last($events, 'start')['chat']['id'];
        $this->assertSame('Prazos de hoje', CaptainChat::admin()->where('id', $chatId)->value('title'));
        $this->assertSame(['LIGHT', 'STANDARD', 'LIGHT'], CaptainUsage::admin()->where('tenantId', $t['tenant']->id)->orderBy('createdAt')->orderBy('id')->pluck('route')->all());

        // Na dúvida do Leve, Forte; o título só muda na primeira resposta.
        $this->llm->route = 'talvez';
        $this->llm->script = [['text' => 'Depende.']];
        $events = $send(['chatId' => $chatId, 'content' => 'qual a melhor estratégia de defesa?']);
        $this->assertSame($strong, end($this->llm->calls)['model']);
        $this->assertNull(self::last($events, 'chat'));

        // Análise profunda (o botão ou /analisar) e a minuta vão direto ao Forte, sem a checagem do Leve.
        $this->llm->route = 'PADRAO';
        $checks = count($this->llm->lightCalls);
        $this->llm->script = [['text' => 'a'], ['text' => 'b'], ['text' => 'c']];
        $send(['chatId' => $chatId, 'content' => 'veja o caso', 'deep' => true]);
        $send(['chatId' => $chatId, 'content' => '/analisar o contrato']);
        $send(['chatId' => $chatId, 'content' => 'notificação extrajudicial', 'skill' => 'minuta']);
        $this->assertSame([$strong, $strong, $strong], array_column(array_slice($this->llm->calls, -3), 'model'));
        $this->assertSame($checks, count($this->llm->lightCalls));
        $this->assertStringStartsWith('o contrato', end($this->llm->calls[count($this->llm->calls) - 2]['messages'])['content']);

        // Alteração pedida: a resposta para no cartão; a continuação depois da decisão segue na mesma rota e não cobra.
        ActivityTitleItem::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'TASK', 'name' => 'Ligar para o cliente']);
        $this->llm->script = [['tools' => [['criar_atividade', ['tipo' => 'TASK', 'titulo' => 'Ligar para o cliente', 'data' => '2026-12-20']]]], ['text' => 'Certo, não criei.']];
        $done = self::last($send(['chatId' => $chatId, 'content' => 'crie a tarefa de ligar para o cliente']), 'done');
        $callId = collect($done['message']['parts'])->firstWhere('type', 'tool')['approval']['callId'] ?? null;
        $this->assertNotNull($callId);
        $before = CaptainUsage::admin()->where('tenantId', $t['tenant']->id)->where('task', 'chat')->count();
        $events = self::events($t['client']->post("/captain/chat/messages/{$done['message']['id']}/decide", ['decisions' => [['callId' => $callId, 'approved' => false]]]));
        $this->assertSame('Certo, não criei.', trim(implode('', array_map(static fn ($e) => $e[1]['text'], array_filter($events, static fn ($e) => $e[0] === 'text')))));
        $this->assertSame($standard, end($this->llm->calls)['model']);
        $continuation = CaptainUsage::admin()->where('tenantId', $t['tenant']->id)->where('task', 'chat')->orderByDesc('createdAt')->orderByDesc('id')->first();
        $this->assertSame($before + 1, CaptainUsage::admin()->where('tenantId', $t['tenant']->id)->where('task', 'chat')->count());
        $this->assertSame(['STANDARD', '0'], [$continuation->route, $continuation->credits]);
        $this->assertNotSame('0', $continuation->costUsd);
    }

    public function test_sem_captain_o_erro_vem_antes_do_stream(): void
    {
        $t = $this->createTenantWithOwner();
        $r = $t['client']->post('/captain/chat/messages', ['content' => 'Olá'])->assertStatus(422)->assertJsonPath('error.code', 'CAPTAIN_UNAVAILABLE');
        $this->assertStringContainsString('application/json', (string) $r->headers->get('Content-Type'));
        $this->assertSame(0, CaptainChat::admin()->where('tenantId', $t['tenant']->id)->count());

        $this->enable();
        $t['client']->post('/captain/chat/messages', ['content' => ''])->assertStatus(422);
        $t['client']->post('/captain/chat/messages', ['chatId' => 'inexistente', 'regenerate' => true])->assertStatus(404);
        $this->assertSame(0, CaptainChat::admin()->where('tenantId', $t['tenant']->id)->count());
    }

    public function test_anexos_colados_vao_ao_modelo_ficam_cifrados_e_voltam_no_refazer(): void
    {
        $this->enable();
        $t = $this->createTenantWithOwner();
        $png = "\x89PNG\r\n\x1A\n".str_repeat("\x00", 32);
        $pdf = "%PDF-1.4\n%fim";
        $this->llm->script = [['text' => 'Vi a imagem.'], ['text' => 'Vi de novo.']];

        $events = self::events($t['client']->post('/captain/chat/messages', ['content' => 'O que tem aqui?', 'attachments' => [
            ['name' => 'print.png', 'type' => 'image/png', 'data' => base64_encode($png)],
            ['name' => 'peticao.pdf', 'type' => 'application/pdf', 'data' => base64_encode($pdf)],
            ['name' => 'notas.txt', 'type' => 'text/plain', 'data' => base64_encode('prazo em 15 dias')],
        ]]));
        $start = self::last($events, 'start');
        $chatId = $start['chat']['id'];
        $last = end($this->llm->calls[0]['messages']);
        $this->assertSame(['image/png', 'application/pdf'], array_column($last['attachments'], 'mime'));
        $this->assertSame(base64_encode($png), $last['attachments'][0]['data']);
        $this->assertStringContainsString("[Arquivo anexado «notas.txt»]\n```\nprazo em 15 dias", $last['content'], 'o texto do arquivo entra na pergunta');

        // A tela recebe nome, tipo e tamanho, sem a chave do armazenamento; o arquivo guardado fica cifrado.
        $this->assertEquals([['type' => 'attachment', 'name' => 'print.png', 'mime' => 'image/png', 'size' => strlen($png)], ['type' => 'attachment', 'name' => 'peticao.pdf', 'mime' => 'application/pdf', 'size' => strlen($pdf)], ['type' => 'attachment', 'name' => 'notas.txt', 'mime' => 'text/plain', 'size' => 16]], $start['message']['parts']);
        $parts = CaptainChatMessage::admin()->where('chatId', $chatId)->where('role', 'USER')->first()->parts;
        $stored = app(StorageService::class)->getBuffer($parts[0]['key']);
        $this->assertNotSame($png, $stored);
        $this->assertSame($png, Crypto::decryptBuffer($stored));

        // Refazer manda os mesmos arquivos; a mensagem seguinte cita os anexos pelo nome no histórico.
        self::events($t['client']->post('/captain/chat/messages', ['chatId' => $chatId, 'regenerate' => true]));
        $this->assertSame(base64_encode($png), end($this->llm->calls[1]['messages'])['attachments'][0]['data']);
        self::events($t['client']->post('/captain/chat/messages', ['chatId' => $chatId, 'content' => 'E agora?']));
        $this->assertStringContainsString('[Arquivos anexados nesta mensagem: «print.png»; «peticao.pdf»; «notas.txt»]', $this->llm->calls[2]['messages'][0]['content']);
        $this->assertArrayNotHasKey('attachments', $this->llm->calls[2]['messages'][0], 'imagens antigas não vão de novo');

        // Excluir a conversa apaga os arquivos.
        $t['client']->del("/captain/chats/{$chatId}")->assertStatus(204);
        $this->assertNull(app(StorageService::class)->size($parts[0]['key']));
    }

    public function test_anexo_sozinho_abre_a_conversa_e_anexos_invalidos_sao_recusados(): void
    {
        $this->enable();
        $t = $this->createTenantWithOwner();
        $jpeg = "\xFF\xD8\xFF\xE0".str_repeat('x', 16);

        $start = self::last(self::events($t['client']->post('/captain/chat/messages', ['attachments' => [['name' => 'foto.jpg', 'type' => 'image/jpeg', 'data' => base64_encode($jpeg)]]])), 'start');
        $this->assertSame('Arquivo: foto.jpg', $start['chat']['title']);
        $this->assertSame('Veja o que anexei.', end($this->llm->calls[0]['messages'])['content']);

        $send = fn (array $file) => $t['client']->post('/captain/chat/messages', ['content' => 'oi', 'attachments' => [$file]]);
        $send(['name' => 'falsa.png', 'type' => 'image/png', 'data' => base64_encode('não é png')])->assertStatus(422);
        $send(['name' => 'app.exe', 'type' => 'application/x-msdownload', 'data' => base64_encode('MZ')])->assertStatus(422);
        $send(['name' => 'binario.txt', 'type' => 'text/plain', 'data' => base64_encode("a\0b")])->assertStatus(422);
        $send(['name' => 'quebrado.png', 'type' => 'image/png', 'data' => '***'])->assertStatus(422);
        $five = array_fill(0, 5, ['name' => 'a.txt', 'type' => 'text/plain', 'data' => base64_encode('a')]);
        $t['client']->post('/captain/chat/messages', ['content' => 'oi', 'attachments' => $five])->assertStatus(422);
        $this->assertCount(1, $this->llm->calls);
    }
}
