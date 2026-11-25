<?php

namespace Tests\Feature;

use App\Core\Jobs\HandlerJob;
use App\Core\Jobs\JobsService;
use App\Core\Services\SettingsService;
use App\Core\Shared\Dates;
use App\Core\Support\Crypto;
use App\Models\AiAnalysis;
use App\Models\AuditLog;
use App\Models\Contact;
use App\Models\Document;
use App\Models\FeatureFlag;
use App\Models\Matter;
use App\Models\MatterParty;
use App\Models\Membership;
use App\Models\Movement;
use App\Models\Publication;
use App\Models\StakeholderRole;
use App\Models\Tenant;
use App\Models\User;
use App\Modules\AiAnalysis\AiAnalysisContext;
use App\Modules\AiAnalysis\AiAnalysisOpenAi;
use App\Modules\AiAnalysis\AiAnalysisRunner;
use App\Modules\AiAnalysis\AiAnalysisResults;
use App\Modules\AiAnalysis\AiAnalysisSettings;
use App\Modules\AiAnalysis\AiPrompts;
use App\Modules\AiAnalysis\CaseLawCitations;
use App\Modules\Publications\PublicationRules;
use App\Modules\Reviews\Ai\AnthropicService;
use App\Modules\Reviews\Ai\OpenAiException;
use App\Modules\Reviews\Ai\OpenAiService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Queue;
use RuntimeException;
use Tests\Feature\AiAnalysis\ScriptedRunner;
use Tests\Feature\Support\OfflineAnthropic;
use Tests\TestCase;
use Throwable;

/**
 * Análise com IA dos escritórios, fase 1 (docs/modulos/analise-ia.md). O modelo é sempre roteirizado
 * ({@see ScriptedRunner}) e a integração Anthropic não tem rede ({@see OfflineAnthropic}).
 */
class AiAnalysisTest extends TestCase
{
    private array $a;

    private array $b;

    protected function setUp(): void
    {
        parent::setUp();
        ScriptedRunner::reset();
        $this->app->instance(AnthropicService::class, new OfflineAnthropic);
        $this->app->bind(AiAnalysisRunner::class, ScriptedRunner::class);
        $this->a = $this->createTenantWithOwner();
        $this->b = $this->createTenantWithOwner();
    }

    protected function tearDown(): void
    {
        foreach ([$this->a, $this->b] as $t) {
            $this->allow($t['tenant']->id, null);
            $this->allow($t['tenant']->id, null, AiAnalysisSettings::OPENAI_FEATURE);
        }
        app(SettingsService::class)->remove(AiAnalysisSettings::SETTING);
        app(SettingsService::class)->remove(OpenAiService::SETTING);
        ScriptedRunner::reset();
        parent::tearDown();
    }

    /** Exceção do escritório na chave `aiAnalysis` ou em outra (as chaves globais nascem desligadas pela migração). */
    private function allow(string $tenantId, ?bool $enabled, string $key = 'aiAnalysis'): void
    {
        $flag = FeatureFlag::admin()->find($key);
        $overrides = is_array($flag?->tenantOverrides) ? $flag->tenantOverrides : [];
        if ($enabled === null) {
            unset($overrides[$tenantId]);
        } else {
            $overrides[$tenantId] = $enabled;
        }
        FeatureFlag::admin()->updateOrInsert(['key' => $key], ['enabledGlobal' => (bool) ($flag?->enabledGlobal ?? false), 'tenantOverrides' => json_encode($overrides ?: new \stdClass), 'updatedAt' => Carbon::now()]);
    }

    /** Análise ligada no Orvya, liberada e ligada no escritório. */
    private function ready(array $t, array $settings = []): void
    {
        app(SettingsService::class)->set(AiAnalysisSettings::SETTING, ['enabled' => true] + $settings);
        app(SettingsService::class)->invalidate(AiAnalysisSettings::SETTING);
        $this->allow($t['tenant']->id, true);
        Tenant::admin()->where('id', $t['tenant']->id)->update(['aiAnalysisEnabled' => true]);
    }

    /** Pede a análise e devolve a resposta e o job enfileirado (Queue::fake). @return array{0: array<string, mixed>, 1: ?HandlerJob} */
    private function request(array $t, string $kind, string $id, array $extra = []): array
    {
        Queue::fake();
        $r = $t['client']->post('/ai-analyses', ['kind' => $kind, 'id' => $id] + $extra);
        $this->assertSame(200, $r->status(), $r->getContent());
        $job = null;
        Queue::assertPushedOn(JobsService::AI_QUEUE, HandlerJob::class, function (HandlerJob $j) use (&$job) {
            return $j->jobName === AiAnalysisRunner::JOB && ($job = $j);
        });

        return [$r->json(), $job];
    }

    private function execute(HandlerJob $job, int $attempt = 0, int $max = 2): void
    {
        app(JobsService::class)->execute($job->jobId, $job->jobName, $job->data, $attempt, $max, []);
    }

    private function publication(array $t, array $data = []): Publication
    {
        return Publication::admin()->create($data + [
            'tenantId' => $t['tenant']->id,
            'source' => 'DJEN',
            'publishedAt' => Carbon::parse('2026-11-18T12:00:00-03:00'),
            'journal' => 'TJSP',
            'content' => '<p>Intime-se a parte autora para, no prazo de 15 dias, apresentar réplica à contestação.</p>',
            'cnjNumber' => '10000000020268260100',
            'status' => 'RECEIVED',
        ]);
    }

