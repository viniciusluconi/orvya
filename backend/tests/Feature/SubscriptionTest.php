<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Core\Services\SettingsService;
use App\Models\OutboundMessage;
use App\Models\PlanPrice;
use App\Models\PlatformInvoice;
use App\Models\ReconciliationItem;
use App\Models\ReconciliationRun;
use App\Models\Subscription;
use App\Models\WebhookEvent;
use App\Modules\Asaas\AsaasService;
use App\Modules\Subscription\BillingEventsService;
use App\Modules\Subscription\BillingUtil as B;
use App\Modules\Subscription\DunningService;
use App\Modules\Subscription\InvoicesAdminService;
use App\Modules\Subscription\MetricsService;
use App\Modules\Subscription\ReconcileService;
use App\Modules\Subscription\SubscriptionService;
use Illuminate\Support\Carbon;
use Tests\TestCase;

require_once __DIR__.'/PlanosFixtures.php';

/** Doc 06 Parte A, assinatura da plataforma em modo simulado (subscription.api.test.ts, billing-events e CSV). */
class SubscriptionTest extends TestCase
{
    use PlanosFixtures;

    public function test_modo_simulado(): void
    {
        $this->assertSame('SIMULATED', app(AsaasService::class)->platformConfig()['mode']);
    }

    public function test_previa_de_reenvio_nao_envia_email_nem_altera_a_fatura(): void
    {
        $t = $this->trial();
        $checkout = $t['client']->post('/subscription/checkout', $this->corpo());
        $checkout->assertOk();
        $sa = $this->createSuperAdmin();
        $before = OutboundMessage::admin()->where('tenantId', $t['tenant']->id)->count();
        $id = $checkout->json('invoice.id');
        $invoiceBefore = PlatformInvoice::admin()->findOrFail($id)->attributesToArray();
        $preview = $sa['client']->get("/superadmin/invoices/$id/resend-preview");
        $preview->assertOk();
        $this->assertContains($t['email'], $preview->json('recipients'));
        $this->assertContains($this->cliente['email'], $preview->json('recipients'));
        $this->assertSame('SIMULATED', $preview->json('environment'));
        $this->assertSame($before, OutboundMessage::admin()->where('tenantId', $t['tenant']->id)->count());
        $this->assertEquals($invoiceBefore, PlatformInvoice::admin()->findOrFail($id)->attributesToArray());
        $denied = $t['client']->get("/superadmin/invoices/$id/resend-preview");
        $denied->assertStatus(404);
        $this->assertStringNotContainsString($t['email'], $denied->getContent());
    }

    public function test_previa_nao_muta_confirma_valor_e_rejeita_revisao_desatualizada(): void
    {
        $t = $this->ativo();
        $before = PlatformInvoice::admin()->where('tenantId', $t['tenant']->id)->count();
        $params = ['planCode' => 'BUSINESS', 'cycle' => 'MONTHLY'];
        $preview = $t['client']->post('/subscription/change-plan/preview', $params);
        $preview->assertOk();
        $this->assertSame('PROFISSIONAL', $preview->json('current.planCode'));
        $this->assertGreaterThan(0, (float) $preview->json('prorationAmount'));
        $this->assertSame($before, PlatformInvoice::admin()->where('tenantId', $t['tenant']->id)->count());
        $stale = $t['client']->post('/subscription/change-plan', $params + ['quoteToken' => str_repeat('0', 64)]);
        $stale->assertStatus(409);
        $this->assertSame('PREVIEW_CHANGED', $stale->json('error.code'));
        $changed = $t['client']->post('/subscription/change-plan', $params + ['quoteToken' => $preview->json('quoteToken')]);
        $changed->assertOk();
        $this->assertSame($preview->json('prorationAmount'), $changed->json('prorationInvoice.value'));
    }

    public function test_get_plans_publico(): void
    {
        $r = $this->call('GET', '/api/v1/plans', [], [], [], ['HTTP_ACCEPT' => 'application/json']);
        $r->assertOk();
        $profissional = collect($r->json())->firstWhere('code', 'PROFISSIONAL');
        $this->assertSame('219.00', $profissional['prices']['MONTHLY']['value']);
        $this->assertSame('MAIS ESCOLHIDO', $profissional['highlightTag']);
        // O plano Interno do primeiro escritório fica fora do catálogo público.
        $this->assertNull(collect($r->json())->firstWhere('code', 'INTERNO'));
    }

