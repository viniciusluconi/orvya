<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Core\Jobs\JobsService;
use App\Core\Services\SettingsService;
use App\Models\CaptainAssistant;
use App\Models\CaptainDocument;
use App\Models\CaptainResponse;
use App\Models\CaptainUsage;
use App\Modules\Captain\CaptainSettings;
use App\Modules\Captain\Knowledge\DocumentService;
use App\Modules\Captain\Knowledge\DocumentSource;
use App\Modules\Captain\Knowledge\Embeddings;
use App\Modules\Captain\Knowledge\FakeEmbeddings;
use App\Modules\Captain\Knowledge\FaqGenerator;
use App\Modules\Captain\Knowledge\KnowledgeSearch;
use App\Modules\Captain\Office\FakeOfficeLlm;
use App\Modules\Captain\Office\OfficeLlm;
use App\Modules\Captain\Office\OfficePolicy;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

require_once __DIR__.'/PlanosFixtures.php';

/**
 * A base de conhecimento do Assistente: assistentes e cenários, os documentos que entram (texto, endereço, arquivo), as
 * perguntas e respostas geradas e aprovadas, a busca por semelhança, os tetos do plano e quem pode mexer.
 *
 * O motor do modelo e o serviço de embeddings são falsos: nenhum teste chama serviço pago.
 */
class CaptainKnowledgeTest extends TestCase
{
    use PlanosFixtures;

    private FakeOfficeLlm $llm;

    private FakeEmbeddings $embeddings;

    protected function setUp(): void
    {
        parent::setUp();
        $this->llm = new FakeOfficeLlm;
        $this->embeddings = new FakeEmbeddings;
        $this->app->instance(OfficeLlm::class, $this->llm);
        $this->app->instance(Embeddings::class, $this->embeddings);
        config(['orvya.captain.anthropic_key' => 'sk-ant-plataforma-'.str_repeat('x', 20)]);
    }

    protected function tearDown(): void
    {
        app(SettingsService::class)->remove(OfficePolicy::KEY);
        app(SettingsService::class)->remove(CaptainSettings::KEY);
        parent::tearDown();
    }

    /** @param array<string, mixed> $policy */
    private function enable(array $policy = []): void
    {
        $sa = $this->createSuperAdmin();
        $sa['client']->put('/superadmin/captain/offices/policy', $policy + ['enabled' => true])->assertOk();
    }

    /** A resposta que o modelo falso dá à geração de FAQs. @param list<array{0: string, 1: string}> $faqs */
    private function scriptFaqs(array $faqs, bool $hasMore = false): void
    {
        $this->llm->script[] = ['text' => json_encode([
            'faqs' => array_map(static fn (array $f) => ['pergunta' => $f[0], 'resposta' => $f[1]], $faqs),
            'temMais' => $hasMore,
        ], JSON_UNESCAPED_UNICODE)];
    }

    public function test_o_escritorio_ganha_um_assistente_padrao_na_primeira_visita(): void
    {
        $this->enable();
        $t = $this->createTenantWithOwner();

        $r = $t['client']->get('/captain/knowledge/assistants')->assertOk();
        $items = $r->json('items');
        $this->assertCount(1, $items);
        $this->assertTrue($items[0]['isDefault']);
        $this->assertTrue($items[0]['enabled']);
        $this->assertSame(0, $items[0]['documents']);
        $this->assertSame(0, $items[0]['approvedResponses']);

        // Abrir de novo não cria outro.
        $t['client']->get('/captain/knowledge/assistants')->assertOk()->assertJsonCount(1, 'items');
    }

    public function test_so_administrador_do_escritorio_mexe_na_base(): void
    {
        $this->enable();
        $t = $this->createTenantWithOwner();
        $assistantId = $t['client']->get('/captain/knowledge/assistants')->json('items.0.id');

        $lawyer = $this->addMember($t['tenant']->id, 'SUPERVISED_LAWYER');
        $lawyer['client']->get('/captain/knowledge/assistants')->assertStatus(403);
        $lawyer['client']->post('/captain/knowledge/assistants/'.$assistantId.'/responses', ['question' => 'Qual o horário?', 'answer' => 'De 9h às 18h.'])->assertStatus(403);
        $lawyer['client']->del('/captain/knowledge/assistants/'.$assistantId)->assertStatus(403);
    }

    public function test_assistente_tem_nome_unico_e_o_padrao_nao_pode_ser_excluido(): void
    {
        $this->enable();
        $t = $this->createTenantWithOwner();
        $default = $t['client']->get('/captain/knowledge/assistants')->json('items.0');

        $t['client']->del('/captain/knowledge/assistants/'.$default['id'])->assertStatus(422)
            ->assertJsonPath('error.code', 'CAPTAIN_ASSISTANT_DEFAULT');

        // O item em branco é recusado no campo, não descartado em silêncio.
        $t['client']->post('/captain/knowledge/assistants', [
            'name' => 'Atendimento',
            'responseGuidelines' => ['Responda em até três parágrafos', '  '],
        ])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'responseGuidelines.1');

        $created = $t['client']->post('/captain/knowledge/assistants', [
            'name' => 'Atendimento',
            'description' => 'Dúvidas de quem liga.',
            'instructions' => 'Trate o cliente pelo nome.',
            'responseGuidelines' => ['Responda em até três parágrafos'],
            'guardrails' => ['Não fale de honorários'],
        ])->assertStatus(201);
        $this->assertFalse($created->json('isDefault'));
        $this->assertSame(['Responda em até três parágrafos'], $created->json('responseGuidelines'));

        // Mesmo nome, com outra caixa: recusado no campo.
        $t['client']->post('/captain/knowledge/assistants', ['name' => 'atendimento'])->assertStatus(422)
            ->assertJsonPath('error.details.fieldErrors.0.path', 'name');

