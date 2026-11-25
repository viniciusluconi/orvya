<?php

namespace Tests\Feature;

use App\Core\Jobs\HandlerJob;
use App\Core\Jobs\JobsService;
use App\Core\Services\SettingsService;
use App\Models\AiAnalysis;
use App\Models\AiCreditBucket;
use App\Models\AiCreditMovement;
use App\Models\AuditLog;
use App\Models\Document;
use App\Models\FeatureFlag;
use App\Models\Matter;
use App\Models\PlatformInvoice;
use App\Models\Publication;
use App\Modules\AiAnalysis\AiAnalysisRunner;
use App\Modules\AiAnalysis\AiAnalysisSettings;
use App\Modules\AiAnalysis\Credits\AiCreditsService;
use App\Modules\AiAnalysis\Credits\AiCreditsSettings;
use App\Modules\Reviews\Ai\AnthropicService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Queue;
use RuntimeException;
use Tests\Feature\AiAnalysis\ScriptedRunner;
use Tests\Feature\Support\OfflineAnthropic;
use Tests\TestCase;
use Throwable;

require_once __DIR__.'/PlanosFixtures.php';

/**
 * Créditos da análise com IA (docs/modulos/creditos-ia.md): chave desligada, avaliação, franquia do mês, débito e
 * devolução, adicional por página, pacote pago, vencido e estornado, e a concessão do Super Admin. O modelo é sempre
 * roteirizado ({@see ScriptedRunner}) e o Asaas fica no modo simulado.
 */
class AiCreditsTest extends TestCase
{
    use PlanosFixtures;

    /** @var list<string> */
    private array $tenants = [];

    protected function setUp(): void
    {
        parent::setUp();
        ScriptedRunner::reset();
        $this->app->instance(AnthropicService::class, new OfflineAnthropic);
        $this->app->bind(AiAnalysisRunner::class, ScriptedRunner::class);
    }

    protected function tearDown(): void
    {
        foreach ($this->tenants as $id) {
            $this->flag('aiAnalysis', $id, null);
            $this->flag('aiCredits', $id, null);
        }
        app(SettingsService::class)->remove(AiAnalysisSettings::SETTING);
        app(SettingsService::class)->remove(AiCreditsSettings::SETTING);
        app(SettingsService::class)->invalidate(AiAnalysisSettings::SETTING, AiCreditsSettings::SETTING);
        ScriptedRunner::reset();
        parent::tearDown();
    }

    /** Exceção do escritório numa chave de funcionalidade (as duas nascem desligadas pela migração). */
    private function flag(string $key, string $tenantId, ?bool $enabled): void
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

    /**
     * Escritório do plano Profissional com a análise pronta e ligada e, com $credits, a cobrança por créditos.
     *
     * @param  array<string, mixed>  $creditSettings
     * @return array<string, mixed>
     */
    private function office(string $status = 'TRIAL', bool $credits = true, array $creditSettings = []): array
    {
        $t = $this->escritorio('PROFISSIONAL');
        if ($status === 'TRIAL') {
            $this->tenantRow($t)->update(['status' => 'TRIAL', 'trialEndsAt' => Carbon::now()->addDays(10)]);
            $this->sub($t)->update(['status' => 'TRIAL', 'isComplimentary' => false]);
        } else {
            $this->tenantRow($t)->update(['status' => 'ACTIVE', 'trialEndsAt' => null]);
            $this->sub($t)->update(['status' => 'ACTIVE']);
        }
        $this->tenantRow($t)->update(['aiAnalysisEnabled' => true, 'document' => '52998224725']);
        app(SettingsService::class)->set(AiAnalysisSettings::SETTING, ['enabled' => true]);
        if ($creditSettings !== []) {
            app(SettingsService::class)->set(AiCreditsSettings::SETTING, $creditSettings);
        }
        app(SettingsService::class)->invalidate(AiAnalysisSettings::SETTING, AiCreditsSettings::SETTING);
        $this->tenants[] = $t['tenant']->id;
        $this->flag('aiAnalysis', $t['tenant']->id, true);
        $this->flag('aiCredits', $t['tenant']->id, $credits);

        return $t;
    }

