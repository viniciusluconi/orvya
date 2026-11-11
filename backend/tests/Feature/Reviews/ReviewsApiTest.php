<?php

namespace Tests\Feature\Reviews;

use App\Core\Services\SettingsService;
use App\Core\Support\Crypto;
use App\Models\AuditLog;
use App\Models\ModuleReview;
use App\Modules\Reviews\Ai\AnthropicService;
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

        // Concluída há pouco, o mesmo alvo espera o intervalo; erro e cancelamento não bloqueiam.
        ModuleReview::admin()->create(['targetKey' => 'contatos', 'status' => 'INTEGRO', 'startedAt' => now()->subMinutes(20), 'finishedAt' => now()->subMinutes(10)]);
        $cooldown = $sa['client']->post('/superadmin/reviews', ['key' => 'contatos']);
        $this->assertSame(422, $cooldown->status());
        $this->assertSame('REVIEW_COOLDOWN', $cooldown->json('error.code'));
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
