<?php

namespace Tests\Feature\Reviews;

use App\Core\Services\SettingsService;
use App\Core\Support\Crypto;
use App\Models\AuditLog;
use App\Models\ModuleReview;
use App\Modules\Reviews\Ai\AnthropicService;
use App\Modules\Reviews\Ai\OpenAiService;
use App\Modules\Reviews\Review\ModuleReviewService;
use App\Modules\Reviews\Tasks\ExecutorStatus;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\Cache;
use Tests\TestCase;

/** API das revisões: catálogo real do Orvya, pré-requisitos, uma revisão por vez, intervalo, cancelamento e acesso. */
class ReviewsApiTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        ModuleReview::admin()->whereIn('status', ['QUEUED', 'RUNNING'])->update(['status' => 'ERROR', 'finishedAt' => now()]);
        app(SettingsService::class)->set(AnthropicService::SETTING, ['enabled' => true, 'mode' => 'api', 'model' => 'claude-opus-5-5', 'effort' => 'medium', 'apiKeyEnc' => Crypto::encrypt('sk-ant-teste-'.self::uid()), 'apiKeyLast4' => 'abcd']);
        Cache::put(ExecutorStatus::KEY, ['claudeCli' => null, 'workspace' => ['isRepo' => true, 'branch' => 'main', 'problem' => null], 'checks' => ['available' => true, 'checkedAt' => now()->toIso8601String()], 'at' => now()->toIso8601String()], 60);
    }

    protected function tearDown(): void
    {
        Cache::forget(ExecutorStatus::KEY);
        app(SettingsService::class)->remove(AnthropicService::SETTING);
        app(SettingsService::class)->remove(OpenAiService::SETTING);
        ModuleReview::admin()->whereIn('status', ['QUEUED', 'RUNNING'])->update(['status' => 'ERROR', 'finishedAt' => now()]);
        parent::tearDown();
    }

    public function test_catalogo_traz_os_modulos_e_integracoes_reais_sem_o_proprio_mecanismo(): void
    {
        $sa = $this->createSuperAdmin();
        $r = $sa['client']->get('/superadmin/reviews/catalog');
        $this->assertSame(200, $r->status(), $r->getContent());
        $keys = array_column($r->json('targets'), 'key');
        foreach (['acesso', 'processos', 'rotina', 'financeiro', 'calculos', 'monitoramento', 'planos', 'superadmin', 'integration.asaas', 'integration.office-charges', 'integration.smtp', 'integration.storage', 'integration.google', 'integration.courts', 'integration.indices'] as $key) {
            $this->assertContains($key, $keys);
        }
        $this->assertNotContains('integration.anthropic', $keys);
        $this->assertNotContains('integration.github', $keys);
        foreach (['assinatura', 'whatsapp', 'intimacao', 'envelopes'] as $removed) {
            $this->assertEmpty(array_filter($keys, fn ($k) => str_contains($k, $removed)));
        }
        $this->assertSame([], $r->json('blockers'));
        $this->assertSame('alto', $r->json('settings.effort'));
        $this->assertStringStartsWith('docs/modulos/revisoes/', $r->json('targets.0.docPath'));
    }

    public function test_fila_unica_intervalo_minimo_e_cancelamento(): void
    {
        $sa = $this->createSuperAdmin();
        $start = $sa['client']->post('/superadmin/reviews', ['key' => 'processos']);
        $this->assertSame(201, $start->status(), $start->getContent());
        $this->assertSame('QUEUED', $start->json('status'));
        $this->assertSame('high', $start->json('effort'));
        $this->assertSame(409, $sa['client']->post('/superadmin/reviews', ['key' => 'rotina'])->status());
        $this->assertSame(404, $sa['client']->post('/superadmin/reviews', ['key' => 'integration.anthropic'])->status());
        $this->assertTrue(AuditLog::admin()->where('action', 'review.start')->where('entityId', $start->json('id'))->exists());

        // O índice único parcial impede duas revisões ativas mesmo fora da aplicação.
        try {
            ModuleReview::admin()->create(['targetKey' => 'rotina', 'status' => 'QUEUED']);
            $this->fail('O banco deveria recusar a segunda revisão ativa.');
        } catch (QueryException $e) {
            $this->assertSame('23505', $e->errorInfo[0]);
        }

        // Na fila, o cancelamento é imediato.
        $cancel = $sa['client']->post("/superadmin/reviews/{$start->json('id')}/cancel");
        $this->assertSame(200, $cancel->status(), $cancel->getContent());
        $this->assertSame('CANCELED', $cancel->json('status'));
        $this->assertSame(422, $sa['client']->post("/superadmin/reviews/{$start->json('id')}/cancel")->status());

        // Íntegra há pouco, o mesmo alvo espera o intervalo; não íntegra, erro e cancelamento não bloqueiam (continua já).
        ModuleReview::admin()->create(['targetKey' => 'contatos', 'status' => 'INTEGRO', 'startedAt' => now()->subMinutes(20), 'finishedAt' => now()->subMinutes(10)]);
        $cooldown = $sa['client']->post('/superadmin/reviews', ['key' => 'contatos']);
        $this->assertSame(422, $cooldown->status());
        $this->assertSame('REVIEW_COOLDOWN', $cooldown->json('error.code'));
        ModuleReview::admin()->create(['targetKey' => 'rotina', 'status' => 'NAO_INTEGRO', 'startedAt' => now()->subMinutes(20), 'finishedAt' => now()->subMinutes(10)]);
        $continue = $sa['client']->post('/superadmin/reviews', ['key' => 'rotina']);
        $this->assertSame(201, $continue->status(), $continue->getContent());
        $this->assertSame('CANCELED', $sa['client']->post("/superadmin/reviews/{$continue->json('id')}/cancel")->json('status'));
        $again = $sa['client']->post('/superadmin/reviews', ['key' => 'processos']);
        $this->assertSame(201, $again->status(), $again->getContent());

        // Em andamento, o cancelamento é pedido ao executor.
        $claimed = app(ModuleReviewService::class)->claimNext();
        $this->assertSame($again->json('id'), $claimed->id);
        $this->assertSame('RUNNING', $claimed->status);
        $this->assertNull(app(ModuleReviewService::class)->claimNext());
        $running = $sa['client']->post("/superadmin/reviews/{$claimed->id}/cancel");
        $this->assertSame('RUNNING', $running->json('status'));
        $this->assertTrue($running->json('cancelRequested'));

        $list = $sa['client']->get('/superadmin/reviews?target=processos');
        $this->assertSame(200, $list->status());
        $this->assertGreaterThanOrEqual(2, $list->json('total'));
    }

    public function test_modal_escolhe_a_ia_o_modelo_e_a_forca_e_a_revisao_guarda_a_escolha(): void
    {
        // Sem o intervalo mínimo: outros cenários podem ter acabado de revisar os mesmos alvos.
        config(['reviews.cooldown_minutes' => 0]);
        $sa = $this->createSuperAdmin();
        $catalog = $sa['client']->get('/superadmin/reviews/catalog');
        $providers = collect($catalog->json('providers'))->keyBy('id');
        $this->assertSame(['openai', 'codex', 'api', 'claude_code'], $providers->keys()->all(), 'na ordem do modal: ChatGPT, Codex CLI, Anthropic e Claude Code');
        $this->assertSame([false, false, true, false], $providers->pluck('available')->values()->all());
        $this->assertStringContainsString('Integrações › OpenAI', $providers['openai']['reason']);
        $this->assertStringContainsString('Conecte a assinatura do ChatGPT', $providers['codex']['reason']);
        $this->assertSame('api', $catalog->json('defaultProvider'));
        $this->assertSame(['claude-opus-5-5', 'high'], [$providers['api']['defaultModel'], $providers['api']['defaultEffort']]);
        $this->assertSame(['low', 'medium', 'high', 'xhigh', 'max'], array_column($catalog->json('efforts'), 'id'));

        // A IA escolhida precisa estar pronta; o modelo, ser dela; a força, aceita pelo modelo.
        $unavailable = $sa['client']->post('/superadmin/reviews', ['key' => 'processos', 'provider' => 'openai', 'model' => 'gpt-6.2-sol', 'effort' => 'high']);
        $this->assertSame([422, 'REVIEW_PROVIDER_UNAVAILABLE'], [$unavailable->status(), $unavailable->json('error.code')]);
        $this->assertStringStartsWith('ChatGPT: ', $unavailable->json('error.message'));
        $this->assertSame('model', $sa['client']->post('/superadmin/reviews', ['key' => 'processos', 'provider' => 'api', 'model' => 'gpt-6.2-sol', 'effort' => 'high'])->json('error.details.fieldErrors.0.path'));
        $this->assertSame(422, $sa['client']->post('/superadmin/reviews', ['key' => 'processos', 'provider' => 'api', 'model' => 'claude-opus-5-5', 'effort' => 'turbo'])->status());

        // Com a OpenAI ligada e a chave salva, o ChatGPT fica pronto e a revisão guarda a escolha.
        app(SettingsService::class)->set(OpenAiService::SETTING, ['enabled' => true, 'apiKeyEnc' => Crypto::encrypt('sk-proj-teste-'.self::uid().'-0123456789'), 'apiKeyLast4' => '6789']);
        $this->assertTrue(collect($sa['client']->get('/superadmin/reviews/catalog')->json('providers'))->firstWhere('id', 'openai')['available']);
        $start = $sa['client']->post('/superadmin/reviews', ['key' => 'processos', 'provider' => 'openai', 'model' => 'gpt-6.2-astra', 'effort' => 'xhigh']);
        $this->assertSame(201, $start->status(), $start->getContent());
        $this->assertSame(['openai', 'gpt-6.2-astra', 'xhigh', 'ChatGPT (API da OpenAI)'], [$start->json('mode'), $start->json('model'), $start->json('effort'), $start->json('modeLabel')]);
        $this->assertStringContainsString('com ChatGPT (API da OpenAI), gpt-6.2-astra e força muito alto', (string) ModuleReview::admin()->find($start->json('id'))->log);
        $this->assertSame('openai', AuditLog::admin()->where('action', 'review.start')->where('entityId', $start->json('id'))->firstOrFail()->after['mode']);
        $this->assertSame('CANCELED', $sa['client']->post("/superadmin/reviews/{$start->json('id')}/cancel")->json('status'));
        // A última IA usada vem marcada na próxima vez.
        $this->assertSame('openai', $sa['client']->get('/superadmin/reviews/catalog')->json('defaultProvider'));

        // Codex CLI: com o ChatGPT conectado e o Codex no executor.
        app(OpenAiService::class)->saveCodexAuth(OpenAiIntegrationApiTest::auth(), null);
        $this->assertStringContainsString('não tem o Codex CLI instalado', collect($sa['client']->get('/superadmin/reviews/catalog')->json('providers'))->firstWhere('id', 'codex')['reason']);
        Cache::put(ExecutorStatus::KEY, ['claudeCli' => null, 'codexCli' => 'codex-cli 0.171.0', 'workspace' => ['isRepo' => true, 'branch' => 'main', 'problem' => null], 'checks' => ['available' => true, 'checkedAt' => now()->toIso8601String()], 'at' => now()->toIso8601String()], 60);
        $codex = $sa['client']->post('/superadmin/reviews', ['key' => 'financeiro', 'provider' => 'codex', 'model' => 'gpt-6-luna', 'effort' => 'max']);
        $this->assertSame(201, $codex->status(), $codex->getContent());
        $this->assertSame(['codex', 'gpt-6-luna', 'max'], [$codex->json('mode'), $codex->json('model'), $codex->json('effort')]);
    }

    public function test_pre_requisitos_bloqueiam_e_revisao_sem_sinal_vira_erro(): void
    {
        $sa = $this->createSuperAdmin();
        Cache::forget(ExecutorStatus::KEY);
        $r = $sa['client']->post('/superadmin/reviews', ['key' => 'processos']);
        $this->assertSame(422, $r->status());
        $this->assertSame('REVIEW_BLOCKED', $r->json('error.code'));
        $this->assertStringContainsString('executor de revisões não está em execução', $r->json('error.message'));

        app(SettingsService::class)->set(AnthropicService::SETTING, ['enabled' => false, 'mode' => 'api', 'apiKeyEnc' => Crypto::encrypt('sk-ant-x'), 'apiKeyLast4' => 'x']);
        $blockers = $sa['client']->get('/superadmin/reviews/catalog')->json('blockers');
        $this->assertTrue(collect($blockers)->contains(fn ($b) => str_contains($b, 'desligada')));

        $stale = ModuleReview::admin()->create(['targetKey' => 'processos', 'status' => 'RUNNING', 'startedAt' => now()->subHours(2), 'heartbeatAt' => now()->subHour()]);
        $detail = $sa['client']->get("/superadmin/reviews/{$stale->id}");
        $this->assertSame('ERROR', $detail->json('status'));
        $this->assertStringContainsString('parou de responder', $detail->json('summary'));
    }

    public function test_revisao_interrompida_pelo_executor_volta_para_a_fila_e_continua(): void
    {
        $svc = app(ModuleReviewService::class);
        $startedAt = now()->subMinutes(40)->startOfSecond();
        $review = ModuleReview::admin()->create(['targetKey' => 'processos', 'status' => 'RUNNING', 'startedAt' => $startedAt, 'heartbeatAt' => now()->subMinutes(10), 'usage' => ['input' => 10, 'output' => 1, 'cacheRead' => 0, 'cacheWrite' => 0, 'turns' => 3]]);

        $this->assertTrue($svc->requeue($review->id, 'O executor de revisões reiniciou durante a revisão.'));
        $queued = ModuleReview::admin()->find($review->id);
        $this->assertSame('QUEUED', $queued->status);
        $this->assertNull($queued->finishedAt);
        $this->assertSame(1, $queued->usage['resumes']);
        $this->assertSame(3, $queued->usage['turns']);
        $this->assertStringContainsString('voltou para a fila e continua de onde parou (retomada 1 de '.ModuleReviewService::MAX_RESUMES.')', (string) $queued->log);
        // A retomada mantém o início e, com ele, o prazo.
        $claimed = $svc->claimNext();
        $this->assertSame($review->id, $claimed->id);
        $this->assertSame('RUNNING', $claimed->status);
        $this->assertEquals($startedAt, $claimed->startedAt);
        // Só revisão em andamento volta para a fila.
        $this->assertFalse($svc->requeue('inexistente', 'x'));

        // Depois do limite de retomadas, encerra como erro, com as alterações preservadas.
        ModuleReview::admin()->whereKey($review->id)->update(['usage' => json_encode(['turns' => 3, 'resumes' => ModuleReviewService::MAX_RESUMES])]);
        $this->assertTrue($svc->requeue($review->id, 'O processo da revisão terminou inesperadamente (código 255).'));
        $failed = ModuleReview::admin()->find($review->id);
        $this->assertSame('ERROR', $failed->status);
        $this->assertStringContainsString('retomada '.ModuleReviewService::MAX_RESUMES.' vezes', (string) $failed->summary);

        // Com o cancelamento pedido, a interrupção conclui o cancelamento.
        $canceling = ModuleReview::admin()->create(['targetKey' => 'rotina', 'status' => 'RUNNING', 'startedAt' => now(), 'heartbeatAt' => now(), 'cancelRequested' => true]);
        $this->assertTrue($svc->requeue($canceling->id, 'O executor de revisões foi encerrado durante a revisão.'));
        $this->assertSame('CANCELED', ModuleReview::admin()->find($canceling->id)->status);

        // Fora do prazo, também não volta.
        $late = ModuleReview::admin()->create(['targetKey' => 'rotina', 'status' => 'RUNNING', 'startedAt' => now()->subMinutes((int) config('reviews.max_minutes') + 5), 'heartbeatAt' => now()]);
        $this->assertTrue($svc->requeue($late->id, 'O executor de revisões reiniciou durante a revisão.'));
        $this->assertSame('ERROR', ModuleReview::admin()->find($late->id)->status);
    }

    public function test_diff_e_detalhe_vem_do_registro_da_revisao(): void
    {
        $sa = $this->createSuperAdmin();
        $review = ModuleReview::admin()->create(['targetKey' => 'processos', 'status' => 'NAO_INTEGRO', 'startedAt' => now()->subHours(3), 'finishedAt' => now()->subHours(2), 'changedFiles' => [['path' => 'backend/app/X.php', 'status' => 'modified', 'diff' => "-a\n+b"]], 'checks' => ['backend-tests' => ['ok' => false, 'seconds' => 3, 'output' => 'FAILURES']], 'findings' => [['title' => 'x', 'severity' => 'alta', 'file' => null, 'fixed' => false, 'detail' => '']]]);
        $d = $sa['client']->get("/superadmin/reviews/{$review->id}");
        $this->assertSame(['backend/app/X.php'], $d->json('changedFiles'));
        $this->assertSame([['key' => 'backend-tests', 'label' => 'Testes do backend (PHPUnit com PostgreSQL, RLS, Redis e MinIO de teste)', 'ok' => false]], $d->json('checks'));
        $this->assertArrayNotHasKey('output', $d->json('checks.0'));
        $this->assertSame("-a\n+b", $sa['client']->get("/superadmin/reviews/{$review->id}/diff?path=backend/app/X.php")->json('diff'));
        $this->assertSame(404, $sa['client']->get("/superadmin/reviews/{$review->id}/diff?path=.env")->status());
    }

    public function test_acesso_por_area_e_permissao(): void
    {
        $support = $this->createSuperAdmin('SUPPORT', ['OPERATIONS']);
        $this->assertSame(200, $support['client']->get('/superadmin/reviews/catalog')->status());
        $this->assertSame(403, $support['client']->post('/superadmin/reviews', ['key' => 'processos'])->status());
        $clients = $this->createSuperAdmin('SUPER_ADMIN', ['CLIENTS']);
        $this->assertSame(403, $clients['client']->get('/superadmin/reviews/catalog')->status());
        $tenant = $this->createTenantWithOwner();
        $this->assertSame(404, $tenant['client']->get('/superadmin/reviews/catalog')->status());
    }
}