    private function publication(array $t): Publication
    {
        return Publication::admin()->create([
            'tenantId' => $t['tenant']->id,
            'source' => 'DJEN',
            'publishedAt' => Carbon::parse('2026-11-18T12:00:00-03:00'),
            'journal' => 'TJSP',
            'content' => '<p>Intime-se a parte autora para, no prazo de 15 dias, apresentar réplica à contestação. '.self::uid().'</p>',
            'cnjNumber' => '10000000020268260100',
            'status' => 'RECEIVED',
        ]);
    }

    private static function publicationAnswer(): array
    {
        return ScriptedRunner::json([
            'resumo' => 'O juízo abriu prazo para a parte autora apresentar réplica à contestação.',
            'ato' => 'INTIMACAO',
            'atoDescricao' => 'Intimação para réplica',
            'providencia' => 'Apresentar réplica à contestação.',
            'prazo' => ['existe' => true, 'dias' => 15, 'contagem' => 'UTEIS', 'finalidade' => 'Réplica à contestação', 'fundamento' => 'no prazo de 15 dias'],
            'audiencia' => ['existe' => false, 'data' => '', 'hora' => '', 'tipo' => '', 'local' => ''],
            'urgencia' => 'MEDIA',
            'pontosDeAtencao' => [],
            'confianca' => 'ALTA',
        ]);
    }

    /** @return array{0: array<string, mixed>, 1: ?HandlerJob} */
    private function request(array $t, string $kind, string $id, array $extra = []): array
    {
        Queue::fake();
        $r = $t['client']->post('/ai-analyses', ['kind' => $kind, 'id' => $id] + $extra);
        $this->assertSame(200, $r->status(), $r->getContent());
        $job = null;
        foreach (Queue::pushed(HandlerJob::class) as $j) {
            if ($j->jobName === AiAnalysisRunner::JOB) {
                $job = $j;
            }
        }

        return [$r->json(), $job];
    }

    private function execute(HandlerJob $job, int $attempt = 0, int $max = 2): void
    {
        app(JobsService::class)->execute($job->jobId, $job->jobName, $job->data, $attempt, $max, []);
    }

    private function balance(array $t): int
    {
        return (int) $t['client']->get('/office/ai-credits')->assertOk()->json('balance');
    }

    public function test_desligada_nao_cobra_nem_mostra_saldo(): void
    {
        $t = $this->office('ACTIVE', credits: false);
        $this->assertFalse($t['client']->get('/auth/me')->assertOk()->json('features.aiCredits'));
        $this->assertSame(['active' => false], $t['client']->get('/office/ai-credits')->assertOk()->json());
        [$queued] = $this->request($t, 'PUBLICATION', $this->publication($t)->id);
        $this->assertSame(0, $queued['creditsCharged']);
        $this->assertSame(0, AiCreditBucket::admin()->where('tenantId', $t['tenant']->id)->count());
        $t['client']->post('/office/ai-credits/purchase', ['packId' => 'P100'])->assertStatus(403)->assertJsonPath('error.code', 'FEATURE_DISABLED');
    }

    public function test_avaliacao_ganha_creditos_uma_vez_e_analise_reaproveitada_nao_cobra(): void
    {
        $t = $this->office('TRIAL');
        $this->assertTrue($t['client']->get('/auth/me')->json('features.aiCredits'));
        $summary = $t['client']->get('/office/ai-credits')->assertOk();
        $this->assertSame(AiCreditsSettings::DEFAULT_TRIAL, $summary->json('balance'));
        $this->assertSame('TRIAL', $summary->json('buckets.0.source'));

        $p = $this->publication($t);
        [$queued, $job] = $this->request($t, 'PUBLICATION', $p->id);
        $this->assertSame(1, $queued['creditsCharged']);
        $this->assertSame(AiCreditsSettings::DEFAULT_TRIAL - 1, $this->balance($t));
        ScriptedRunner::$script = [self::publicationAnswer()];
        $this->execute($job);
        $this->assertSame('DONE', AiAnalysis::admin()->find($queued['id'])->status);

        // O mesmo item sem mudança devolve a análise pronta, sem cobrar.
        [$again] = $this->request($t, 'PUBLICATION', $p->id);
        $this->assertSame($queued['id'], $again['id']);
        $this->assertSame(AiCreditsSettings::DEFAULT_TRIAL - 1, $this->balance($t));
        // Refazer cobra de novo.
        $this->request($t, 'PUBLICATION', $p->id, ['refresh' => true]);
        $this->assertSame(AiCreditsSettings::DEFAULT_TRIAL - 2, $this->balance($t));
        $this->assertSame(1, AiCreditBucket::admin()->where('tenantId', $t['tenant']->id)->where('source', 'TRIAL')->count());
        $this->assertSame(2, AiCreditMovement::admin()->where('tenantId', $t['tenant']->id)->where('kind', 'DEBIT')->count());
    }