    private function matter(array $t, ?User $by = null): Matter
    {
        $u = ($by ?? $t['user'])->id;

        return Matter::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'Ação de cobrança '.self::uid(), 'actionType' => 'Procedimento comum cível', 'responsibleId' => $u, 'createdById' => $u]);
    }

    private static function publicationAnswer(array $overrides = []): array
    {
        return ScriptedRunner::json(array_replace([
            'resumo' => 'O juízo abriu prazo para a parte autora apresentar réplica à contestação.',
            'ato' => 'INTIMACAO',
            'atoDescricao' => 'Intimação para réplica',
            'providencia' => 'Apresentar réplica à contestação.',
            'prazo' => ['existe' => true, 'dias' => 15, 'contagem' => 'UTEIS', 'finalidade' => 'Réplica à contestação', 'fundamento' => 'no prazo de 15 dias'],
            'audiencia' => ['existe' => false, 'data' => '', 'hora' => '', 'tipo' => '', 'local' => ''],
            'urgencia' => 'MEDIA',
            'pontosDeAtencao' => ['Conferir se a contestação trouxe documentos novos.'],
            'confianca' => 'ALTA',
        ], $overrides));
    }

    public function test_nasce_desligada_em_tres_niveis(): void
    {
        $p = $this->publication($this->a);
        $me = $this->a['client']->get('/auth/me')->assertOk();
        $this->assertFalse($me->json('features.aiAnalysis'));
        $this->assertFalse($me->json('features.aiAnalysisSetup'));
        $this->a['client']->post('/ai-analyses', ['kind' => 'PUBLICATION', 'id' => $p->id])->assertStatus(403)->assertJsonPath('error.code', 'FEATURE_DISABLED');

        // Ligada no Orvya, mas sem a funcionalidade liberada: continua escondida.
        app(SettingsService::class)->set(AiAnalysisSettings::SETTING, ['enabled' => true]);
        app(SettingsService::class)->invalidate(AiAnalysisSettings::SETTING);
        $this->assertFalse($this->a['client']->get('/auth/me')->json('features.aiAnalysisSetup'));

        // Liberada: o administrador vê o interruptor, mas as telas só aparecem depois que ele liga.
        $this->allow($this->a['tenant']->id, true);
        $me = $this->a['client']->get('/auth/me');
        $this->assertTrue($me->json('features.aiAnalysisSetup'));
        $this->assertFalse($me->json('features.aiAnalysis'));
        $this->a['client']->post('/ai-analyses', ['kind' => 'PUBLICATION', 'id' => $p->id])->assertStatus(403)->assertJsonPath('error.code', 'AI_ANALYSIS_OFF');
        $this->assertSame(['offered' => true, 'enabled' => false, 'canManage' => true, 'providers' => ['Anthropic']], $this->a['client']->get('/office/ai-analysis')->json());

        $member = $this->addMember($this->a['tenant']->id, 'AUTONOMOUS_LAWYER');
        $member['client']->put('/office/ai-analysis', ['enabled' => true])->assertStatus(403);
        $this->a['client']->put('/office/ai-analysis', ['enabled' => true])->assertOk()->assertJsonPath('enabled', true);
        $this->assertTrue($this->a['client']->get('/auth/me')->json('features.aiAnalysis'));
        $this->assertTrue(AuditLog::admin()->where('tenantId', $this->a['tenant']->id)->where('action', 'office.aiAnalysis.update')->exists());

        // O outro escritório segue sem a funcionalidade.
        $this->assertFalse($this->b['client']->get('/auth/me')->json('features.aiAnalysisSetup'));
        $this->b['client']->put('/office/ai-analysis', ['enabled' => true])->assertStatus(403)->assertJsonPath('error.code', 'FEATURE_DISABLED');

        // Sem a chave da Anthropic, nada aparece (a assinatura do Claude Code não atende escritórios).
        $this->app->instance(AnthropicService::class, new OfflineAnthropic(key: null));
        $this->assertFalse($this->a['client']->get('/auth/me')->json('features.aiAnalysis'));
    }

    public function test_publicacao_com_prazo_calculado_no_codigo_e_reaproveitada_sem_mudanca(): void
    {
        $this->ready($this->a);
        $p = $this->publication($this->a);
        [$queued, $job] = $this->request($this->a, 'PUBLICATION', $p->id);
        $this->assertSame('QUEUED', $queued['status']);
        $this->assertNull($queued['result']);

        ScriptedRunner::$script = [self::publicationAnswer()];
        $this->execute($job);
        $done = $this->a['client']->get("/ai-analyses/{$queued['id']}")->assertOk()->json();
        $this->assertSame('DONE', $done['status']);
        $this->assertSame('Intimação', $done['result']['actLabel']);
        // O JSONB guarda as chaves em outra ordem: a comparação é pelo conteúdo.
        $deadline = $done['result']['deadline'];
        ksort($deadline);
        $this->assertSame(['basis' => 'no prazo de 15 dias', 'business' => true, 'days' => 15, 'purpose' => 'Réplica à contestação'], $deadline);

        // O vencimento é do código: disponibilização no DJEN, feriados do escritório e suspensão de fim de ano.
        $holidays = PublicationRules::holidaySet($this->a['tenant']->id, [2025, 2026, 2027]);
        $expected = Dates::toISODate(Dates::deadline(Dates::parseISODate('2026-11-18'), 15, $holidays, true, true, false)['due']);
        $this->assertSame([['type' => 'DEADLINE', 'title' => 'Réplica à contestação', 'dueDate' => $expected]], array_map(static fn ($s) => array_intersect_key($s, ['type' => 1, 'title' => 1, 'dueDate' => 1]), $done['result']['suggestions']));
        $this->assertStringStartsWith('Sugerido pela IA: prazo de 15 dias úteis', $done['result']['suggestions'][0]['reason']);
        $this->assertSame('AI', $done['result']['suggestions'][0]['source']);

        // O que foi para o modelo: o texto da publicação, o formato JSON, o Opus 5.5 com esforço baixo e nenhuma data
        // calculada.
        $params = ScriptedRunner::$params[0];
        $this->assertSame('claude-opus-5-5', $params['model']);
        $this->assertSame('low', $params['outputConfig']['effort']);
        $this->assertSame('json_schema', $params['outputConfig']['format']['type']);
        $this->assertStringContainsString('Tarefa: analisar uma publicação', $params['system'][0]['text']);
        $text = $params['messages'][0]['content'][0]['text'];
        $this->assertStringContainsString('apresentar réplica à contestação', $text);
        $this->assertStringContainsString('Diário ou tribunal: TJSP', $text);
        $this->assertStringNotContainsString($expected, $text);

        // Uso e custo gravados na análise.
        $row = AiAnalysis::admin()->find($queued['id']);
        $this->assertSame([3200, 900, 1800], [$row->inputTokens, $row->outputTokens, $row->cacheWriteTokens]);
        $this->assertGreaterThan(0, (float) $row->costUsd);
        $this->assertSame($this->a['user']->id, $row->requestedById);

        // Mesmo item sem mudança: a mesma análise, sem novo job; "Refazer" pede outra.
        Queue::fake();
        $this->assertSame($queued['id'], $this->a['client']->post('/ai-analyses', ['kind' => 'PUBLICATION', 'id' => $p->id])->assertOk()->json('id'));
        Queue::assertNothingPushed();
        [$again] = $this->request($this->a, 'PUBLICATION', $p->id, ['refresh' => true]);
        $this->assertNotSame($queued['id'], $again['id']);
        $this->assertSame($again['id'], $this->a['client']->get('/ai-analyses/latest?kind=PUBLICATION&id='.$p->id)->json('analysis.id'));

        // Avaliação de quem leu.
        $this->a['client']->put("/ai-analyses/{$queued['id']}/feedback", ['value' => 'UP'])->assertOk()->assertJsonPath('feedback', 'UP');
    }

    public function test_audiencia_sugerida_e_resposta_invalida(): void
    {
        $this->ready($this->a);
        $p = $this->publication($this->a, ['content' => '<p>Designo audiência de conciliação para 10/03/2027, às 14h30, por videoconferência.</p>']);
        [$queued, $job] = $this->request($this->a, 'PUBLICATION', $p->id);
        ScriptedRunner::$script = [self::publicationAnswer([
            'ato' => 'AUDIENCIA',
            'prazo' => ['existe' => false, 'dias' => 0, 'contagem' => 'UTEIS', 'finalidade' => '', 'fundamento' => ''],
            'audiencia' => ['existe' => true, 'data' => '2027-03-10', 'hora' => '14:30', 'tipo' => 'Audiência de conciliação', 'local' => 'Videoconferência'],
        ])];
        $this->execute($job);
        $result = $this->a['client']->get("/ai-analyses/{$queued['id']}")->json('result');
        $this->assertNull($result['deadline']);
        $this->assertSame([['type' => 'HEARING', 'title' => 'Audiência de conciliação', 'startAt' => '2027-03-10T17:30:00.000Z']], array_map(static fn ($s) => array_intersect_key($s, ['type' => 1, 'title' => 1, 'startAt' => 1]), $result['suggestions']));

        // Resposta fora do formato: a análise termina com o motivo, sem resultado.
        [$second, $job] = $this->request($this->a, 'PUBLICATION', $p->id, ['refresh' => true]);
        ScriptedRunner::$script = [ScriptedRunner::blocks([['text' => 'não é JSON']])];
        $this->execute($job);
        $failed = $this->a['client']->get("/ai-analyses/{$second['id']}")->json();
        $this->assertSame('FAILED', $failed['status']);
        $this->assertNull($failed['result']);
        $this->assertStringContainsString('formato inesperado', $failed['errorMessage']);
    }

    public function test_falha_da_api_tenta_de_novo_e_registra_o_motivo(): void
    {
        $this->ready($this->a);
        $p = $this->publication($this->a);
        [$queued, $job] = $this->request($this->a, 'PUBLICATION', $p->id);
        ScriptedRunner::$script = [new RuntimeException('429 rate_limit_error'), new RuntimeException('429 rate_limit_error')];
        try {
            $this->execute($job, 0);
            $this->fail('A primeira falha deveria voltar para a fila.');
        } catch (Throwable $e) {
            $this->assertStringContainsString('429', $e->getMessage());
        }
        $this->assertSame('RUNNING', AiAnalysis::admin()->find($queued['id'])->status);
        $this->execute($job, 1);
        $row = AiAnalysis::admin()->find($queued['id']);
        $this->assertSame('FAILED', $row->status);
        $this->assertSame('Limite de uso da API atingido. Tente de novo em instantes.', $row->errorMessage);
        // A falha não impede pedir de novo.
        [$retry] = $this->request($this->a, 'PUBLICATION', $p->id);
        $this->assertNotSame($queued['id'], $retry['id']);
    }

    public function test_documento_lido_com_citacoes_em_secoes(): void
    {
        $this->ready($this->a);
        $u = $this->a['user']->id;
        $doc = Document::admin()->create(['tenantId' => $this->a['tenant']->id, 'kind' => 'STANDARD', 'description' => 'Contrato de honorários', 'contentHtml' => '<p>CONTRATO DE HONORÁRIOS. Valor: R$ 5.000,00 na assinatura.</p>', 'responsibleId' => $u, 'createdById' => $u]);
        [$queued, $job] = $this->request($this->a, 'DOCUMENT', $doc->id);
        ScriptedRunner::$script = [ScriptedRunner::blocks([
            ['text' => "## Resumo\n"],
            ['text' => 'Contrato de honorários entre o escritório e o cliente.', 'citations' => [['type' => 'char_location', 'citedText' => 'CONTRATO DE HONORÁRIOS', 'startCharIndex' => 0, 'endCharIndex' => 22]]],
            ['text' => "\n\n## Valores\n- "],
            ['text' => 'R$ 5.000,00 na assinatura.', 'citations' => [['type' => 'char_location', 'citedText' => 'Valor: R$ 5.000,00 na assinatura.', 'startCharIndex' => 24, 'endCharIndex' => 58]]],
        ])];
        $this->execute($job);
        $result = $this->a['client']->get("/ai-analyses/{$queued['id']}")->json('result');
        $this->assertSame(['Resumo', 'Valores'], array_column($result['sections'], 'title'));
        $this->assertSame('CONTRATO DE HONORÁRIOS', $result['sections'][0]['parts'][0]['citations'][0]['quote']);
        $this->assertSame('- ', $result['sections'][1]['parts'][0]['text']);
        $this->assertSame(2, $result['citedParts']);

        // O documento vai como texto com citações ligadas, sem saída estruturada.
        $params = ScriptedRunner::$params[0];
        $block = $params['messages'][0]['content'][0];
        $this->assertSame(['document', 'text', ['enabled' => true]], [$block['type'], $block['source']['type'], $block['citations']]);
        $this->assertStringContainsString('CONTRATO DE HONORÁRIOS', $block['source']['data']);
        $this->assertArrayNotHasKey('format', $params['outputConfig']);

        // Link não é lido; o limite de páginas vem do dicionário do PDF.
        $link = Document::admin()->create(['tenantId' => $this->a['tenant']->id, 'kind' => 'LINK', 'description' => 'Link', 'url' => 'https://exemplo.com.br', 'responsibleId' => $u, 'createdById' => $u]);
        $this->a['client']->post('/ai-analyses', ['kind' => 'DOCUMENT', 'id' => $link->id])->assertStatus(422)->assertJsonPath('error.code', 'AI_DOCUMENT_FORMAT');
        $this->assertSame(12, AiAnalysisContext::pdfPages("%PDF-1.4\n1 0 obj << /Type /Pages /Kids [3 0 R] /Count 12 >> endobj"));
        $this->assertNull(AiAnalysisContext::pdfPages('%PDF-1.7 sem dicionário legível'));
    }

    public function test_resumo_do_processo_respeita_a_visibilidade(): void
    {
        $this->ready($this->a);
        $m = $this->matter($this->a);
        Movement::admin()->create(['tenantId' => $this->a['tenant']->id, 'matterId' => $m->id, 'source' => 'AUTOMATIC', 'occurredAt' => Carbon::parse('2026-10-01T12:00:00-03:00'), 'contentHtml' => '<p>Citação da parte ré.</p>']);
        [$queued, $job] = $this->request($this->a, 'MATTER_SUMMARY', $m->id);
        ScriptedRunner::$script = [ScriptedRunner::json([
            'resumo' => 'Ação de cobrança na fase de citação.', 'situacaoAtual' => 'A ré foi citada.',
            'linhaDoTempo' => [['data' => '2026-10-01', 'evento' => 'Citação da ré.'], ['data' => 'ontem', 'evento' => 'Data inválida vira nula.']],
            'proximosPassos' => ['Aguardar a contestação.'], 'pontosDeAtencao' => [],
        ])];
        $this->execute($job);
        $result = $this->a['client']->get("/ai-analyses/{$queued['id']}")->json('result');
        $this->assertSame([['date' => '2026-10-01', 'event' => 'Citação da ré.'], ['date' => null, 'event' => 'Data inválida vira nula.']], $result['timeline']);
        $this->assertStringContainsString('(tribunal) Citação da parte ré.', ScriptedRunner::$params[0]['messages'][0]['content'][0]['text']);

        // Andamento novo deixa o resumo desatualizado.
        Movement::admin()->create(['tenantId' => $this->a['tenant']->id, 'matterId' => $m->id, 'source' => 'MANUAL', 'occurredAt' => Carbon::now(), 'contentHtml' => '<p>Contestação juntada.</p>']);
        $this->assertTrue($this->a['client']->get('/ai-analyses/latest?kind=MATTER_SUMMARY&id='.$m->id)->json('analysis.stale'));

        // Processo privado de outra pessoa e item de outro escritório: não encontrados.
        Matter::admin()->where('id', $m->id)->update(['visibility' => 'PRIVATE']);
        $other = $this->addMember($this->a['tenant']->id, 'AUTONOMOUS_LAWYER');
        $other['client']->post('/ai-analyses', ['kind' => 'MATTER_SUMMARY', 'id' => $m->id])->assertStatus(404);
        $this->ready($this->b);
        $this->b['client']->get("/ai-analyses/{$queued['id']}")->assertStatus(404);
        $this->b['client']->post('/ai-analyses', ['kind' => 'MATTER_SUMMARY', 'id' => $m->id])->assertStatus(404);
    }

    public function test_explicacao_do_andamento_vai_ao_portal_so_quando_publicada(): void
    {
        $this->ready($this->a);
        $t = $this->a['tenant']->id;
        $u = $this->a['user']->id;
        $client = Contact::admin()->create(['tenantId' => $t, 'kind' => 'PERSON', 'name' => 'Cliente '.self::uid(), 'isClient' => true, 'createdById' => $u]);
        $m = $this->matter($this->a);
        MatterParty::admin()->create(['tenantId' => $t, 'matterId' => $m->id, 'contactId' => $client->id, 'isClient' => true]);
        $mv = Movement::admin()->create(['tenantId' => $t, 'matterId' => $m->id, 'source' => 'AUTOMATIC', 'occurredAt' => Carbon::now(), 'contentHtml' => '<p>Conclusos para sentença.</p>', 'shareWithClient' => false]);
        $pu = User::admin()->create(['email' => 'portal-'.self::uid().'@teste.local', 'name' => 'Cliente Portal', 'passwordHash' => password_hash(self::PASSWORD, PASSWORD_BCRYPT, ['cost' => 4]), 'passwordChangedAt' => Carbon::now()]);
        Membership::admin()->create(['tenantId' => $t, 'userId' => $pu->id, 'profile' => 'COLLABORATOR', 'status' => 'ACTIVE', 'isCustomerPortal' => true, 'contactId' => $client->id]);
        $portal = $this->clientFor($pu->id, $t, 'PORTAL');

        [$queued, $job] = $this->request($this->a, 'MOVEMENT_CLIENT', $mv->id);
        ScriptedRunner::$script = [ScriptedRunner::json(['texto' => 'O processo foi enviado ao juiz para a sentença.', 'observacaoInterna' => ''])];
        $this->execute($job);
        $done = $this->a['client']->get("/ai-analyses/{$queued['id']}")->json();
        $this->assertSame('O processo foi enviado ao juiz para a sentença.', $done['clientText']);
        $this->assertTrue($done['canPublish']);
        $this->assertNull($done['publishedAt']);
        // O andamento automático não foi compartilhado e a explicação não foi publicada: o cliente não vê nada.
        $this->assertCount(0, $portal->get("/portal/matters/{$m->id}")->json('movements'));
        $this->assertSame(0, $portal->get('/portal/matters')->json('0.sharedMovements'));

        // Quem não pode editar o processo não publica.
        $collaborator = $this->addMember($t, 'COLLABORATOR');
        $collaborator['client']->put("/ai-analyses/{$queued['id']}/client-text", ['text' => 'x', 'publish' => true])->assertStatus(403);

        $this->a['client']->put("/ai-analyses/{$queued['id']}/client-text", ['text' => ' Texto revisado pelo advogado. ', 'publish' => true])->assertOk()->assertJsonPath('clientText', 'Texto revisado pelo advogado.');
        $detail = $portal->get("/portal/matters/{$m->id}")->json('movements');
        $this->assertCount(1, $detail);
        $this->assertNull($detail[0]['contentHtml'], 'o texto do andamento não compartilhado não vai para o portal');
        $this->assertSame('Texto revisado pelo advogado.', $detail[0]['explanation']['text']);
        $this->assertSame(1, $portal->get('/portal/matters')->json('0.sharedMovements'));
        $this->assertTrue(AuditLog::admin()->where('tenantId', $t)->where('action', 'aiAnalysis.publish')->exists());

        $this->a['client']->del("/ai-analyses/{$queued['id']}/publication")->assertOk()->assertJsonPath('publishedAt', null);
        $this->assertCount(0, $portal->get("/portal/matters/{$m->id}")->json('movements'));
    }

    public function test_tetos_e_permissoes(): void
    {
        $this->ready($this->a, ['officeDailyBudgetUsd' => 0]);
        $p = $this->publication($this->a);
        $this->a['client']->post('/ai-analyses', ['kind' => 'PUBLICATION', 'id' => $p->id])->assertStatus(422)->assertJsonPath('error.code', 'AI_OFFICE_BUDGET');
        $this->ready($this->a, ['officeDailyBudgetUsd' => 2, 'dailyBudgetUsd' => 0]);
        $this->a['client']->post('/ai-analyses', ['kind' => 'PUBLICATION', 'id' => $p->id])->assertStatus(422)->assertJsonPath('error.code', 'AI_BUDGET');
        $this->ready($this->a);
        // Colaborador não vê publicações; tipo desconhecido é recusado.
        $this->addMember($this->a['tenant']->id, 'COLLABORATOR')['client']->post('/ai-analyses', ['kind' => 'PUBLICATION', 'id' => $p->id])->assertStatus(403);
        $this->a['client']->post('/ai-analyses', ['kind' => 'OUTRA', 'id' => $p->id])->assertStatus(422);
    }

    public function test_fila_propria_no_horizon(): void
    {
        $this->assertSame([JobsService::AI_QUEUE], config('horizon.defaults.ai.queue'));
        $this->assertArrayHasKey('redis:'.JobsService::AI_QUEUE, config('horizon.waits'));
        $this->assertContains(JobsService::AI_QUEUE, JobsService::QUEUES, 'a pausa da manutenção de banco cobre a fila da IA');
        $this->assertSame(JobsService::AI_QUEUE, app(JobsService::class)->queueFor(AiAnalysisRunner::JOB));
        $this->assertGreaterThan(AiAnalysisRunner::JOB_TIMEOUT, config('horizon.defaults.ai.timeout'));
        $this->assertGreaterThan(AiAnalysisRunner::LONG_JOB_TIMEOUT, config('horizon.defaults.ai.timeout'), 'a minuta e a revisão de peça cabem no prazo do supervisor');
        $this->assertGreaterThan(AiAnalysisRunner::CALL_TIMEOUT, AiAnalysisRunner::JOB_TIMEOUT);
        $this->assertGreaterThan(AiAnalysisRunner::LONG_CALL_TIMEOUT, AiAnalysisRunner::LONG_JOB_TIMEOUT);
    }

    public function test_super_admin_ajusta_modelos_tetos_e_liga_pela_lista(): void
    {
        $ops = $this->createSuperAdmin('SUPER_ADMIN', ['OPERATIONS']);
        $view = $ops['client']->get('/superadmin/ai-analysis')->assertOk()->json();
        $this->assertFalse($view['settings']['enabled']);
        $this->assertSame(['model' => 'claude-opus-5-5', 'effort' => 'low'], $view['settings']['tasks']['PUBLICATION']);
        $this->assertSame(['PUBLICATION', 'MATTER_SUMMARY', 'MOVEMENT_CLIENT', 'DOCUMENT', 'DRAFT', 'DOCUMENT_REVIEW', 'CASE_LAW'], array_column($view['tasks'], 'key'));
        $this->assertSame(['model' => 'claude-opus-5-5', 'effort' => 'high'], $view['settings']['tasks']['DRAFT']);

        $saved = $ops['client']->put('/superadmin/ai-analysis', ['tasks' => ['PUBLICATION' => ['model' => 'claude-haiku-5-5']], 'dailyBudgetUsd' => 5, 'maxDocumentPages' => 50])->assertOk()->json('settings');
        $this->assertSame(['model' => 'claude-haiku-5-5', 'effort' => 'low'], $saved['tasks']['PUBLICATION']);
        $this->assertSame([5.0, 50], [(float) $saved['dailyBudgetUsd'], $saved['maxDocumentPages']]);
        $ops['client']->put('/superadmin/ai-analysis', ['tasks' => ['PUBLICATION' => ['model' => 'gpt-qualquer']]])->assertStatus(422);
        $this->assertSame(['anthropic', 'openai'], array_column($view['providers'], 'id'));
        $this->assertSame('openai', collect($view['models'])->firstWhere('id', 'gpt-6.2-sol')['provider']);
        $this->assertSame([], $view['status']['warnings']);
        $ops['client']->put('/superadmin/integrations/ai-offices/enabled', ['enabled' => true])->assertOk()->assertJsonPath('settings.enabled', true);
        $this->assertTrue(AuditLog::admin()->where('action', 'aiAnalysis.settings.update')->exists());

        $item = collect($ops['client']->get('/superadmin/integrations/overview')->json('items'))->firstWhere('key', 'ai-offices');
        $this->assertSame(['active', 'Ligada'], [$item['state'], $item['stateLabel']]);
        $this->assertSame(['enabled' => true], $item['toggle']);

        $this->createSuperAdmin('SUPER_ADMIN', ['CLIENTS'])['client']->get('/superadmin/ai-analysis')->assertStatus(403);
        $this->a['client']->get('/superadmin/ai-analysis')->assertStatus(404);
    }

    /** Integração OpenAI ligada e com chave de API (sem rede: as chamadas são roteirizadas). */
    private function openAiReady(): void
    {
        app(SettingsService::class)->set(OpenAiService::SETTING, ['enabled' => true, 'apiKeyEnc' => Crypto::encrypt('sk-proj-teste-'.self::uid().'-0123456789'), 'apiKeyLast4' => '6789']);
    }

    /** Resposta da Responses API com um texto (e anotações) e o uso, no formato da OpenAI. @param  list<array<string, mixed>>  $extra */
    private static function openAiResponse(string $text, array $annotations = [], array $extra = []): array
    {
        return AiAnalysisOpenAi::result(['status' => 'completed', 'output' => [
            ...$extra,
            ['type' => 'message', 'role' => 'assistant', 'content' => [['type' => 'output_text', 'text' => $text, 'annotations' => $annotations]]],
        ], 'usage' => ['input_tokens' => 4000, 'input_tokens_details' => ['cached_tokens' => 1000], 'output_tokens' => 800]]);
    }

    public function test_tarefa_com_modelo_da_openai_so_atende_o_escritorio_liberado(): void
    {
        $ops = $this->createSuperAdmin('SUPER_ADMIN', ['OPERATIONS']);
        $ops['client']->put('/superadmin/ai-analysis', ['tasks' => ['PUBLICATION' => ['model' => 'gpt-6.1-terra', 'effort' => 'low']]])->assertOk()
            ->assertJsonPath('settings.tasks.PUBLICATION', ['model' => 'gpt-6.1-terra', 'effort' => 'low']);
        $status = $ops['client']->get('/superadmin/ai-analysis')->json('status');
        $this->assertSame(['PUBLICATION'], $status['openai']['tasks']);
        $this->assertSame('none', $status['openai']['feature']);
        $this->assertNotSame([], $status['warnings'], 'avisa que a tarefa usa o Claude até liberar');
        $this->assertTrue($status['ready'], 'a OpenAI não liberada não impede a análise');

        // Sem a funcionalidade nem a integração: o pedido segue pelo Claude Opus 5.5, sem erro e sem dados à OpenAI.
        $this->ready($this->a, ['tasks' => ['PUBLICATION' => ['model' => 'gpt-6.1-terra', 'effort' => 'low']]]);
        $p = $this->publication($this->a);
        [$queued] = $this->request($this->a, 'PUBLICATION', $p->id);
        $this->assertSame('claude-opus-5-5', AiAnalysis::admin()->find($queued['id'])->model);
        $this->assertSame(['Anthropic'], $this->a['client']->get('/office/ai-analysis')->json('providers'));

        // Liberada para o escritório, mas a integração está sem chave: continua pelo Claude.
        $this->allow($this->a['tenant']->id, true, AiAnalysisSettings::OPENAI_FEATURE);
        $pB = $this->publication($this->a, ['content' => '<p>Intime-se a parte autora para emendar a inicial em 15 dias.</p>']);
        [$again] = $this->request($this->a, 'PUBLICATION', $pB->id);
        $this->assertSame('claude-opus-5-5', AiAnalysis::admin()->find($again['id'])->model);

        // Liberada e com a integração pronta: a tarefa vai pela Responses API, no mesmo contrato da Anthropic.
        $this->openAiReady();
        $this->assertSame(['Anthropic', 'OpenAI'], $this->a['client']->get('/office/ai-analysis')->json('providers'));
        $this->assertSame(['Anthropic'], app(AiAnalysisSettings::class)->providersFor($this->b['tenant']->id), 'o outro escritório não foi liberado');
        $p2 = $this->publication($this->a, ['content' => '<p>Intime-se a parte autora para, no prazo de 15 dias, apresentar réplica.</p>']);
        [$queued, $job] = $this->request($this->a, 'PUBLICATION', $p2->id);
        $this->assertSame(['gpt-6.1-terra', 'GPT-6.1 Terra'], [$queued['model'], $queued['modelLabel']]);
        $answer = self::publicationAnswer();
        ScriptedRunner::$script = [self::openAiResponse($answer['text'])];
        $this->execute($job);
        $row = AiAnalysis::admin()->find($queued['id']);
        $this->assertSame('DONE', $row->status, (string) $row->errorMessage);
        $this->assertSame('ALTA', $row->result['confidence']);
        $this->assertSame([3000, 800, 1000, 0], [$row->inputTokens, $row->outputTokens, $row->cacheReadTokens, $row->cacheWriteTokens]);
        // GPT-6.1 Terra: US$ 1 por milhão de entrada, US$ 0,05 no cache e US$ 5 na saída.
        $this->assertEqualsWithDelta(0.00705, (float) $row->costUsd, 0.000001);
        $params = ScriptedRunner::$params[0];
        $this->assertSame('gpt-6.1-terra', $params['model']);
        $this->assertSame(AiPrompts::system('PUBLICATION'), $params['instructions']);
        $this->assertSame(['effort' => 'low'], $params['reasoning']);
        $this->assertFalse($params['store']);
        $this->assertSame(['json_schema', true], [$params['text']['format']['type'], $params['text']['format']['strict']]);
        $this->assertSame('input_text', $params['input'][0]['content'][0]['type']);
        $this->assertStringContainsString('réplica', $params['input'][0]['content'][0]['text']);
        $this->assertArrayNotHasKey('messages', $params);

        // A falha da OpenAI volta para a fila, e a nova tentativa vai pelo Claude: o escritório recebe a análise.
        $p3 = $this->publication($this->a, ['content' => '<p>Intime-se a parte ré para contrarrazões em 15 dias.</p>']);
        [$queued, $job] = $this->request($this->a, 'PUBLICATION', $p3->id);
        ScriptedRunner::$script = [new OpenAiException('Rate limit', 429), $answer];
        try {
            $this->execute($job, 0);
            $this->fail('A primeira falha deveria voltar para a fila.');
        } catch (Throwable $e) {
            $this->assertStringContainsString('Rate limit', $e->getMessage());
        }
        $this->execute($job, 1);
        $row = AiAnalysis::admin()->find($queued['id']);
        $this->assertSame(['DONE', 'claude-opus-5-5', 'low'], [$row->status, $row->model, $row->effort], (string) $row->errorMessage);
        $this->assertSame('claude-opus-5-5', ScriptedRunner::$params[2]['model']);
        $this->assertArrayHasKey('messages', ScriptedRunner::$params[2]);

        // Desligada a integração depois do pedido: a análise roda pelo Claude.
        $p4 = $this->publication($this->a, ['content' => '<p>Intime-se para manifestação em 5 dias.</p>']);
        [$queued, $job] = $this->request($this->a, 'PUBLICATION', $p4->id);
        $this->assertSame('gpt-6.1-terra', AiAnalysis::admin()->find($queued['id'])->model);
        app(SettingsService::class)->set(OpenAiService::SETTING, ['enabled' => false] + app(SettingsService::class)->get(OpenAiService::SETTING));
        ScriptedRunner::$script = [$answer];
        $this->execute($job);
        $this->assertSame(['DONE', 'claude-opus-5-5'], [AiAnalysis::admin()->find($queued['id'])->status, AiAnalysis::admin()->find($queued['id'])->model]);
    }

    public function test_openai_documento_jurisprudencia_e_citacoes_de_url(): void
    {
        // PDF como arquivo (com o título antes) e documento em texto entre marcas.
        $content = AiAnalysisOpenAi::content([
            ['type' => 'document', 'source' => ['type' => 'base64', 'mediaType' => 'application/pdf', 'data' => 'JVBERi0='], 'title' => 'Petição "inicial".pdf', 'citations' => ['enabled' => true]],
            ['type' => 'document', 'source' => ['type' => 'text', 'mediaType' => 'text/plain', 'data' => 'CONTRATO'], 'title' => 'Contrato'],
            ['type' => 'text', 'text' => 'Leia o documento.'],
        ]);
        $this->assertSame(['input_text', 'input_file', 'input_text', 'input_text'], array_column($content, 'type'));
        $this->assertSame(['Petição inicial.pdf', 'data:application/pdf;base64,JVBERi0='], [$content[1]['filename'], $content[1]['file_data']]);
        $this->assertSame("<documento titulo=\"Contrato\">\nCONTRATO\n</documento>", $content[2]['text']);

        // Leitura de documento: sem citações de documento na OpenAI, as instruções pedem o trecho e a página no texto.
        $doc = new AiAnalysis(['kind' => 'DOCUMENT', 'model' => 'gpt-6.2-sol', 'effort' => 'medium']);
        $params = AiAnalysisOpenAi::params($doc, ['content' => [['type' => 'text', 'text' => 'x']], 'meta' => []]);
        $this->assertStringContainsString(AiPrompts::QUOTES_WITHOUT_CITATIONS, $params['instructions']);
        $this->assertArrayNotHasKey('text', $params, 'a leitura responde em texto, sem saída estruturada');

        // Jurisprudência: busca na web só nos domínios oficiais, com o teto de buscas.
        $case = new AiAnalysis(['kind' => 'CASE_LAW', 'model' => 'gpt-6.2-sol', 'effort' => 'medium']);
        $params = AiAnalysisOpenAi::params($case, ['content' => [['type' => 'text', 'text' => 'x']], 'meta' => []]);
        $this->assertSame([['type' => 'web_search', 'filters' => ['allowed_domains' => ['jus.br', 'planalto.gov.br']]]], $params['tools']);
        $this->assertSame(AiPrompts::CASE_LAW_MAX_SEARCHES, $params['max_tool_calls']);

        // A marca da citação sai do texto e a fonte fica na frase anterior; as buscas entram no uso.
        $text = "## Resposta\nO STJ fixou que a suspensão começa automaticamente. ([stj.jus.br](https://scon.stj.jus.br/1))\n## Julgados encontrados\n- REsp 1.340.553/RS.";
        $mark = '([stj.jus.br](https://scon.stj.jus.br/1))';
        $start = mb_strpos($text, $mark);
        $res = self::openAiResponse($text, [['type' => 'url_citation', 'start_index' => $start, 'end_index' => $start + mb_strlen($mark), 'url' => 'https://scon.stj.jus.br/1', 'title' => 'REsp 1.340.553/RS']], [
            ['type' => 'web_search_call', 'status' => 'completed', 'action' => ['type' => 'search', 'query' => 'prescrição intercorrente']],
            ['type' => 'web_search_call', 'status' => 'completed', 'action' => ['type' => 'search', 'query' => 'tema 566']],
        ]);
        $this->assertSame(2, $res['usage']['webSearch']);
        $this->assertSame('end_turn', $res['stop']);
        $this->assertSame("## Resposta\n", $res['blocks'][0]['text']);
        $this->assertSame('O STJ fixou que a suspensão começa automaticamente.', $res['blocks'][1]['text']);
        $this->assertSame(['type' => 'url_citation', 'citedText' => 'O STJ fixou que a suspensão começa automaticamente.', 'url' => 'https://scon.stj.jus.br/1', 'title' => 'REsp 1.340.553/RS'], $res['blocks'][1]['citations'][0]);
        $this->assertStringNotContainsString('](https://', implode('', array_column($res['blocks'], 'text')));
        $result = app(AiAnalysisResults::class)->parse($case, $res, ['notes' => []]);
        $this->assertSame(['Resposta', 'Julgados encontrados'], array_column($result['sections'], 'title'));
        $this->assertSame([['url' => 'https://scon.stj.jus.br/1', 'title' => 'REsp 1.340.553/RS']], $result['sources']);
        $this->assertSame(2, $result['searches']);

        // Resposta cortada e recusa viram os mesmos motivos da Anthropic.
        $this->assertSame('max_tokens', AiAnalysisOpenAi::result(['status' => 'incomplete', 'incomplete_details' => ['reason' => 'max_output_tokens'], 'output' => []])['stop']);
        $this->assertSame('refusal', AiAnalysisOpenAi::result(['status' => 'completed', 'output' => [['type' => 'message', 'content' => [['type' => 'refusal', 'refusal' => 'não']]]]])['stop']);
    }

    /** Processo com o cliente como parte (polo ativo) e uma parte contrária, direto no banco. */
    private function matterWithClient(array $t, array $client = [], array $matter = []): array
    {
        $tenantId = $t['tenant']->id;
        $u = $t['user']->id;
        $contact = Contact::admin()->create($client + ['tenantId' => $tenantId, 'kind' => 'PERSON', 'name' => 'Cliente '.self::uid(), 'isClient' => true, 'createdById' => $u]);
        $m = Matter::admin()->create($matter + ['tenantId' => $tenantId, 'type' => 'LAWSUIT', 'title' => 'Cobrança '.self::uid(), 'actionType' => 'Procedimento comum cível', 'cnjNumber' => '10000000020268260100', 'responsibleId' => $u, 'createdById' => $u]);
        MatterParty::admin()->create(['tenantId' => $tenantId, 'matterId' => $m->id, 'contactId' => $contact->id, 'isClient' => true, 'pole' => 'ACTIVE']);

        return [$m, $contact];
    }

    public function test_minuta_do_processo_salva_como_documento(): void
    {
        $this->ready($this->a);
        [$m] = $this->matterWithClient($this->a);
        $u = $this->a['user']->id;
        $doc = Document::admin()->create(['tenantId' => $this->a['tenant']->id, 'kind' => 'STANDARD', 'description' => 'Contestação do réu', 'contentHtml' => '<p>O réu nega a dívida.</p>', 'matterId' => $m->id, 'responsibleId' => $u, 'createdById' => $u]);
        $this->a['client']->post('/ai-analyses', ['kind' => 'DRAFT', 'id' => $m->id])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'options.type');
        [$queued, $job] = $this->request($this->a, 'DRAFT', $m->id, ['options' => ['type' => 'REPLICA', 'instructions' => 'Rebater a negativa da dívida com os boletos.', 'documentIds' => [$doc->id]]]);
        $this->assertSame(AiAnalysisRunner::LONG_JOB_TIMEOUT, $job->timeout, 'a minuta tem o prazo longo da fila da IA');
        ScriptedRunner::$script = [ScriptedRunner::json([
            'titulo' => 'Réplica à contestação',
            'secoes' => [
                ['titulo' => '', 'paragrafos' => ['EXCELENTÍSSIMO SENHOR DOUTOR JUIZ DE DIREITO']],
                ['titulo' => 'Dos fatos', 'paragrafos' => ['A dívida está provada pelos boletos <anexos>. [inserir precedente: prova da dívida por boletos]', 'Como decidiu a Súmula 7 do STJ, o reexame de provas não cabe.']],
            ],
            'pendencias' => ['Juntar os boletos.'],
            'observacoes' => 'Conferir o prazo da réplica.',
        ])];
        $this->execute($job);
        $result = $this->a['client']->get("/ai-analyses/{$queued['id']}")->assertOk()->json('result');
        $this->assertSame('Réplica à contestação', $result['title']);
        $this->assertStringStartsWith('<h1>Réplica à contestação</h1>', $result['html']);
        $this->assertStringContainsString('boletos &lt;anexos&gt;', $result['html'], 'o texto do modelo é escapado');
        $this->assertSame(['Juntar os boletos.', '[inserir precedente: prova da dívida por boletos]'], $result['pending']);
        $flags = array_map(static function (array $f) {
            ksort($f);

            return $f;
        }, $result['flags']);
        $this->assertSame([['court' => 'STJ', 'kind' => 'SUMULA', 'searchUrl' => 'https://scon.stj.jus.br/SCON/pesquisar.jsp?livre=S%C3%BAmula%207%20do%20STJ', 'text' => 'Súmula 7 do STJ']], $flags);

        $params = ScriptedRunner::$params[0];
        $this->assertSame([48000, 'high'], [$params['maxTokens'], $params['outputConfig']['effort']]);
        $this->assertSame('document', $params['messages'][0]['content'][0]['type']);
        $this->assertArrayNotHasKey('citations', $params['messages'][0]['content'][0], 'os documentos da minuta vão sem citações, junto com a saída estruturada');
        $ask = $params['messages'][0]['content'][1]['text'];
        $this->assertStringContainsString('Tipo de documento: Réplica', $ask);
        $this->assertStringContainsString('Rebater a negativa da dívida com os boletos.', $ask);

        $saved = $this->a['client']->post("/ai-analyses/{$queued['id']}/document")->assertOk()->json();
        $document = Document::admin()->find($saved['document']['id']);
        $this->assertSame(['STANDARD', $m->id, false], [$document->kind, $document->matterId, $document->shareWithClient]);
        $this->assertStringStartsWith('Minuta com IA: Réplica', $document->description);
        $this->assertSame($document->id, $saved['analysis']['result']['savedDocumentId']);
        $this->assertSame($document->id, $this->a['client']->post("/ai-analyses/{$queued['id']}/document")->json('document.id'), 'salvar de novo devolve o mesmo documento');
        $this->assertTrue(AuditLog::admin()->where('tenantId', $this->a['tenant']->id)->where('action', 'aiAnalysis.draftSaved')->exists());
    }

    public function test_revisao_de_peca_com_o_processo_e_citacoes(): void
    {
        $this->ready($this->a);
        [$m] = $this->matterWithClient($this->a);
        $u = $this->a['user']->id;
        $doc = Document::admin()->create(['tenantId' => $this->a['tenant']->id, 'kind' => 'STANDARD', 'description' => 'Petição inicial', 'contentHtml' => '<p>Valor da causa: R$ 10.000,00. Conforme o REsp 1.234.567/SP.</p>', 'matterId' => $m->id, 'responsibleId' => $u, 'createdById' => $u]);
        [$queued, $job] = $this->request($this->a, 'DOCUMENT_REVIEW', $doc->id);
        ScriptedRunner::$script = [ScriptedRunner::blocks([
            ['text' => "## Pontos a corrigir\n- "],
            ['text' => 'O valor da causa não bate com o cadastro.', 'citations' => [['type' => 'char_location', 'citedText' => 'Valor da causa: R$ 10.000,00.', 'startCharIndex' => 0, 'endCharIndex' => 29]]],
            ['text' => "\n## Citações a conferir\n- Conferir o REsp 1.234.567/SP no inteiro teor."],
        ])];
        $this->execute($job);
        $result = $this->a['client']->get("/ai-analyses/{$queued['id']}")->json('result');
        $this->assertSame(['Pontos a corrigir', 'Citações a conferir'], array_column($result['sections'], 'title'));
        $this->assertSame('REsp 1.234.567/SP', $result['flags'][0]['text']);
        $this->assertSame('STJ', $result['flags'][0]['court']);
        $ask = ScriptedRunner::$params[0]['messages'][0]['content'][1]['text'];
        $this->assertStringContainsString('Revise o documento "Petição inicial"', $ask);
        $this->assertStringContainsString('<processo>', $ask, 'a revisão confere datas, valores e partes com o processo');
        $this->assertSame(['enabled' => true], ScriptedRunner::$params[0]['messages'][0]['content'][0]['citations']);
    }

    public function test_jurisprudencia_so_em_sites_oficiais_com_fonte(): void
    {
        $this->ready($this->a);
        [$m, $client] = $this->matterWithClient($this->a);
        $this->a['client']->post('/ai-analyses', ['kind' => 'CASE_LAW', 'id' => $m->id, 'options' => ['question' => 'curta']])->assertStatus(422);
        [$queued, $job] = $this->request($this->a, 'CASE_LAW', $m->id, ['options' => ['question' => 'Prescrição intercorrente na execução fiscal no STJ']]);
        $cite = ['type' => 'web_search_result_location', 'citedText' => 'O prazo de um ano de suspensão inicia-se automaticamente.', 'url' => 'https://scon.stj.jus.br/SCON/acordao/1', 'title' => 'REsp 1.340.553/RS'];
        ScriptedRunner::$script = [
            ScriptedRunner::blocks([['text' => "## Resposta\n"]], ['webSearch' => 2], 'pause_turn'),
            ScriptedRunner::blocks([['text' => 'O STJ fixou que a suspensão começa automaticamente.', 'citations' => [$cite]], ['text' => "\n## Julgados encontrados\n- REsp 1.340.553/RS."]], ['webSearch' => 1]),
        ];
        $this->execute($job);
        $row = AiAnalysis::admin()->find($queued['id']);
        $this->assertSame('DONE', $row->status, (string) $row->errorMessage);
        $result = $row->result;
        $this->assertSame([['url' => 'https://scon.stj.jus.br/SCON/acordao/1', 'title' => 'REsp 1.340.553/RS']], $result['sources']);
        $this->assertSame(3, $result['searches']);
        $this->assertSame('https://scon.stj.jus.br/SCON/acordao/1', $result['sections'][0]['parts'][0]['citations'][0]['url']);

        // Busca restrita aos domínios oficiais e sem dados do cliente na mensagem.
        $params = ScriptedRunner::$params[0];
        $this->assertSame([['type' => 'web_search_20260209', 'name' => 'web_search', 'maxUses' => 5, 'allowedDomains' => ['jus.br', 'planalto.gov.br']]], $params['tools']);
        $text = $params['messages'][0]['content'][0]['text'];
        $this->assertStringContainsString('Prescrição intercorrente', $text);
        $this->assertStringNotContainsString($client->name, $text);
        $this->assertStringNotContainsString($m->title, $text);
        $this->assertStringNotContainsString('1000000-00.2026', $text);
        // A continuação reenviou o que veio antes da pausa.
        $this->assertSame('assistant', ScriptedRunner::$params[1]['messages'][1]['role']);
        // Custo com as buscas (US$ 0,01 cada).
        $this->assertGreaterThanOrEqual(0.03, (float) $row->costUsd);
    }

    public function test_segredo_de_justica_e_cliente_sem_ia_bloqueiam_a_analise(): void
    {
        $this->ready($this->a);
        $t = $this->a['tenant']->id;
        $u = $this->a['user']->id;
        // Segredo de justiça: o pedido é recusado e a tela recebe o motivo no lugar do botão.
        [$secret] = $this->matterWithClient($this->a, [], ['judicialSecrecy' => true]);
        $this->a['client']->post('/ai-analyses', ['kind' => 'MATTER_SUMMARY', 'id' => $secret->id])->assertStatus(422)->assertJsonPath('error.code', 'AI_BLOCKED');
        $this->assertStringContainsString('segredo de justiça', (string) $this->a['client']->get('/ai-analyses/latest?kind=MATTER_SUMMARY&id='.$secret->id)->json('blockedReason'));
        $p = $this->publication($this->a, ['matterId' => $secret->id]);
        $this->a['client']->post('/ai-analyses', ['kind' => 'PUBLICATION', 'id' => $p->id])->assertStatus(422)->assertJsonPath('error.code', 'AI_BLOCKED');

        // Cliente que pediu para não usar IA: o processo e os documentos dele ficam de fora.
        [$m, $client] = $this->matterWithClient($this->a, ['aiOptOut' => true]);
        $this->a['client']->post('/ai-analyses', ['kind' => 'DRAFT', 'id' => $m->id, 'options' => ['type' => 'MANIFESTACAO']])->assertStatus(422)->assertJsonPath('error.code', 'AI_BLOCKED');
        $doc = Document::admin()->create(['tenantId' => $t, 'kind' => 'STANDARD', 'description' => 'Contrato', 'contentHtml' => '<p>Contrato</p>', 'contactId' => $client->id, 'responsibleId' => $u, 'createdById' => $u]);
        $this->a['client']->post('/ai-analyses', ['kind' => 'DOCUMENT', 'id' => $doc->id])->assertStatus(422)->assertJsonPath('error.code', 'AI_BLOCKED');

        // Marcado depois do pedido: o job confere de novo e termina com o motivo.
        [$open] = $this->matterWithClient($this->a);
        [$queued, $job] = $this->request($this->a, 'MATTER_SUMMARY', $open->id);
        Matter::admin()->where('id', $open->id)->update(['judicialSecrecy' => true]);
        $this->execute($job);
        $row = AiAnalysis::admin()->find($queued['id']);
        $this->assertSame('FAILED', $row->status);
        $this->assertStringContainsString('segredo de justiça', (string) $row->errorMessage);
        $this->assertSame([], ScriptedRunner::$params, 'nada foi enviado ao modelo');
    }

    public function test_cadastros_gravam_o_bloqueio(): void
    {
        $client = $this->a['client']->post('/contacts', ['kind' => 'PERSON', 'name' => 'Cliente sem IA '.self::uid(), 'isClient' => true, 'aiOptOut' => true])->assertStatus(201)->json();
        $this->assertTrue((bool) Contact::admin()->find($client['id'])->aiOptOut);
        $tenantId = $this->a['tenant']->id;
        $autor = StakeholderRole::admin()->create(['tenantId' => $tenantId, 'name' => 'Autor '.self::uid()]);
        $reu = StakeholderRole::admin()->create(['tenantId' => $tenantId, 'name' => 'Réu '.self::uid(), 'oppositeId' => $autor->id]);
        $autor->update(['oppositeId' => $reu->id]);
        $r = $this->a['client']->post('/matters', [
            'type' => 'LAWSUIT',
            'title' => 'Sigiloso '.self::uid(),
            'parties' => [['contactId' => $client['id'], 'roleId' => $autor->id, 'isClient' => true, 'isMainClient' => true], ['contactName' => 'Réu '.self::uid(), 'roleId' => $reu->id, 'isClient' => false]],
            'instance' => 'FIRST',
            'responsibleId' => $this->a['user']->id,
            'judicialSecrecy' => true,
        ]);
        $this->assertSame(201, $r->status(), $r->getContent());
        $this->assertTrue($this->a['client']->get('/matters/'.$r->json('id'))->json('judicialSecrecy'));
        // Sem o campo, o processo nasce sem a marcação.
        $plain = $this->a['client']->post('/matters', [
            'type' => 'LAWSUIT',
            'title' => 'Comum '.self::uid(),
            'parties' => [['contactId' => $client['id'], 'roleId' => $autor->id, 'isClient' => true, 'isMainClient' => true], ['contactName' => 'Réu '.self::uid(), 'roleId' => $reu->id, 'isClient' => false]],
            'instance' => 'FIRST',
            'responsibleId' => $this->a['user']->id,
        ])->assertStatus(201);
        $this->assertFalse($this->a['client']->get('/matters/'.$plain->json('id'))->json('judicialSecrecy'));
    }

    public function test_citacoes_de_jurisprudencia_para_conferir(): void
    {
        $found = CaseLawCitations::find('Aplica-se a Súmula Vinculante 10 e a Súmula nº 297 do TST; ver o Tema 1.184 do STJ, o AgInt no AREsp 2.345.678/SP, o RE 574.706 e o processo 0001234-56.2020.8.26.0100. Súmula 7 do STJ. Súmula 7 do STJ.');
        $byText = array_column($found, null, 'text');
        $this->assertSame(['SUMULA_VINCULANTE', 'STF'], [$byText['Súmula Vinculante 10']['kind'], $byText['Súmula Vinculante 10']['court']]);
        $this->assertSame('TST', $byText['Súmula nº 297 do TST']['court']);
        $this->assertSame('https://jurisprudencia.tst.jus.br/', $byText['Súmula nº 297 do TST']['searchUrl']);
        $this->assertSame(['TEMA', 'STJ'], [$byText['Tema 1.184 do STJ']['kind'], $byText['Tema 1.184 do STJ']['court']]);
        $this->assertSame('STJ', $byText['AgInt no AREsp 2.345.678/SP']['court']);
        $this->assertSame('STF', $byText['RE 574.706']['court']);
        $this->assertStringStartsWith('https://jurisprudencia.stf.jus.br/pages/search?base=acordaos&queryString=RE%20574.706', (string) $byText['RE 574.706']['searchUrl']);
        $this->assertSame(['PROCESSO', null], [$byText['0001234-56.2020.8.26.0100']['kind'], $byText['0001234-56.2020.8.26.0100']['court']]);
        $this->assertCount(1, array_filter($found, static fn ($f) => $f['text'] === 'Súmula 7 do STJ'), 'a mesma citação aparece uma vez');
        $this->assertSame([], CaseLawCitations::find('Texto sem citação de jurisprudência, com 7 itens e o artigo 1.234.'));
    }
}