    public function test_checkout_cria_assinatura_e_devolve_url(): void
    {
        $t = $this->trial();
        $r = $t['client']->post('/subscription/checkout', $this->corpo());
        $r->assertOk();
        $this->assertTrue($r->json('simulated'));
        $this->assertSame('PENDING_PAYMENT', $r->json('subscription.status'));
        $this->assertStringContainsString('simulada=1', $r->json('invoice.invoiceUrl'));
        $sub = $this->sub($t);
        $this->assertMatchesRegularExpression('/^sim_cus_/', $sub->asaasCustomerId);
        $this->assertMatchesRegularExpression('/^sim_sub_/', $sub->asaasSubscriptionId);
        $this->assertSame("sub:{$sub->id}", $this->gateway()->getSubscription($sub->asaasSubscriptionId)['externalReference']);
        $t2 = $this->ativo();
        $t2['client']->post('/subscription/checkout', $this->corpo())->assertStatus(409);
    }

    /**
     * Defeito do original corrigido (§13 da revisão funcional): com preço negociado num ciclo que o catálogo do plano
     * não tem, a prévia lia o preço de tabela ausente (`prices.find(...)!.value`) e respondia 500. Agora responde 422
     * no campo `cycle`, pela rota do escritório e pela do Super Admin, sem gravar nada.
     */
    public function test_previa_com_preco_negociado_em_ciclo_fora_do_catalogo_responde_422(): void
    {
        $plan = $this->planoFixture('NEG', '100.00');
        $plan->update(['isPublic' => true, 'isActive' => true]);
        $t = $this->trial();
        $this->sub($t)->update(['planId' => $plan->id, 'cycle' => 'YEARLY', 'customPrice' => '900.00']);
        $antes = $this->sub($t)->updatedAt;
        $sa = $this->createSuperAdmin();
        $body = ['planCode' => $plan->code, 'cycle' => 'YEARLY'];
        foreach ([$t['client']->post('/subscription/checkout/preview', $body), $sa['client']->post("/superadmin/subscriptions/{$this->sub($t)->id}/checkout/preview", $body)] as $r) {
            $r->assertStatus(422)
                ->assertJsonPath('error.code', 'VALIDATION_ERROR')
                ->assertJsonPath('error.details.fieldErrors.0.path', 'cycle')
                ->assertJsonPath('error.details.fieldErrors.0.message', 'Este plano não tem preço de tabela neste ciclo. Escolha outro ciclo ou fale com o suporte.');
        }
        $this->assertEquals($antes, $this->sub($t)->updatedAt);
        $this->assertSame(0, PlatformInvoice::admin()->where('tenantId', $t['tenant']->id)->count());
        // O ciclo que tem linha no catálogo segue com a prévia normal.
        $t['client']->post('/subscription/checkout/preview', ['planCode' => $plan->code, 'cycle' => 'MONTHLY'])->assertOk()->assertJsonPath('value', '100.00');
    }

    public function test_checkout_valida_documento(): void
    {
        $t = $this->trial();
        $body = $this->corpo();
        $body['customer']['cpfCnpj'] = '11111111111';
        $r = $t['client']->post('/subscription/checkout', $body);
        $r->assertStatus(422);
        $this->assertSame('customer.cpfCnpj', $r->json('error.details.fieldErrors.0.path'));
    }