        // Trocar o padrão libera a exclusão do antigo.
        $t['client']->post('/captain/knowledge/assistants/'.$created->json('id').'/default')->assertOk()->assertJsonPath('isDefault', true);
        $t['client']->del('/captain/knowledge/assistants/'.$default['id'])->assertStatus(204);
        $this->assertSame(1, CaptainAssistant::admin()->where('tenantId', $t['tenant']->id)->count());
        $this->assertSame(1, CaptainAssistant::admin()->where('tenantId', $t['tenant']->id)->where('isDefault', true)->count());
    }

    public function test_o_plano_limita_quantos_assistentes_o_escritorio_cria(): void
    {
        $t = $this->createTenantWithOwner();
        $plan = $this->setPlanFunctions($t['tenant']->id, []);
        $this->enable(['plans' => [['id' => $plan->id, 'enabled' => true, 'credits' => 100, 'documents' => 5, 'assistants' => 2]]]);

        // O padrão já conta como um.
        $t['client']->get('/captain/knowledge/assistants')->assertOk();
        $t['client']->post('/captain/knowledge/assistants', ['name' => 'Segundo'])->assertStatus(201);
        $t['client']->post('/captain/knowledge/assistants', ['name' => 'Terceiro'])->assertStatus(402)
            ->assertJsonPath('error.code', 'PLAN_LIMIT_REACHED');
    }

    public function test_texto_colado_vira_perguntas_esperando_aprovacao(): void
    {
        $this->enable();
        $t = $this->createTenantWithOwner();
        $assistantId = $t['client']->get('/captain/knowledge/assistants')->json('items.0.id');

        $doc = $t['client']->post('/captain/knowledge/assistants/'.$assistantId.'/documents', [
            'kind' => 'TEXT',
            'title' => 'Regras de atendimento',
            'content' => 'A primeira consulta custa R$ 350,00. A cópia do processo sai em até 5 dias úteis.',
        ])->assertStatus(201);
        $this->assertSame('PENDING', $doc->json('status'));

        $this->scriptFaqs([
            ['Quanto custa a primeira consulta?', 'A primeira consulta custa R$ 350,00.'],
            ['Em quanto tempo sai a cópia do processo?', 'A cópia do processo sai em até 5 dias úteis.'],
        ]);
        $result = app(JobsService::class)->runNow(DocumentService::JOB, ['documentId' => $doc->json('id'), '__tenantId' => $t['tenant']->id]);
        $this->assertSame('READY', $result['status']);
        $this->assertSame(2, $result['faqs']);

        $list = $t['client']->get('/captain/knowledge/assistants/'.$assistantId.'/responses')->assertOk();
        $this->assertSame(2, $list->json('total'));
        $this->assertSame(2, $list->json('counts.pending'));
        $this->assertSame(0, $list->json('counts.approved'));
        $this->assertSame('DOCUMENT', $list->json('items.0.source'));
        $this->assertSame('Regras de atendimento', $list->json('items.0.documentTitle'));

        // O conteúdo lido ficou guardado e o documento conta as FAQs.
        $stored = CaptainDocument::admin()->find($doc->json('id'));
        $this->assertStringContainsString('350,00', $stored->content);
        $this->assertSame(2, $stored->responseCount);
        $this->assertNotNull($stored->contentHash);

        // Toda FAQ gerada já tem vetor: o texto embutido é "pergunta: resposta".
        $this->assertSame(0, CaptainResponse::admin()->where('assistantId', $assistantId)->whereNull('embedding')->count());
        $passages = array_merge(...array_column(array_filter($this->embeddings->calls, static fn (array $c) => $c['kind'] === 'passage'), 'texts'));
        $this->assertContains('Quanto custa a primeira consulta?: A primeira consulta custa R$ 350,00.', $passages);
    }

    public function test_a_geracao_de_faqs_entra_no_uso_do_escritorio_como_acao_do_captain(): void
    {
        $this->enable();
        $t = $this->createTenantWithOwner();
        $assistantId = $t['client']->get('/captain/knowledge/assistants')->json('items.0.id');
        $doc = $t['client']->post('/captain/knowledge/assistants/'.$assistantId.'/documents', ['kind' => 'TEXT', 'content' => 'O escritório atende das 9h às 18h.'])->assertStatus(201);

        $this->scriptFaqs([['Qual o horário de atendimento?', 'Das 9h às 18h.']]);
        app(JobsService::class)->runNow(DocumentService::JOB, ['documentId' => $doc->json('id'), '__tenantId' => $t['tenant']->id]);

        $usage = $t['client']->get('/captain/usage')->assertOk();
        $this->assertSame(1, $usage->json('byFeature.KNOWLEDGE'), 'a geração de FAQs precisa aparecer no uso do mês');
        $this->assertSame(0, $usage->json('failed'));
    }

    public function test_a_busca_acha_a_faq_aprovada_e_ignora_a_que_nao_tem_relacao(): void
    {
        $this->enable();
        $t = $this->createTenantWithOwner();
        $assistantId = $t['client']->get('/captain/knowledge/assistants')->json('items.0.id');

        $t['client']->post('/captain/knowledge/assistants/'.$assistantId.'/responses', [
            'question' => 'Quanto custa a primeira consulta do escritório?',
            'answer' => 'A primeira consulta custa 350 reais e dura 50 minutos.',
        ])->assertStatus(201);
        $t['client']->post('/captain/knowledge/assistants/'.$assistantId.'/responses', [
            'question' => 'Onde fica o estacionamento do prédio?',
            'answer' => 'O estacionamento fica no subsolo, com manobrista.',
        ])->assertStatus(201);

        $search = app(KnowledgeSearch::class);
        $found = $search->search($assistantId, 'quanto custa a primeira consulta');
        $this->assertNotEmpty($found, 'a FAQ aprovada precisa ser encontrada');
        $this->assertStringContainsString('consulta', $found[0]['question']);
        $this->assertLessThan(KnowledgeSearch::MAX_DISTANCE, $found[0]['distance']);
        $this->assertNotContains('Onde fica o estacionamento do prédio?', array_column($found, 'question'));

        // Pergunta sem nada a ver não devolve FAQ: longe demais é o mesmo que não achar.
        $this->assertSame([], $search->search($assistantId, 'prazo recursal embargos infringentes'));
    }

    public function test_a_busca_so_ve_faq_aprovada_e_com_vetor(): void
    {
        $this->enable();
        $t = $this->createTenantWithOwner();
        $assistantId = $t['client']->get('/captain/knowledge/assistants')->json('items.0.id');
        $doc = $t['client']->post('/captain/knowledge/assistants/'.$assistantId.'/documents', ['kind' => 'TEXT', 'content' => 'A audiência de conciliação acontece sempre na primeira semana.'])->assertStatus(201);
        $this->scriptFaqs([['Quando acontece a audiência de conciliação?', 'Sempre na primeira semana.']]);
        app(JobsService::class)->runNow(DocumentService::JOB, ['documentId' => $doc->json('id'), '__tenantId' => $t['tenant']->id]);

        $search = app(KnowledgeSearch::class);
        $pergunta = 'quando acontece a audiência de conciliação';
        // Esperando aprovação, não entra na busca.
        $this->assertSame([], $search->search($assistantId, $pergunta));

        $faqId = $t['client']->get('/captain/knowledge/assistants/'.$assistantId.'/responses')->json('items.0.id');
        $t['client']->post('/captain/knowledge/responses/'.$faqId.'/approve')->assertOk()->assertJsonPath('status', 'APPROVED');
        $this->assertNotEmpty($search->search($assistantId, $pergunta));

        // Reprovada, sai da busca de novo.
        $t['client']->post('/captain/knowledge/responses/'.$faqId.'/reject')->assertOk()->assertJsonPath('status', 'REJECTED');
        $this->assertSame([], $search->search($assistantId, $pergunta));
    }

    public function test_editar_a_resposta_regrava_o_vetor_e_protege_a_faq_da_releitura(): void
    {
        $this->enable();
        $t = $this->createTenantWithOwner();
        $assistantId = $t['client']->get('/captain/knowledge/assistants')->json('items.0.id');
        $doc = $t['client']->post('/captain/knowledge/assistants/'.$assistantId.'/documents', ['kind' => 'TEXT', 'content' => 'O prazo de retorno ao cliente é de 24 horas úteis.'])->assertStatus(201);
        $this->scriptFaqs([['Qual o prazo de retorno ao cliente?', 'Vinte e quatro horas.']]);
        app(JobsService::class)->runNow(DocumentService::JOB, ['documentId' => $doc->json('id'), '__tenantId' => $t['tenant']->id]);
        $faqId = $t['client']->get('/captain/knowledge/assistants/'.$assistantId.'/responses')->json('items.0.id');

        $before = CaptainResponse::admin()->find($faqId)->getRawOriginal('embedding');
        $edited = $t['client']->patch('/captain/knowledge/responses/'.$faqId, ['answer' => 'Vinte e quatro horas úteis, contadas do contato.'])->assertOk();
        $this->assertTrue($edited->json('edited'));
        $this->assertNotSame($before, CaptainResponse::admin()->find($faqId)->getRawOriginal('embedding'), 'mudar a resposta precisa regravar o vetor');

        // Na releitura o conteúdo é outro, então as FAQs são regeradas — mas a editada à mão fica.
        CaptainDocument::admin()->where('id', $doc->json('id'))->update(['content' => 'O prazo de retorno ao cliente é de 48 horas úteis.']);
        $this->scriptFaqs([['Qual o prazo de retorno ao cliente?', 'Quarenta e oito horas.'], ['Quem registra o contato?', 'A secretaria.']]);
        app(JobsService::class)->runNow(DocumentService::JOB, ['documentId' => $doc->json('id'), 'force' => true, '__tenantId' => $t['tenant']->id]);

        $survivor = CaptainResponse::admin()->find($faqId);
        $this->assertNotNull($survivor, 'a FAQ editada à mão não pode ser apagada pela releitura');
        $this->assertSame('Vinte e quatro horas úteis, contadas do contato.', $survivor->answer);
        // A pergunta repetida não entrou duas vezes; a nova entrou.
        $questions = CaptainResponse::admin()->where('documentId', $doc->json('id'))->pluck('question')->all();
        $this->assertCount(2, $questions);
        $this->assertContains('Quem registra o contato?', $questions);
    }

    public function test_releitura_com_o_mesmo_conteudo_nao_regera_as_faqs(): void
    {
        $this->enable();
        $t = $this->createTenantWithOwner();
        $assistantId = $t['client']->get('/captain/knowledge/assistants')->json('items.0.id');
        $doc = $t['client']->post('/captain/knowledge/assistants/'.$assistantId.'/documents', ['kind' => 'TEXT', 'content' => 'As reuniões presenciais são de terça a quinta.'])->assertStatus(201);
        $this->scriptFaqs([['Quando há reunião presencial?', 'De terça a quinta.']]);
        app(JobsService::class)->runNow(DocumentService::JOB, ['documentId' => $doc->json('id'), '__tenantId' => $t['tenant']->id]);
        $firstId = CaptainResponse::admin()->where('documentId', $doc->json('id'))->value('id');

        // Sem `force` e com o mesmo texto, as FAQs de antes continuam valendo e o modelo nem é consultado: reler a
        // página que não mudou não gasta crédito.
        $lida = CaptainDocument::admin()->find($doc->json('id'))->lastSyncedAt;
        Carbon::setTestNow(Carbon::now()->addDay());
        try {
            $result = app(JobsService::class)->runNow(DocumentService::JOB, ['documentId' => $doc->json('id'), '__tenantId' => $t['tenant']->id]);
        } finally {
            Carbon::setTestNow();
        }
        $this->assertCount(1, $this->llm->calls, 'o modelo só leu o documento uma vez');
        $this->assertSame(1, CaptainUsage::admin()->where('tenantId', $t['tenant']->id)->count());
        $this->assertSame(['status' => 'UNCHANGED', 'faqs' => 1], $result);
        $this->assertSame($firstId, CaptainResponse::admin()->where('documentId', $doc->json('id'))->sole()->id);
        $d = CaptainDocument::admin()->find($doc->json('id'));
        $this->assertSame(['READY', 1], [$d->status, $d->responseCount]);
        $this->assertTrue($d->lastSyncedAt->gt($lida), 'a tela mostra que a página foi conferida');

        // "Ler de novo" é um pedido explícito: regera as perguntas mesmo com o conteúdo igual.
        $this->scriptFaqs([['Em que dias há reunião presencial?', 'De terça a quinta.']]);
        app(JobsService::class)->runNow(DocumentService::JOB, ['documentId' => $doc->json('id'), 'force' => true, '__tenantId' => $t['tenant']->id]);
        $this->assertSame('Em que dias há reunião presencial?', CaptainResponse::admin()->where('documentId', $doc->json('id'))->sole()->question);
    }

    public function test_documento_sem_conteudo_aproveitavel_falha_com_recado_claro(): void
    {
        $this->enable();
        $t = $this->createTenantWithOwner();
        $assistantId = $t['client']->get('/captain/knowledge/assistants')->json('items.0.id');
        $doc = $t['client']->post('/captain/knowledge/assistants/'.$assistantId.'/documents', ['kind' => 'TEXT', 'content' => 'Início | Contato | Política de cookies'])->assertStatus(201);

        $this->scriptFaqs([]);
        $result = app(JobsService::class)->runNow(DocumentService::JOB, ['documentId' => $doc->json('id'), '__tenantId' => $t['tenant']->id]);
        $this->assertSame('EMPTY', $result['status']);

        $listed = $t['client']->get('/captain/knowledge/assistants/'.$assistantId.'/documents')->assertOk()->json('items.0');
        $this->assertSame('FAILED', $listed['status']);
        $this->assertStringContainsString('conteúdo aproveitável', $listed['error']);

        // A releitura diária do mesmo conteúdo dá o mesmo recado, sem consultar o modelo nem gastar crédito.
        $reler = static fn (array $data = []) => app(JobsService::class)->runNow(DocumentService::JOB, ['documentId' => $doc->json('id'), '__tenantId' => $t['tenant']->id] + $data);
        $this->assertSame(['status' => 'EMPTY'], $reler());
        $this->assertCount(1, $this->llm->calls, 'o modelo só leu o documento uma vez');
        $d = CaptainDocument::admin()->find($doc->json('id'));
        $this->assertSame(['FAILED', $listed['error']], [$d->status, $d->error]);

        // "Ler de novo" é um pedido explícito: lê de verdade.
        $this->scriptFaqs([]);
        $reler(['force' => true]);
        $this->assertCount(2, $this->llm->calls);
    }

    public function test_resposta_cortada_do_modelo_nao_vira_documento_sem_conteudo_e_a_releitura_recupera(): void
    {
        $this->enable();
        $t = $this->createTenantWithOwner();
        $assistantId = $t['client']->get('/captain/knowledge/assistants')->json('items.0.id');
        $doc = $t['client']->post('/captain/knowledge/assistants/'.$assistantId.'/documents', ['kind' => 'TEXT', 'content' => 'O prazo de retorno ao cliente é de cinco dias.'])->assertStatus(201);
        $reler = static fn () => app(JobsService::class)->runNow(DocumentService::JOB, ['documentId' => $doc->json('id'), '__tenantId' => $t['tenant']->id]);

        $this->llm->script[] = ['text' => '{"faqs":[{"pergunta":"Qual o prazo de retorno?","resposta":"Cin'];
        try {
            $reler();
        } catch (\Throwable) {
            // O job falha; o que interessa é o recado na tela e a releitura do dia seguinte.
        }
        $d = CaptainDocument::admin()->find($doc->json('id'));
        $this->assertSame(['FAILED', 'Não foi possível ler este documento. Tente de novo.'], [$d->status, $d->error]);

        // A releitura diária, com o mesmo conteúdo, tenta de novo.
        $this->scriptFaqs([['Qual o prazo de retorno?', 'Cinco dias.']]);
        $this->assertSame(['status' => 'READY', 'faqs' => 1], $reler());
        $d->refresh();
        $this->assertSame(['READY', null], [$d->status, $d->error]);
    }

    public function test_arquivo_do_escritorio_so_aceita_pdf_e_texto(): void
    {
        $this->enable();
        $t = $this->createTenantWithOwner();
        $assistantId = $t['client']->get('/captain/knowledge/assistants')->json('items.0.id');
        $url = '/captain/knowledge/assistants/'.$assistantId.'/documents';

        $t['client']->post($url, ['kind' => 'UPLOAD', 'fileName' => 'contrato.docx', 'mimeType' => 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'data' => base64_encode('PK conteúdo')])
            ->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'data');

        // PDF que não é PDF: o conteúdo precisa ser o que o tipo diz.
        $t['client']->post($url, ['kind' => 'UPLOAD', 'fileName' => 'falso.pdf', 'mimeType' => 'application/pdf', 'data' => base64_encode('nem começa com %PDF')])
            ->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'data');

        $ok = $t['client']->post($url, ['kind' => 'UPLOAD', 'fileName' => 'manual.md', 'mimeType' => 'text/markdown', 'data' => base64_encode("# Manual\n\nO atendimento é das 9h às 18h.")])->assertStatus(201);
        $this->assertSame('UPLOAD', $ok->json('kind'));
        $this->assertSame('manual.md', $ok->json('title'));

        $this->scriptFaqs([['Qual o horário de atendimento?', 'Das 9h às 18h.']]);
        $result = app(JobsService::class)->runNow(DocumentService::JOB, ['documentId' => $ok->json('id'), '__tenantId' => $t['tenant']->id]);
        $this->assertSame('READY', $result['status']);
    }

    public function test_endereco_precisa_ser_publico_e_nao_repete_no_mesmo_assistente(): void
    {
        $this->enable();
        $t = $this->createTenantWithOwner();
        $assistantId = $t['client']->get('/captain/knowledge/assistants')->json('items.0.id');
        $url = '/captain/knowledge/assistants/'.$assistantId.'/documents';

        foreach (['ftp://arquivos.exemplo.com/a', 'http://localhost/interno', 'http://127.0.0.1/interno', 'http://redis:6379'] as $endereco) {
            $t['client']->post($url, ['kind' => 'URL', 'sourceUrl' => $endereco])
                ->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'sourceUrl');
        }
        $this->assertSame(0, CaptainDocument::admin()->where('assistantId', $assistantId)->count());
    }

    public function test_o_plano_limita_quantos_documentos_entram_na_base(): void
    {
        $t = $this->createTenantWithOwner();
        $plan = $this->setPlanFunctions($t['tenant']->id, []);
        $this->enable(['plans' => [['id' => $plan->id, 'enabled' => true, 'credits' => 100, 'documents' => 1, 'assistants' => 3]]]);
        $assistantId = $t['client']->get('/captain/knowledge/assistants')->json('items.0.id');
        $url = '/captain/knowledge/assistants/'.$assistantId.'/documents';

        $listed = $t['client']->get($url)->assertOk();
        $this->assertSame(1, $listed->json('limit'));
        $t['client']->post($url, ['kind' => 'TEXT', 'content' => 'Primeiro documento do escritório.'])->assertStatus(201);
        $t['client']->post($url, ['kind' => 'TEXT', 'content' => 'Segundo documento do escritório.'])->assertStatus(402)
            ->assertJsonPath('error.code', 'PLAN_LIMIT_REACHED');
    }

    public function test_excluir_o_documento_leva_as_faqs_e_excluir_o_assistente_leva_tudo(): void
    {
        $this->enable();
        $t = $this->createTenantWithOwner();
        $assistantId = $t['client']->get('/captain/knowledge/assistants')->json('items.0.id');
        $doc = $t['client']->post('/captain/knowledge/assistants/'.$assistantId.'/documents', ['kind' => 'TEXT', 'content' => 'A entrega da cópia é em cinco dias úteis.'])->assertStatus(201);
        $this->scriptFaqs([['Em quantos dias sai a cópia?', 'Cinco dias úteis.']]);
        app(JobsService::class)->runNow(DocumentService::JOB, ['documentId' => $doc->json('id'), '__tenantId' => $t['tenant']->id]);
        $this->assertSame(1, CaptainResponse::admin()->where('documentId', $doc->json('id'))->count());

        $t['client']->del('/captain/knowledge/documents/'.$doc->json('id'))->assertStatus(204);
        $this->assertSame(0, CaptainResponse::admin()->where('documentId', $doc->json('id'))->count());

        $outro = $t['client']->post('/captain/knowledge/assistants', ['name' => 'Para excluir'])->assertStatus(201);
        $t['client']->post('/captain/knowledge/assistants/'.$outro->json('id').'/scenarios', ['title' => 'Cliente pede andamento', 'instruction' => 'Consulte o processo e resuma o último andamento.'])->assertStatus(201);
        $t['client']->post('/captain/knowledge/assistants/'.$outro->json('id').'/responses', ['question' => 'Pergunta qualquer do escritório?', 'answer' => 'Resposta qualquer.'])->assertStatus(201);
        $t['client']->del('/captain/knowledge/assistants/'.$outro->json('id'))->assertStatus(204);
        $this->assertSame(0, CaptainResponse::admin()->where('assistantId', $outro->json('id'))->count());
    }

    public function test_cenarios_entram_nas_instrucoes_do_copilot_quando_ligados(): void
    {
        $this->enable();
        $t = $this->createTenantWithOwner();
        $assistantId = $t['client']->get('/captain/knowledge/assistants')->json('items.0.id');
        $t['client']->patch('/captain/knowledge/assistants/'.$assistantId, [
            'instructions' => 'Chame o cliente pelo primeiro nome.',
            'responseGuidelines' => ['Responda em até três parágrafos'],
            'guardrails' => ['Nunca prometa resultado'],
        ])->assertOk();
        $ligado = $t['client']->post('/captain/knowledge/assistants/'.$assistantId.'/scenarios', ['title' => 'Cliente pede andamento', 'instruction' => 'Consulte o processo e resuma o último andamento.'])->assertStatus(201);
        $desligado = $t['client']->post('/captain/knowledge/assistants/'.$assistantId.'/scenarios', ['title' => 'Cliente reclama de prazo', 'instruction' => 'Peça desculpas e encaminhe ao responsável.', 'enabled' => false])->assertStatus(201);
        $this->assertTrue($ligado->json('enabled'));
        $this->assertFalse($desligado->json('enabled'));

        // Com FAQ aprovada, a ferramenta da base aparece e as instruções do assistente entram no prompt.
        $t['client']->post('/captain/knowledge/assistants/'.$assistantId.'/responses', ['question' => 'Qual o horário de atendimento?', 'answer' => 'Das 9h às 18h.'])->assertStatus(201);
        $this->llm->script = [['text' => 'Pronto.']];
        $t['client']->post('/captain/copilot', ['message' => 'bom dia'])->assertOk();
        $system = $this->llm->calls[0]['system'];
        $this->assertContains('buscar_na_base', $this->llm->calls[0]['tools']);
        $this->assertStringContainsString('Chame o cliente pelo primeiro nome.', $system);
        $this->assertStringContainsString('Responda em até três parágrafos', $system);
        $this->assertStringContainsString('Nunca prometa resultado', $system);
        $this->assertStringContainsString('Cliente pede andamento', $system);
        $this->assertStringNotContainsString('Cliente reclama de prazo', $system, 'cenário desligado não entra no prompt');
    }

    /**
     * Em teste separado porque o Copilot guarda, dentro da requisição, se há base a consultar; o PHPUnit reaproveita a
     * instância do controller entre as requisições de um mesmo teste, e em produção cada requisição começa do zero.
     */
    /** Desde 10/12/2026, o que o escritório escreveu no assistente vale mesmo sem a base; a busca na base, não. */
    public function test_sem_faq_aprovada_o_copilot_segue_as_instrucoes_mas_nao_oferece_a_base(): void
    {
        $this->enable();
        $t = $this->createTenantWithOwner();
        $assistantId = $t['client']->get('/captain/knowledge/assistants')->json('items.0.id');
        $t['client']->patch('/captain/knowledge/assistants/'.$assistantId, [
            'instructions' => 'Chame o cliente pelo primeiro nome.',
        ])->assertOk();

        $this->llm->script = [['text' => 'Pronto.']];
        $t['client']->post('/captain/copilot', ['message' => 'bom dia'])->assertOk();
        $this->assertNotContains('buscar_na_base', $this->llm->calls[0]['tools']);
        $this->assertStringContainsString('Chame o cliente pelo primeiro nome.', $this->llm->calls[0]['system']);
        $this->assertStringNotContainsString('buscar_na_base', $this->llm->calls[0]['system']);
    }

    public function test_base_desligada_sai_do_chat_e_as_instrucoes_do_escritorio_ficam(): void
    {
        $this->enable();
        $t = $this->createTenantWithOwner();
        $assistantId = $t['client']->get('/captain/knowledge/assistants')->json('items.0.id');
        $t['client']->patch('/captain/knowledge/assistants/'.$assistantId, ['instructions' => 'Chame o cliente pelo primeiro nome.'])->assertOk();
        $t['client']->post('/captain/knowledge/assistants/'.$assistantId.'/responses', ['question' => 'Qual o horário de atendimento?', 'answer' => 'Das 9h às 18h.'])->assertStatus(201);
        $t['client']->put('/captain/account', ['features' => ['knowledge' => false]])->assertOk();

        $this->llm->script = [['tools' => [['buscar_na_base', ['pergunta' => 'qual o horário de atendimento']]], 'text' => 'Pronto.']];
        $t['client']->post('/captain/copilot', ['message' => 'qual o horário?'])->assertOk();
        $this->assertNotContains('buscar_na_base', $this->llm->calls[0]['tools']);
        $this->assertStringNotContainsString('buscar_na_base', $this->llm->calls[0]['system']);
        $this->assertStringContainsString('Chame o cliente pelo primeiro nome.', $this->llm->calls[0]['system']);
        // Nem se o modelo pedir a ferramenta mesmo assim.
        $this->assertStringNotContainsString('9h às 18h', (string) json_encode($this->llm->toolResults[0]['result'], JSON_UNESCAPED_UNICODE));
    }

    public function test_o_copilot_consulta_a_base_e_recebe_as_respostas_aprovadas(): void
    {
        $this->enable();
        $t = $this->createTenantWithOwner();
        $assistantId = $t['client']->get('/captain/knowledge/assistants')->json('items.0.id');
        $t['client']->post('/captain/knowledge/assistants/'.$assistantId.'/responses', [
            'question' => 'Como o cliente pede cópia integral do processo?',
            'answer' => 'Pelo e-mail copias@exemplo.adv.br, sem custo, com entrega em cinco dias úteis.',
        ])->assertStatus(201);

        $this->llm->script = [[
            'tools' => [['buscar_na_base', ['pergunta' => 'como o cliente pede cópia integral do processo']]],
            'text' => 'O cliente pede por e-mail.',
        ]];
        $t['client']->post('/captain/copilot', ['message' => 'como pedir cópia do processo?'])->assertOk();

        $call = $this->llm->toolResults[0];
        $this->assertSame('buscar_na_base', $call['name']);
        $this->assertTrue($call['result']['encontrado']);
        $this->assertStringContainsString('copias@exemplo.adv.br', $call['result']['respostas'][0]['resposta']);

        // Pergunta que a base não cobre devolve o aviso, não uma resposta de outro assunto.
        $this->llm->script = [[
            'tools' => [['buscar_na_base', ['pergunta' => 'qual a alíquota do imposto sobre heranças']]],
            'text' => 'Não encontrei.',
        ]];
        $t['client']->post('/captain/copilot', ['message' => 'alíquota de herança?'])->assertOk();
        $this->assertFalse($this->llm->toolResults[1]['result']['encontrado']);
    }

    public function test_a_base_de_um_escritorio_nao_aparece_para_outro(): void
    {
        $this->enable();
        $a = $this->createTenantWithOwner();
        $b = $this->createTenantWithOwner();
        $assistantA = $a['client']->get('/captain/knowledge/assistants')->json('items.0.id');
        $faq = $a['client']->post('/captain/knowledge/assistants/'.$assistantA.'/responses', ['question' => 'Qual o segredo do escritório A?', 'answer' => 'Isto é só do escritório A.'])->assertStatus(201);

        // O outro escritório tem o seu próprio assistente padrão, e nenhum dos registros do primeiro.
        $assistantB = $b['client']->get('/captain/knowledge/assistants')->json('items.0.id');
        $this->assertNotSame($assistantA, $assistantB);
        $b['client']->get('/captain/knowledge/assistants/'.$assistantA.'/responses')->assertStatus(404);
        $b['client']->patch('/captain/knowledge/responses/'.$faq->json('id'), ['answer' => 'invadido'])->assertStatus(404);
        $b['client']->del('/captain/knowledge/assistants/'.$assistantA)->assertStatus(404);
        $this->assertSame('Isto é só do escritório A.', CaptainResponse::admin()->find($faq->json('id'))->answer);

        // A busca do escritório B não alcança a FAQ do A, nem com a pergunta exata. Cada busca roda no contexto do
        // seu escritório, como numa requisição: é o RLS que precisa barrar, não a falta de contexto.
        $search = app(KnowledgeSearch::class);
        $pergunta = 'qual o segredo do escritório';
        $this->assertNotEmpty(Ctx::runAsTenant($a['tenant']->id, fn () => $search->search($assistantA, $pergunta)));
        $this->assertSame([], Ctx::runAsTenant($b['tenant']->id, fn () => $search->search($assistantA, $pergunta)));
        $this->assertSame([], Ctx::runAsTenant($b['tenant']->id, fn () => $search->search($assistantB, $pergunta)));
    }

    public function test_faq_sem_vetor_e_regravada_pelo_job_quando_o_servico_volta(): void
    {
        $this->enable();
        $t = $this->createTenantWithOwner();
        $assistantId = $t['client']->get('/captain/knowledge/assistants')->json('items.0.id');
        $faq = $t['client']->post('/captain/knowledge/assistants/'.$assistantId.'/responses', ['question' => 'Qual o horário de atendimento?', 'answer' => 'Das 9h às 18h.'])->assertStatus(201);

        // Simula a FAQ que ficou sem vetor porque o serviço de embeddings estava fora do ar.
        CaptainResponse::admin()->where('id', $faq->json('id'))->update(['embedding' => null]);
        $search = app(KnowledgeSearch::class);
        $this->assertSame([], $search->search($assistantId, 'qual o horário de atendimento'));

        $result = app(JobsService::class)->runNow(DocumentService::REEMBED_JOB, ['__tenantId' => $t['tenant']->id]);
        $this->assertSame(1, $result['gravados']);
        $this->assertNotEmpty($search->search($assistantId, 'qual o horário de atendimento'));
    }

    /** O horário da volta diária que relê as páginas: 4h23 em Brasília. */
    private function voltaDaMadrugada(): Carbon
    {
        return Carbon::now('America/Sao_Paulo')->setTime(4, 23)->utc();
    }

    private function sincronizar(JobsService $jobs, Carbon $volta): void
    {
        Carbon::setTestNow($volta);
        try {
            $jobs->runNow(DocumentService::SYNC_JOB);
        } finally {
            Carbon::setTestNow();
        }
    }

    public function test_pagina_acompanhada_e_relida_pelo_cron_e_a_de_uma_vez_nao(): void
    {
        $this->enable();
        $t = $this->createTenantWithOwner();
        $assistantId = $t['client']->get('/captain/knowledge/assistants')->json('items.0.id');
        $volta = $this->voltaDaMadrugada();

        $acompanhada = CaptainDocument::admin()->create([
            'tenantId' => $t['tenant']->id, 'assistantId' => $assistantId, 'title' => 'Página acompanhada',
            'kind' => 'URL', 'sourceUrl' => 'https://exemplo.adv.br/faq', 'syncEnabled' => true, 'status' => 'READY',
            'lastSyncAttemptedAt' => $volta->copy()->subDays(2),
        ]);
        $deUmaVez = CaptainDocument::admin()->create([
            'tenantId' => $t['tenant']->id, 'assistantId' => $assistantId, 'title' => 'Página de uma vez',
            'kind' => 'URL', 'sourceUrl' => 'https://exemplo.adv.br/sobre', 'syncEnabled' => false, 'status' => 'READY',
            'lastSyncAttemptedAt' => $volta->copy()->subDays(2),
        ]);
        $recemLida = CaptainDocument::admin()->create([
            'tenantId' => $t['tenant']->id, 'assistantId' => $assistantId, 'title' => 'Acompanhada e recém-lida',
            'kind' => 'URL', 'sourceUrl' => 'https://exemplo.adv.br/novidades', 'syncEnabled' => true, 'status' => 'READY',
            'lastSyncAttemptedAt' => $volta->copy()->subMinutes(10),
        ]);

        $jobs = app(JobsService::class);
        $this->sincronizar($jobs, $volta);

        // O cron é de toda a plataforma e o banco de testes guarda as páginas de outros cenários: o que se confere é
        // quais destas três entraram na fila.
        $enfileirados = [];
        foreach ($jobs->records() as $job) {
            if (($job['name'] ?? '') === DocumentService::JOB) {
                $enfileirados[] = $job['data']['documentId'] ?? null;
            }
        }
        $this->assertContains($acompanhada->id, $enfileirados, 'a página acompanhada e vencida entra na fila');
        $this->assertNotContains($deUmaVez->id, $enfileirados, 'a página de uma vez não é relida');
        $this->assertNotContains($recemLida->id, $enfileirados, 'a página lida há pouco espera a próxima volta');
        $this->assertSame('https://exemplo.adv.br/faq', $acompanhada->refresh()->sourceUrl);

        // Sem isto, cada execução deixaria mais três páginas vencidas no banco de testes e o lote do cron encheria.
        CaptainDocument::admin()->whereIn('id', [$acompanhada->id, $deUmaVez->id, $recemLida->id])->delete();
    }

    public function test_pagina_acompanhada_e_relida_todo_dia_e_nenhuma_fica_para_tras(): void
    {
        $this->enable();
        $t = $this->createTenantWithOwner();
        $assistantId = $t['client']->get('/captain/knowledge/assistants')->json('items.0.id');
        $desligada = $this->createTenantWithOwner();
        $assistantOff = $desligada['client']->get('/captain/knowledge/assistants')->json('items.0.id');
        $desligada['client']->put('/captain/account', ['features' => ['knowledge' => false]])->assertOk();
        $page = static fn (string $tenantId, string $assistant, array $data) => CaptainDocument::admin()->create($data + [
            'tenantId' => $tenantId, 'assistantId' => $assistant, 'title' => 'Página', 'kind' => 'URL', 'sourceUrl' => 'https://exemplo.adv.br/'.uniqid(), 'syncEnabled' => true, 'status' => 'READY',
        ])->id;
        // A volta das 4h23 enfileira; a leitura de cada página termina alguns minutos depois. No dia seguinte, faz
        // menos de 24 horas.
        $volta = $this->voltaDaMadrugada();
        $ontem = $volta->copy()->subDay()->addMinutes(4);
        $ids = [];
        for ($i = 0; $i < DocumentService::SYNC_BATCH + 5; $i++) {
            $ids[] = $page($t['tenant']->id, $assistantId, ['lastSyncAttemptedAt' => $ontem]);
        }
        // Leitura que ficou presa no meio (o servidor reiniciou): volta a ser lida no dia seguinte.
        $ids[] = $page($t['tenant']->id, $assistantId, ['lastSyncAttemptedAt' => $ontem, 'status' => 'PROCESSING']);
        // Página cadastrada, ou relida a pedido, na tarde ou na noite da véspera (22h em Brasília já é o dia seguinte em UTC).
        $ids[] = $page($t['tenant']->id, $assistantId, ['lastSyncAttemptedAt' => $volta->copy()->subDay()->setTimezone('America/Sao_Paulo')->setTime(14, 0)->utc()]);
        $ids[] = $page($t['tenant']->id, $assistantId, ['lastSyncAttemptedAt' => $volta->copy()->subDay()->setTimezone('America/Sao_Paulo')->setTime(22, 0)->utc()]);
        // Com a base desligada, a página não é relida (e não vira "Falhou").
        $off = $page($desligada['tenant']->id, $assistantOff, ['lastSyncAttemptedAt' => $ontem]);

        $jobs = app(JobsService::class);
        $this->sincronizar($jobs, $volta);
        CaptainDocument::admin()->whereIn('id', [...$ids, $off])->delete();

        $fila = array_values(array_filter($jobs->records(), static fn (array $j) => ($j['name'] ?? '') === DocumentService::JOB && in_array($j['data']['documentId'] ?? null, [...$ids, $off], true)));
        $this->assertEqualsCanonicalizing($ids, array_column(array_column($fila, 'data'), 'documentId'));
        // Todas no mesmo dia, em levas: não disparam de uma vez.
        $this->assertNotEmpty(array_filter($fila, static fn (array $j) => ($j['opts']['delay'] ?? 0) > 0));
    }

    public function test_com_o_uso_so_para_administradores_o_documento_e_lido_no_job(): void
    {
        $this->enable();
        $t = $this->createTenantWithOwner();
        $assistantId = $t['client']->get('/captain/knowledge/assistants')->json('items.0.id');
        $t['client']->put('/captain/account', ['members' => 'ADMINS'])->assertOk();
        $doc = $t['client']->post('/captain/knowledge/assistants/'.$assistantId.'/documents', ['kind' => 'TEXT', 'content' => 'As reuniões presenciais são de terça a quinta.'])->assertStatus(201);
        $this->scriptFaqs([['Quando há reunião presencial?', 'De terça a quinta.']]);

        // Como na fila: o contexto tem o escritório e nenhuma pessoa.
        $result = Ctx::asSystem(static fn () => Ctx::runAsTenant($t['tenant']->id, static fn () => app(JobsService::class)->runNow(DocumentService::JOB, ['documentId' => $doc->json('id')])));
        $this->assertSame('READY', $result['status']);

        // As outras funcionalidades seguem exigindo a pessoa.
        $lawyer = $this->addMember($t['tenant']->id, 'SUPERVISED_LAWYER');
        $lawyer['client']->post('/captain/copilot', ['message' => 'bom dia'])->assertStatus(403);
    }

    public function test_leitura_que_falha_diz_o_que_fazer_sem_detalhe_tecnico(): void
    {
        $this->enable();
        $t = $this->createTenantWithOwner();
        $assistantId = $t['client']->get('/captain/knowledge/assistants')->json('items.0.id');
        $doc = $t['client']->post('/captain/knowledge/assistants/'.$assistantId.'/documents', ['kind' => 'TEXT', 'content' => 'As reuniões presenciais são de terça a quinta.'])->assertStatus(201);
        $read = function () use ($doc, $t): string {
            try {
                app(JobsService::class)->runNow(DocumentService::JOB, ['documentId' => $doc->json('id'), 'force' => true, '__tenantId' => $t['tenant']->id]);
            } catch (\Throwable) {
                // O job falha; o que interessa é o recado na tela.
            }
            $d = CaptainDocument::admin()->find($doc->json('id'));
            $this->assertSame('FAILED', $d->status);

            return (string) $d->error;
        };
        $this->llm->script = [['throw' => ['UPSTREAM', 'Não foi possível falar com a Anthropic. Tente de novo.']]];
        $this->assertSame('O Assistente não conseguiu responder agora. Tente de novo.', $read());

        // Falha inesperada (aqui, um arquivo que sumiu do armazenamento).
        CaptainDocument::admin()->where('id', $doc->json('id'))->update(['kind' => 'UPLOAD', 'storageKey' => 'nao-existe']);
        $this->assertSame('Não foi possível ler o arquivo do documento. Envie-o de novo.', $read());

        Http::fake(['exemplo.adv.br/*' => static fn () => throw new ConnectionException('cURL error 28: Operation timed out')]);
        CaptainDocument::admin()->where('id', $doc->json('id'))->update(['kind' => 'URL', 'sourceUrl' => 'https://exemplo.adv.br/faq']);
        $this->assertDoesNotMatchRegularExpression('/cURL|HTTP|error/i', $read());
    }

    public function test_texto_longo_vai_ao_modelo_em_partes_e_a_pergunta_repetida_entra_uma_vez(): void
    {
        $this->enable();
        $t = $this->createTenantWithOwner();
        $assistantId = $t['client']->get('/captain/knowledge/assistants')->json('items.0.id');
        // Dois pedaços bem acima do teto de uma chamada, separados por parágrafo.
        $parte = str_repeat("Regra do escritório sobre atendimento ao cliente.\n\n", 400);
        $doc = $t['client']->post('/captain/knowledge/assistants/'.$assistantId.'/documents', [
            'kind' => 'TEXT', 'title' => 'Manual longo', 'content' => $parte.$parte,
        ])->assertStatus(201);
        $this->assertGreaterThan(FaqGenerator::CHARS_PER_PASS, mb_strlen(CaptainDocument::admin()->find($doc->json('id'))->content));

        $this->scriptFaqs([['Qual a regra de atendimento?', 'Atender sempre.'], ['Quem atende?', 'A secretaria.']]);
        $this->scriptFaqs([['Qual a regra de atendimento?', 'Atender sempre.'], ['Em quanto tempo?', 'Em 24 horas.']]);
        $this->scriptFaqs([['Nunca chamada', 'Não deveria ser usada.']]);
        app(JobsService::class)->runNow(DocumentService::JOB, ['documentId' => $doc->json('id'), '__tenantId' => $t['tenant']->id]);

        $questions = CaptainResponse::admin()->where('documentId', $doc->json('id'))->pluck('question')->all();
        $this->assertCount(3, $questions, 'a pergunta repetida entre as partes entra uma só vez');
        $this->assertContains('Em quanto tempo?', $questions);
        $this->assertNotContains('Nunca chamada', $questions);
        $this->assertCount(2, $this->llm->calls, 'o texto foi cortado em duas partes, então são duas chamadas');
        $this->assertStringContainsString('parte 1 de 2', $this->llm->calls[0]['messages'][0]['content']);
        $this->assertStringContainsString('parte 2 de 2', $this->llm->calls[1]['messages'][0]['content']);
    }

    public function test_pdf_vai_inteiro_ao_modelo_e_continua_enquanto_houver_documento(): void
    {
        $this->enable();
        $t = $this->createTenantWithOwner();
        $assistantId = $t['client']->get('/captain/knowledge/assistants')->json('items.0.id');
        $pdf = "%PDF-1.4\n% um PDF pequeno de teste\n";
        $doc = $t['client']->post('/captain/knowledge/assistants/'.$assistantId.'/documents', [
            'kind' => 'UPLOAD', 'title' => 'Cartilha', 'fileName' => 'cartilha.pdf', 'mimeType' => 'application/pdf', 'data' => base64_encode($pdf),
        ])->assertStatus(201);

        $this->scriptFaqs([['O que é a cartilha?', 'Um guia do escritório.']], hasMore: true);
        $this->scriptFaqs([['Para quem é a cartilha?', 'Para os clientes.']], hasMore: false);
        $this->scriptFaqs([['Nunca chamada', 'Não deveria ser usada.']]);
        $result = app(JobsService::class)->runNow(DocumentService::JOB, ['documentId' => $doc->json('id'), '__tenantId' => $t['tenant']->id]);
        $this->assertSame('READY', $result['status']);
        $this->assertSame(2, $result['faqs']);

        // O PDF foi como anexo, nas duas voltas, e o texto guardado continua vazio (o conteúdo não passa por nós).
        $this->assertCount(2, $this->llm->calls);
        foreach ($this->llm->calls as $call) {
            $this->assertSame('application/pdf', $call['messages'][0]['attachments'][0]['mime']);
            $this->assertSame($pdf, base64_decode($call['messages'][0]['attachments'][0]['data'], true));
        }
        $this->assertSame('', CaptainDocument::admin()->find($doc->json('id'))->content);
    }

    public function test_o_texto_de_uma_pagina_html_sai_sem_menu_script_nem_rodape(): void
    {
        $html = <<<'HTML'
            <html><head><title>FAQ</title><style>body{color:red}</style></head>
            <body>
              <nav><a href="/">Início</a> <a href="/contato">Contato</a></nav>
              <script>window.dataLayer = [];</script>
              <h1>Perguntas frequentes</h1>
              <p>A primeira consulta custa R$ 350,00.</p>
              <ul><li>Entrega em 5 dias úteis</li><li>Entrega em PDF</li></ul>
              <footer>© 2026 Escritório — todos os direitos reservados</footer>
            </body></html>
            HTML;
        $text = DocumentSource::htmlToText($html);

        $this->assertStringContainsString('Perguntas frequentes', $text);
        $this->assertStringContainsString('R$ 350,00', $text);
        $this->assertStringContainsString('Entrega em 5 dias úteis', $text);
        $this->assertStringNotContainsString('dataLayer', $text);
        $this->assertStringNotContainsString('color:red', $text);
        $this->assertStringNotContainsString('Contato', $text);
        $this->assertStringNotContainsString('todos os direitos reservados', $text);
        // Os itens da lista não ficam colados um no outro.
        $this->assertStringContainsString("Entrega em 5 dias úteis\nEntrega em PDF", $text);
    }

    public function test_resposta_do_modelo_fora_do_formato_nao_derruba_a_leitura(): void
    {
        // JSON embrulhado em cerca, com os nomes em inglês, é lido; texto que não é JSON não gera FAQ.
        $cercado = FaqGenerator::parse("```json\n{\"faqs\":[{\"question\":\"Qual o horário?\",\"answer\":\"Das 9h às 18h.\"}],\"hasMore\":true}\n```");
        $this->assertSame([['question' => 'Qual o horário?', 'answer' => 'Das 9h às 18h.']], $cercado['faqs']);
        $this->assertTrue($cercado['hasMore']);

        $this->assertSame(['faqs' => [], 'hasMore' => false, 'valid' => false], FaqGenerator::parse('Desculpe, não consegui.'));
        $this->assertSame(['faqs' => [], 'hasMore' => false, 'valid' => true], FaqGenerator::parse('{"faqs":[]}'));
        $this->assertFalse(FaqGenerator::parse('{"faqs":[{"q":"Qual o prazo?","a":"Cinco dias."}]}')['valid']);
        // Item sem pergunta ou sem resposta é descartado, e o resto da lista aproveitado.
        $parcial = FaqGenerator::parse('{"faqs":[{"pergunta":"","resposta":"x"},{"pergunta":"Vale?","resposta":""},{"pergunta":"Qual o prazo?","resposta":"Cinco dias."}]}');
        $this->assertSame([['question' => 'Qual o prazo?', 'answer' => 'Cinco dias.']], $parcial['faqs']);
    }
}