    public function test_sem_saldo_recusa_sem_gravar_a_analise(): void
    {
        $t = $this->office('TRIAL', creditSettings: ['trialCredits' => 1]);
        $m = Matter::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'Ação de cobrança '.self::uid(), 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
        Queue::fake();
        $t['client']->post('/ai-analyses', ['kind' => 'MATTER_SUMMARY', 'id' => $m->id])->assertStatus(422)
            ->assertJsonPath('error.code', 'AI_CREDITS')->assertJsonPath('error.details.needed', 2)->assertJsonPath('error.details.balance', 1);
        $this->assertSame(0, AiAnalysis::admin()->where('tenantId', $t['tenant']->id)->count());
        Queue::assertNothingPushed();
        $this->assertSame(1, $this->balance($t));
    }

    public function test_analise_que_falha_devolve_os_creditos(): void
    {
        $t = $this->office('TRIAL');
        [$queued, $job] = $this->request($t, 'PUBLICATION', $this->publication($t)->id);
        $this->assertSame(AiCreditsSettings::DEFAULT_TRIAL - 1, $this->balance($t));
        ScriptedRunner::$script = [new RuntimeException('429 rate_limit_error'), new RuntimeException('429 rate_limit_error')];
        try {
            $this->execute($job, 0);
            $this->fail('A primeira falha deveria voltar para a fila.');
        } catch (Throwable $e) {
            $this->assertStringContainsString('429', $e->getMessage());
        }
        // Na nova tentativa os créditos continuam reservados; só a falha final devolve.
        $this->assertSame(AiCreditsSettings::DEFAULT_TRIAL - 1, $this->balance($t));
        $this->execute($job, 1);
        $row = AiAnalysis::admin()->find($queued['id']);
        $this->assertSame('FAILED', $row->status);
        $this->assertSame(0, $row->creditsCharged);
        $this->assertSame(AiCreditsSettings::DEFAULT_TRIAL, $this->balance($t));
        $this->assertSame(1, AiCreditMovement::admin()->where('analysisId', $row->id)->where('kind', 'REFUND')->count());
        // Repetir a devolução não devolve duas vezes.
        app(AiCreditsService::class)->refund($row);
        $this->assertSame(1, AiCreditMovement::admin()->where('analysisId', $row->id)->where('kind', 'REFUND')->count());
    }