    public function test_previa_do_checkout_sem_cobranca_e_isolada_por_escritorio(): void
    {
        $t = $this->trial();
        $other = $this->trial();
        $body = $this->corpo('PROFISSIONAL', 'YEARLY');
        $preview = $t['client']->post('/subscription/checkout/preview', $body);
        $preview->assertOk();
        $this->assertSame('PROFISSIONAL', $preview->json('planCode'));
        $this->assertSame('YEARLY', $preview->json('cycle'));
        $this->assertSame('2628.00', $preview->json('value'));
        $this->assertSame('SIMULATED', $preview->json('mode'));
        $this->assertMatchesRegularExpression('/^\d{4}-\d{2}-\d{2}$/', $preview->json('dueDate'));
        $this->assertSame(0, PlatformInvoice::admin()->where('tenantId', $t['tenant']->id)->count());
        $cross = $other['client']->post('/subscription/checkout', $body + ['quoteToken' => $preview->json('quoteToken')]);
        $cross->assertStatus(409);
        $this->assertSame('PREVIEW_CHANGED', $cross->json('error.code'));
        $stale = $t['client']->post('/subscription/checkout', $body + ['quoteToken' => str_repeat('0', 64)]);
        $stale->assertStatus(409);
        $this->assertSame('PREVIEW_CHANGED', $stale->json('error.code'));
        $this->assertSame(0, PlatformInvoice::admin()->where('tenantId', $t['tenant']->id)->count());
        $accepted = $t['client']->post('/subscription/checkout', $body + ['quoteToken' => $preview->json('quoteToken')]);
        $accepted->assertOk();
        $this->assertSame($preview->json('value'), $accepted->json('invoice.value'));
        $this->assertSame($preview->json('dueDate'), substr($accepted->json('invoice.dueDate'), 0, 10));
        $member = $this->addMember($other['tenant']->id, 'COLLABORATOR');
        $member['client']->post('/subscription/checkout/preview', $body)->assertStatus(403);
    }

    public function test_reenvio_retoma_uma_unica_contratacao(): void
    {
        $t = $this->trial();
        $body = $this->corpo();
        $first = $t['client']->post('/subscription/checkout', $body);
        $first->assertOk();
        $repeated = $t['client']->post('/subscription/checkout', $body);
        $repeated->assertOk();
        $this->assertSame($first->json('invoice.id'), $repeated->json('invoice.id'));
        $this->assertSame($first->json('subscription.id'), $repeated->json('subscription.id'));
        $this->assertSame(1, PlatformInvoice::admin()->where('tenantId', $t['tenant']->id)->count());
        $different = $t['client']->post('/subscription/checkout', $this->corpo('BUSINESS'));
        $different->assertStatus(409);
        $this->assertSame('CHECKOUT_PENDING', $different->json('error.code'));
        $this->assertSame(1, PlatformInvoice::admin()->where('tenantId', $t['tenant']->id)->count());
    }

    public function test_desistir_devolve_trial_cancela_cobranca_e_libera_outro_plano(): void
    {
        $t = $this->trial();
        $co = $t['client']->post('/subscription/checkout', $this->corpo());
        $co->assertOk();
        $pending = $this->sub($t);
        $remoteId = $pending->asaasSubscriptionId;
        $r = $t['client']->del('/subscription/checkout');
        $r->assertOk();
        $this->assertSame('TRIAL', $r->json('status'));
        $this->assertNull($r->json('asaasSubscriptionId'));
        $this->assertSame('TRIAL', $this->tenantRow($t)->status);
        $this->assertSame('CANCELED', PlatformInvoice::admin()->findOrFail($co->json('invoice.id'))->status);
        $this->assertTrue($this->gateway()->getSubscription($remoteId)['deleted']);
        $this->assertSame('NO_PENDING_CHECKOUT', $t['client']->del('/subscription/checkout')->json('error.code'));
        $other = $t['client']->post('/subscription/checkout', $this->corpo('BUSINESS', 'YEARLY', 'BOLETO'));
        $other->assertOk();
        $this->assertSame('BUSINESS', $other->json('subscription.plan.code'));
        $sa = $this->createSuperAdmin();
        $discard = $sa['client']->post("/superadmin/subscriptions/{$pending->id}/abandon-checkout");
        $discard->assertOk();
        $this->assertSame('TRIAL', $discard->json('status'));
    }

    public function test_plano_gratuito_ativo_suspende_ate_pagar_e_desistir_restaura(): void
    {
        $free = $this->planoFixture('FREE', '0.00');
        $free->update(['isPublic' => true]);
        $t = $this->escritorio('PROFISSIONAL');
        $start = Carbon::now()->subDays(5);
        $end = Carbon::now()->addDays(25)->startOfSecond();
        $this->tenantRow($t)->update(['status' => 'ACTIVE', 'trialEndsAt' => null]);
        $this->sub($t)->update(['status' => 'ACTIVE', 'planId' => $free->id, 'cycle' => 'MONTHLY', 'isComplimentary' => false, 'customPrice' => null, 'contractedPrice' => '0.00', 'asaasSubscriptionId' => null, 'currentPeriodStart' => $start, 'currentPeriodEnd' => $end]);
        $t['client']->post('/subscription/checkout', $this->corpo())->assertOk();
        $this->assertSame('PAYMENT_REQUIRED', $this->tenantRow($t)->suspendedReason);
        $r = $t['client']->del('/subscription/checkout');
        $r->assertOk();
        $this->assertSame('ACTIVE', $r->json('status'));
        $this->assertSame($free->code, $r->json('plan.code'));
        $this->assertSame('0.00', $r->json('value'));
        $this->assertSame($end->getTimestampMs(), Carbon::parse($r->json('currentPeriodEnd'))->getTimestampMs());
        $tenant = $this->tenantRow($t);
        $this->assertSame('ACTIVE', $tenant->status);
        $this->assertNull($tenant->suspendedReason);
    }

    public function test_boleto_linha_digitavel_respeita_escritorio(): void
    {
        $t = $this->trial();
        $other = $this->trial();
        $co = $t['client']->post('/subscription/checkout', $this->corpo('PROFISSIONAL', 'MONTHLY', 'BOLETO'));
        $co->assertOk();
        $id = $co->json('invoice.id');
        $slip = $t['client']->get("/subscription/invoices/$id/boleto");
        $slip->assertOk();
        $this->assertMatchesRegularExpression('/^\d{47}$/', $slip->json('identificationField'));
        $this->assertSame($slip->json('identificationField'), PlatformInvoice::admin()->findOrFail($id)->identificationField);
        $other['client']->get("/subscription/invoices/$id/boleto")->assertStatus(404);
    }

    public function test_desconto_aparece_na_previa_e_mudanca_de_preco_exige_nova_confirmacao(): void
    {
        $t = $this->trial();
        $plan = $this->planoFixture('CHECKOUT', '100.00', '80.00');
        $plan->update(['isPublic' => true]);
        $body = $this->corpo($plan->code);
        $before = $t['client']->post('/subscription/checkout/preview', $body);
        $this->assertSame(['100.00', '20.00', '80.00'], [$before->json('subtotal'), $before->json('discount'), $before->json('value')]);
        PlanPrice::admin()->where('planId', $plan->id)->where('cycle', 'MONTHLY')->update(['promoValue' => '70.00']);
        $stale = $t['client']->post('/subscription/checkout', $body + ['quoteToken' => $before->json('quoteToken')]);
        $stale->assertStatus(409);
        $this->assertSame('PREVIEW_CHANGED', $stale->json('error.code'));
        $this->assertSame(0, PlatformInvoice::admin()->where('tenantId', $t['tenant']->id)->count());
        $after = $t['client']->post('/subscription/checkout/preview', $body);
        $this->assertSame(['100.00', '30.00', '70.00'], [$after->json('subtotal'), $after->json('discount'), $after->json('value')]);
        $accepted = $t['client']->post('/subscription/checkout', $body + ['quoteToken' => $after->json('quoteToken')]);
        $accepted->assertOk();
        $this->assertSame('70.00', $accepted->json('invoice.value'));
    }

    public function test_pix_respeita_escritorio_e_bloqueia_fatura_paga_ou_em_analise(): void
    {
        $t = $this->trial();
        $other = $this->trial();
        $checkout = $t['client']->post('/subscription/checkout', $this->corpo());
        $checkout->assertOk();
        $id = $checkout->json('invoice.id');
        $path = "/subscription/invoices/$id/pix";
        $t['client']->get($path)->assertOk();
        $other['client']->get($path)->assertStatus(404);
        foreach (['AWAITING_RISK_ANALYSIS', 'RECEIVED', 'CANCELED'] as $status) {
            PlatformInvoice::admin()->findOrFail($id)->update(['status' => $status]);
            $r = $t['client']->get($path);
            $r->assertStatus(409);
            $this->assertSame('INVOICE_NOT_PAYABLE', $r->json('error.code'));
        }
    }