    public function test_franquia_do_mes_do_plano_nao_acumula(): void
    {
        $t = $this->office('ACTIVE');
        $first = $t['client']->get('/office/ai-credits')->assertOk();
        $this->assertSame(AiCreditsSettings::DEFAULT_PLANS['PROFISSIONAL'], $first->json('balance'));
        $this->assertSame(AiCreditsSettings::DEFAULT_PLANS['PROFISSIONAL'], $first->json('monthly'));
        $this->assertSame(Carbon::now('America/Sao_Paulo')->startOfMonth()->addMonthNoOverflow()->utc()->format('Y-m-d\TH:i'), Carbon::parse($first->json('renewsAt'))->utc()->format('Y-m-d\TH:i'));
        // Ler de novo não cria outra franquia.
        $this->assertSame(AiCreditsSettings::DEFAULT_PLANS['PROFISSIONAL'], $this->balance($t));

        // A franquia do mês passado vence sem acumular, e o mês novo ganha a sua.
        AiCreditBucket::admin()->where('tenantId', $t['tenant']->id)->where('source', 'PLAN')->update(['periodKey' => '2000-01', 'remaining' => 40, 'expiresAt' => Carbon::now()->subMinute()]);
        $this->assertSame(AiCreditsSettings::DEFAULT_PLANS['PROFISSIONAL'], $this->balance($t));
        $this->assertSame(-40, (int) AiCreditMovement::admin()->where('tenantId', $t['tenant']->id)->where('kind', 'EXPIRE')->sum('amount'));
        $this->assertSame(2, AiCreditBucket::admin()->where('tenantId', $t['tenant']->id)->where('source', 'PLAN')->count());

        // Franquia negociada pelo Super Admin: vale a partir do próximo mês.
        $sa = $this->createSuperAdmin();
        $sa['client']->put('/superadmin/ai-credits', ['offices' => [$t['tenant']->id => 250]])->assertOk();
        $this->assertSame(250, $t['client']->get('/office/ai-credits')->json('monthly'));
        $sa['client']->put('/superadmin/ai-credits', ['offices' => [$t['tenant']->id => null]])->assertOk();
        $this->assertSame(AiCreditsSettings::DEFAULT_PLANS['PROFISSIONAL'], $t['client']->get('/office/ai-credits')->json('monthly'));
    }

    public function test_documento_cobra_o_adicional_por_pagina_antes_de_chamar_o_modelo(): void
    {
        $t = $this->office('TRIAL');
        $u = $t['user']->id;
        // ~46 mil caracteres: 16 páginas estimadas, 2 créditos até 10 páginas e +2 a cada 10 páginas.
        $doc = Document::admin()->create(['tenantId' => $t['tenant']->id, 'kind' => 'STANDARD', 'description' => 'Contrato longo', 'contentHtml' => '<p>'.str_repeat('Cláusula do contrato. ', 2100).'</p>', 'responsibleId' => $u, 'createdById' => $u]);
        [$queued, $job] = $this->request($t, 'DOCUMENT', $doc->id);
        $this->assertSame(2, $queued['creditsCharged']);
        ScriptedRunner::$script = [ScriptedRunner::blocks([['text' => "## Resumo\nContrato de prestação de serviços."]])];
        $this->execute($job);
        $row = AiAnalysis::admin()->find($queued['id']);
        $this->assertSame('DONE', $row->status);
        $this->assertSame(4, $row->creditsCharged);
        $this->assertSame(AiCreditsSettings::DEFAULT_TRIAL - 4, $this->balance($t));

        // Sem saldo para o adicional: a análise não chama o modelo e devolve o que debitou.
        $t2 = $this->office('TRIAL', creditSettings: ['trialCredits' => 3]);
        $doc2 = Document::admin()->create(['tenantId' => $t2['tenant']->id, 'kind' => 'STANDARD', 'description' => 'Contrato longo', 'contentHtml' => '<p>'.str_repeat('Cláusula do contrato. ', 2100).'</p>', 'responsibleId' => $t2['user']->id, 'createdById' => $t2['user']->id]);
        [$queued2, $job2] = $this->request($t2, 'DOCUMENT', $doc2->id);
        ScriptedRunner::reset();
        $this->execute($job2);
        $row2 = AiAnalysis::admin()->find($queued2['id']);
        $this->assertSame('FAILED', $row2->status);
        $this->assertStringContainsString('a análise usa 4 créditos', (string) $row2->errorMessage);
        $this->assertSame([], ScriptedRunner::$params, 'o modelo não é chamado sem saldo');
        $this->assertSame(3, $this->balance($t2));
    }