    public function test_pagamento_ativa_e_vencida_seguinte_marca_past_due(): void
    {
        $t = $this->ativo();
        $sub = $this->sub($t);
        $this->assertSame('ACTIVE', $sub->status);
        $this->assertSame('ACTIVE', $this->tenantRow($t)->status);
        $this->assertNotNull($sub->currentPeriodEnd);
        $this->assertSame('RECEIVED', PlatformInvoice::admin()->findOrFail($t['first'])->status);
        $this->assertNotNull(OutboundMessage::admin()->where('tenantId', $t['tenant']->id)->where('template', 'invoice-paid')->first());
        $next = PlatformInvoice::admin()->where('tenantId', $t['tenant']->id)->where('status', 'PENDING')->first();
        $this->assertNotNull($next);
        $t['sa']['client']->post("/superadmin/invoices/{$next->id}/simulate", ['event' => 'PAYMENT_OVERDUE'])->assertStatus(202);
        $this->assertSame('PAST_DUE', $this->sub($t)->status);
        $this->assertSame('PAST_DUE', $this->tenantRow($t)->status);
        $t['sa']['client']->post("/superadmin/invoices/{$next->id}/simulate", ['event' => 'PAYMENT_RECEIVED']);
        $this->assertSame('ACTIVE', $this->tenantRow($t)->status);
        $inv = $t['client']->get('/subscription/invoices');
        $inv->assertOk();
        $this->assertGreaterThanOrEqual(2, count($inv->json()));
    }

    public function test_pro_rata_em_centavos_e_limites_valem_na_hora(): void
    {
        $this->assertSame(100.0, B::proration(419, 219, 15, 30));
        $this->assertSame(-100.0, B::proration(219, 419, 15, 30));
        // Empates exatos vão para o par, sem ruído de ponto flutuante.
        $this->assertSame(0.12, B::proration(0.25, 0, 1, 2));
        $this->assertSame(0.38, B::proration(0.75, 0, 1, 2));
        $t = $this->ativo();
        $today = B::todaySP();
        $this->sub($t)->update(['currentPeriodStart' => B::dateOf(B::addDaysIso($today, -15)), 'currentPeriodEnd' => B::dateOf(B::addDaysIso($today, 15))]);
        $r = $t['client']->post('/subscription/change-plan', ['planCode' => 'BUSINESS', 'cycle' => 'MONTHLY']);
        $r->assertOk();
        $this->assertFalse($r->json('scheduled'));
        $this->assertSame('100.00', $r->json('prorationInvoice.value'));
        $this->assertSame('PRORATION', $r->json('prorationInvoice.kind'));
        $me = $t['client']->get('/subscription');
        $this->assertSame('BUSINESS', $me->json('subscription.plan.code'));
        $this->assertSame(10, $me->json('limits.maxUsers'));
    }

    public function test_downgrade_acima_do_limite_agenda_e_job_aplica(): void
    {
        $t = $this->ativo('BUSINESS');
        for ($i = 0; $i < 2; $i++) {
            $this->addMember($t['tenant']->id, 'COLLABORATOR');
        }
        $preview = $t['client']->post('/subscription/change-plan/preview', ['planCode' => 'ESSENCIAL', 'cycle' => 'MONTHLY']);
        $preview->assertOk();
        $this->assertSame('maxUsers', $preview->json('excess.0.key'));
        $ok = $t['client']->post('/subscription/change-plan', ['planCode' => 'ESSENCIAL', 'cycle' => 'MONTHLY', 'quoteToken' => $preview->json('quoteToken')]);
        $ok->assertOk();
        $this->assertTrue($ok->json('scheduled'));
        $this->sub($t)->update(['pendingChangeAt' => Carbon::now()->subSecond()]);
        app(SubscriptionService::class)->applyScheduled();
        $sub = Subscription::admin()->with('plan')->where('tenantId', $t['tenant']->id)->firstOrFail();
        $this->assertSame('ESSENCIAL', $sub->plan->code);
        $this->assertNull($sub->pendingPlanId);
    }

    public function test_cancelar_ao_fim_do_periodo_reativar_e_job_efetiva(): void
    {
        $t = $this->ativo();
        $c = $t['client']->post('/subscription/cancel', ['reason' => 'Custo']);
        $c->assertOk();
        $this->assertNotNull($c->json('cancelAt'));
        $this->assertSame('INACTIVE', $this->gateway()->getSubscription($this->sub($t)->asaasSubscriptionId)['status']);
        $this->assertSame('ACTIVE', $this->tenantRow($t)->status);
        $undo = $t['client']->post('/subscription/reactivate');
        $undo->assertOk();
        $this->assertNull($undo->json('cancelAt'));
        $t['client']->post('/subscription/cancel', ['reason' => 'Custo'])->assertOk();
        $this->sub($t)->update(['cancelAt' => Carbon::now()->subSecond()]);
        app(SubscriptionService::class)->applyScheduled();
        $this->assertSame('CANCELED', $this->tenantRow($t)->status);
        $t['client']->post('/subscription/reactivate')->assertStatus(409);
    }