    public function test_pacote_pago_libera_vencido_cancela_e_estornado_tira_os_creditos(): void
    {
        $t = $this->office('ACTIVE');
        $sa = $this->createSuperAdmin();
        $start = $this->balance($t);
        $r = $t['client']->post('/office/ai-credits/purchase', ['packId' => 'P100'])->assertOk();
        $this->assertSame('AI_CREDITS', $r->json('invoice.kind'));
        $this->assertSame('59.00', $r->json('invoice.value'));
        $invoiceId = $r->json('invoice.id');
        $this->assertSame($invoiceId, $r->json('summary.openPurchases.0.id'));
        // O pedido não é a fatura do plano.
        $this->assertNull($t['client']->get('/subscription')->assertOk()->json('openInvoice'));

        $sa['client']->post("/superadmin/invoices/$invoiceId/simulate", ['event' => 'PAYMENT_RECEIVED'])->assertStatus(202);
        $this->assertSame($start + 100, $this->balance($t));
        $this->assertSame('PURCHASE', AiCreditBucket::admin()->where('invoiceId', $invoiceId)->value('source'));

        // Pedido vencido sem pagamento: cancelado, sem mexer na assinatura nem no escritório.
        $late = $t['client']->post('/office/ai-credits/purchase', ['packId' => 'P300'])->assertOk()->json('invoice.id');
        $sa['client']->post("/superadmin/invoices/$late/simulate", ['event' => 'PAYMENT_OVERDUE'])->assertStatus(202);
        $this->assertSame('CANCELED', PlatformInvoice::admin()->find($late)->status);
        $this->assertSame('ACTIVE', $this->sub($t)->status);
        $this->assertSame('ACTIVE', $this->tenantRow($t)->status);
        $this->assertSame($start + 100, $this->balance($t));

        // Estorno: o pacote perde o que restava.
        $sa['client']->post("/superadmin/invoices/$invoiceId/simulate", ['event' => 'PAYMENT_REFUNDED'])->assertStatus(202);
        $this->assertSame($start, $this->balance($t));
        $this->assertNotNull(AiCreditBucket::admin()->where('invoiceId', $invoiceId)->value('revokedAt'));

        // Quem não gere o plano vê o saldo, mas não compra.
        $member = $this->addMember($t['tenant']->id, 'AUTONOMOUS_LAWYER');
        $this->assertFalse($member['client']->get('/office/ai-credits')->assertOk()->json('canBuy'));
        $member['client']->post('/office/ai-credits/purchase', ['packId' => 'P100'])->assertStatus(403);
        $t['client']->post('/office/ai-credits/purchase', ['packId' => 'NAO_EXISTE'])->assertStatus(422);
    }

    public function test_super_admin_concede_creditos_e_valida_os_ajustes(): void
    {
        $t = $this->office('ACTIVE');
        $other = $this->office('ACTIVE');
        $sa = $this->createSuperAdmin();
        $start = $this->balance($t);
        $r = $sa['client']->post("/superadmin/ai-credits/offices/{$t['tenant']->id}/grant", ['credits' => 50, 'months' => 2, 'note' => 'Cortesia do beta'])->assertOk();
        $this->assertSame($start + 50, $r->json('balance'));
        $this->assertSame($start + 50, $this->balance($t));
        $this->assertSame(AiCreditsSettings::DEFAULT_PLANS['PROFISSIONAL'], $this->balance($other), 'a concessão é só do escritório escolhido');
        $this->assertTrue(AuditLog::admin()->where('tenantId', $t['tenant']->id)->where('action', 'aiCredits.grant')->exists());

        $view = $sa['client']->get('/superadmin/ai-credits')->assertOk();
        $this->assertSame(AiCreditsSettings::DEFAULT_COSTS['DRAFT']['base'], $view->json('settings.costs.DRAFT.base'));
        $sa['client']->put('/superadmin/ai-credits', ['packs' => [['id' => 'P1', 'credits' => 10, 'price' => 1]]])->assertStatus(422);
        $sa['client']->put('/superadmin/ai-credits', ['costs' => ['DRAFT' => ['base' => 20]], 'packs' => [['id' => 'P50', 'credits' => 50, 'price' => 29.9, 'active' => true]]])->assertOk()
            ->assertJsonPath('settings.costs.DRAFT.base', 20)->assertJsonPath('settings.packs.0.price', '29.90');
        $this->assertSame(['P50'], array_column($t['client']->get('/office/ai-credits')->json('packs'), 'id'));

        // O painel é da área Operação; para o escritório, a rota não existe.
        $this->createSuperAdmin('SUPER_ADMIN', ['CLIENTS'])['client']->get('/superadmin/ai-credits')->assertStatus(403);
        $t['client']->get('/superadmin/ai-credits')->assertStatus(404);
    }
}