    public function test_regua_suspende_uma_vez_pausa_impede_e_pagamento_reativa(): void
    {
        $dunning = app(DunningService::class);
        $t = $this->ativo();
        $next = PlatformInvoice::admin()->where('tenantId', $t['tenant']->id)->where('status', 'PENDING')->firstOrFail();
        $t['sa']['client']->post("/superadmin/invoices/{$next->id}/simulate", ['event' => 'PAYMENT_OVERDUE']);
        PlatformInvoice::admin()->findOrFail($next->id)->update(['dueDate' => Carbon::now()->subDays(16)]);
        $t['sa']['client']->post("/superadmin/dunning/{$t['tenant']->id}/pause", ['days' => 7, 'reason' => 'Negociação'])->assertOk();
        $dunning->run();
        $this->assertSame('PAST_DUE', $this->tenantRow($t)->status);
        $this->tenantRow($t)->update(['dunningPausedUntil' => null]);
        $dunning->run();
        $dunning->run();
        $tenant = $this->tenantRow($t);
        $this->assertSame('SUSPENDED', $tenant->status);
        $this->assertSame('DELINQUENCY', $tenant->suspendedReason);
        $this->assertSame(1, OutboundMessage::admin()->where('tenantId', $t['tenant']->id)->where('template', 'dunning-suspended')->count());
        $list = $t['sa']['client']->get('/superadmin/dunning?pageSize=100');
        $list->assertOk();
        $this->assertTrue(collect($list->json('data'))->contains(fn ($r) => $r['tenant']['id'] === $t['tenant']->id && $r['stage'] === 4));
        $t['sa']['client']->post("/superadmin/invoices/{$next->id}/simulate", ['event' => 'PAYMENT_RECEIVED']);
        $this->assertSame('ACTIVE', $this->tenantRow($t)->status);
        $this->assertSame(0, $this->sub($t)->dunningStage);
    }

    public function test_politica_da_regua_ignora_lembretes_e_valida(): void
    {
        $sa = $this->createSuperAdmin()['client'];
        $policy = $sa->get('/superadmin/dunning/policy');
        $policy->assertOk();
        $this->assertSame([], $policy->json('reminderBeforeDueDays'));
        $sa->put('/superadmin/dunning/policy', ['cancelAfterDays' => 5, 'suspendAfterDays' => 15])->assertStatus(422);
        $this->assertSame(4, app(DunningService::class)->stageFor(16, ['overdueNoticeDays' => [1, 5, 10], 'suspendAfterDays' => 15, 'cancelAfterDays' => 60]));
        $this->assertSame(5, app(DunningService::class)->stageFor(61, ['overdueNoticeDays' => [1, 5, 10], 'suspendAfterDays' => 15, 'cancelAfterDays' => 60]));
        $this->assertSame(2, app(DunningService::class)->stageFor(6, ['overdueNoticeDays' => [1, 5, 10], 'suspendAfterDays' => 15, 'cancelAfterDays' => 60]));
    }

    public function test_conciliacao_corrige_pagamento_sem_webhook(): void
    {
        $t = $this->trial();
        $co = $t['client']->post('/subscription/checkout', $this->corpo('PROFISSIONAL', 'MONTHLY', 'BOLETO'));
        $inv = PlatformInvoice::admin()->findOrFail($co->json('invoice.id'));
        $this->gateway()->mutateSilently($inv->asaasPaymentId, ['status' => 'RECEIVED', 'paymentDate' => substr(Carbon::now()->toIso8601ZuluString(), 0, 10)]);
        ReconciliationRun::admin()->where('status', 'RUNNING')->update(['status' => 'FAILED', 'finishedAt' => Carbon::now()]);
        // A correção automática é o padrão; uma rodada interrompida do EfiTelasTest pode tê-la deixado desligada.
        app(SettingsService::class)->remove('billing.reconcile');
        $run = app(ReconcileService::class)->start('PLATFORM');
        $this->assertSame('DONE', $run->status, (string) $run->error);
        $item = ReconciliationItem::admin()->where('runId', $run->id)->where('asaasPaymentId', $inv->asaasPaymentId)->first();
        $this->assertSame('STATUS_MISMATCH', $item?->type);
        $this->assertSame('AUTO_FIXED', $item?->status);
        $this->assertSame('RECEIVED', PlatformInvoice::admin()->findOrFail($inv->id)->status);
        $this->assertSame('ACTIVE', $this->tenantRow($t)->status);
        $this->assertGreaterThanOrEqual(1, $run->totals['autoFixed']);
    }

    public function test_acoes_de_fatura_dinheiro_estorno_parcial_e_boleto(): void
    {
        $t = $this->ativo();
        $sa = $t['sa']['client'];
        $r = $sa->post("/superadmin/invoices/{$t['first']}/refund", ['value' => '100.00', 'reason' => 'Duplicidade']);
        $r->assertOk();
        $this->assertSame('100.00', $r->json('refundedValue'));
        $this->assertSame('RECEIVED', $r->json('status'));
        $next = PlatformInvoice::admin()->where('tenantId', $t['tenant']->id)->where('status', 'PENDING')->firstOrFail();
        $cash = $sa->post("/superadmin/invoices/{$next->id}/receive-in-cash", ['paymentDate' => B::todaySP(), 'value' => '219.00']);
        $cash->assertOk();
        $this->assertSame('RECEIVED_IN_CASH', $cash->json('status'));
        $undo = $sa->post("/superadmin/invoices/{$next->id}/undo-receive-in-cash");
        $this->assertContains($undo->json('status'), ['PENDING', 'OVERDUE']);
        $this->assertGreaterThan(0, count($sa->get("/superadmin/invoices/{$next->id}")->json('timeline')));
        $b = $this->ativo('PROFISSIONAL', 'MONTHLY', 'BOLETO');
        $rb = $b['sa']['client']->post("/superadmin/invoices/{$b['first']}/refund", ['reason' => 'Teste']);
        $rb->assertStatus(409);
        $this->assertSame('REFUND_NOT_SUPPORTED', $rb->json('error.code'));
        $sup = $this->createSuperAdmin('SUPPORT')['client'];
        $sup->post("/superadmin/invoices/{$next->id}/simulate", ['event' => 'PAYMENT_RECEIVED'])->assertStatus(403);
        $sup->get('/superadmin/invoices')->assertOk();
    }

    public function test_metricas_mrr_mensal_e_anual_com_snapshot(): void
    {
        $metrics = app(MetricsService::class);
        $a = $this->ativo('PROFISSIONAL', 'MONTHLY');
        $b = $this->ativo('BUSINESS', 'YEARLY');
        $ids = [$a['tenant']->id, $b['tenant']->id];
        $rows = array_values(array_filter($metrics->paying(), static fn ($p) => in_array($p['tenantId'], $ids, true)));
        $this->assertSame(638.0, array_sum(array_column($rows, 'monthly')));
        $this->assertSame(419.0, B::monthlyValue(['customPrice' => null, 'cycle' => 'YEARLY'], ['prices' => [['cycle' => 'YEARLY', 'value' => '5028', 'promoValue' => null]]]));
        $snap = $metrics->snapshot();
        $this->assertNotNull($snap->mrr);
        $sa = $this->createSuperAdmin()['client'];
        $m = $sa->get('/superadmin/billing/metrics');
        $m->assertOk();
        $this->assertCount(12, $m->json('series'));
        $this->assertArrayHasKey('mrr', $m->json('current'));
        $csv = $sa->get('/superadmin/billing/metrics/export.csv');
        $csv->assertOk();
        $this->assertStringContainsString('text/csv', $csv->headers->get('Content-Type'));
    }

    public function test_listagens_do_super_admin(): void
    {
        $t = $this->ativo();
        $sa = $t['sa']['client'];
        $sub = $this->sub($t);
        $list = $sa->get('/superadmin/subscriptions?pageSize=100&status=ACTIVE');
        $list->assertOk();
        $this->assertSame(100, $list->json('pageSize'));
        $detail = $sa->get("/superadmin/subscriptions/{$sub->id}");
        $detail->assertOk();
        $this->assertSame($t['tenant']->id, $detail->json('tenant.id'));
        $this->assertIsArray($detail->json('history'));
        $inv = $sa->get("/superadmin/invoices?tenantId={$t['tenant']->id}&status=PAID");
        $inv->assertOk();
        $this->assertSame(1, $inv->json('total'));
        $this->assertSame('219.00', $inv->json('totals.paid'));
        $sa->get('/superadmin/subscriptions/export.csv')->assertOk();
        $sa->get('/superadmin/invoices/export.csv')->assertOk();
        $runs = $sa->get('/superadmin/billing/reconciliation/runs');
        $runs->assertOk();
        $events = $sa->get('/superadmin/billing/webhook-events?scope=PLATFORM');
        $events->assertOk();
        $this->assertArrayNotHasKey('payload', $events->json('data.0'));
        $sa->get("/superadmin/billing/webhook-events/{$events->json('data.0.id')}")->assertOk();
        $this->assertTrue($sa->get('/superadmin/billing/asaas/webhook-status')->json('enabled'));
        ReconciliationRun::admin()->where('status', 'RUNNING')->update(['status' => 'FAILED', 'finishedAt' => Carbon::now()]);
        $started = $sa->post('/superadmin/billing/reconciliation/runs', ['scope' => 'PLATFORM'])->assertStatus(202);
        $this->assertSame('PLATFORM', $started->json('scope'));
        $this->assertSame('RUNNING', $started->json('status'));
        // O worker não roda neste teste: encerra o run para não bloquear a próxima conciliação.
        ReconciliationRun::admin()->findOrFail($started->json('id'))->update(['status' => 'FAILED', 'finishedAt' => Carbon::now()]);
    }

    public function test_csv_neutraliza_formulas(): void
    {
        $cell = static fn ($v) => explode("\r\n", InvoicesAdminService::toCsv(['h'], [[$v]]))[1];
        $this->assertSame('"\'=HYPERLINK(""http://x"",""y"")"', $cell('=HYPERLINK("http://x","y")'));
        foreach (['+1+1', '-1+1', '@SUM(A1)', "\t=1", "\r=1"] as $value) {
            $this->assertStringStartsWith("'", ltrim($cell($value), '"'));
        }
        $this->assertSame('-12,50', $cell('-12,50'));
        $this->assertSame('1.234,56', $cell('1.234,56'));
        $this->assertSame('Escritório Silva', $cell('Escritório Silva'));
        $this->assertSame('', $cell(null));
    }

    public function test_evento_processado_como_sistema_nao_apaga_autor_da_requisicao(): void
    {
        $service = app(BillingEventsService::class);
        $evt = new WebhookEvent;
        $evt->payload = ['subscription' => ['id' => 'nao-existe']];
        $evt->eventType = 'SUBSCRIPTION_UPDATED';
        Ctx::get()->userId = 'operador';
        $this->assertSame('IGNORED', $service->handle($evt));
        $this->assertSame('operador', Ctx::get()->userId);
    }

    public function test_datas_de_renovacao_respeitam_fevereiro_e_bissextos(): void
    {
        $this->assertSame('2026-02-28', B::isoOf(B::addCycle(B::dateOf('2026-01-31'), 'MONTHLY')));
        $this->assertSame('2028-02-29', B::isoOf(B::addCycle(B::dateOf('2028-01-31'), 'MONTHLY')));
        $this->assertSame('2029-02-28', B::isoOf(B::addCycle(B::dateOf('2028-02-29'), 'YEARLY')));
    }

    public function test_trial_expirado_notifica_uma_vez_e_limites_vencidos_saem(): void
    {
        $t = $this->trial();
        $this->tenantRow($t)->update(['trialEndsAt' => Carbon::now()->subHour()]);
        app(SubscriptionService::class)->expireTrials();
        app(SubscriptionService::class)->expireTrials();
        $this->assertSame(1, OutboundMessage::admin()->where('tenantId', $t['tenant']->id)->where('template', 'trial-expired')->count());
        $this->assertSame('TRIAL', $this->tenantRow($t)->status);

        $l = $this->escritorio();
        $this->tenantRow($l)->update(['customLimits' => ['maxUsers' => ['value' => 99, 'expiresAt' => Carbon::now()->subDay()->toIso8601ZuluString()], 'publicationNames' => ['value' => 5]]]);
        app(SubscriptionService::class)->expireCustomLimits();
        $limits = $this->tenantRow($l)->customLimits;
        $this->assertArrayNotHasKey('maxUsers', $limits);
        $this->assertArrayHasKey('publicationNames', $limits);
    }
}
