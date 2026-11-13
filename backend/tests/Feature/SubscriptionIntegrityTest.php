<?php

namespace Tests\Feature;

use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Models\OutboundMessage;
use App\Models\PlatformInvoice;
use App\Models\ReconciliationRun;
use App\Models\WebhookEvent;
use App\Modules\Asaas\AsaasService;
use App\Modules\Asaas\WebhooksService;
use App\Modules\Plans\PlansService;
use App\Modules\Subscription\BillingUtil as B;
use App\Modules\Subscription\ReconcileService;
use App\Modules\Subscription\SubscriptionService;
use Illuminate\Support\Carbon;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

require_once __DIR__.'/PlanosFixtures.php';

/** Integridade das assinaturas e cobranças da plataforma (subscription-integrity.api.test.ts). */
class SubscriptionIntegrityTest extends TestCase
{
    use PlanosFixtures;

    protected function setUp(): void
    {
        parent::setUp();
        FalhaSimulatedGateway::$falhas = [];
        $this->app->instance(AsaasService::class, $this->app->make(AsaasServiceComFalha::class));
    }

    protected function tearDown(): void
    {
        FalhaSimulatedGateway::$falhas = [];
        parent::tearDown();
    }

    private function trialMes(): array
    {
        $t = $this->escritorio();
        $this->tenantRow($t)->update(['status' => 'TRIAL', 'trialEndsAt' => B::addCycle(Carbon::now(), 'MONTHLY')]);
        $this->sub($t)->update(['status' => 'TRIAL', 'isComplimentary' => false]);

        return $t;
    }

    private function evento(array $payment, string $type): WebhookEvent
    {
        $saved = app(WebhooksService::class)->ingest(['scope' => 'PLATFORM', 'payload' => ['id' => 'evt_integrity_'.self::uid(), 'event' => $type, 'payment' => $payment]], ['inline' => 'await']);

        return WebhookEvent::admin()->findOrFail($saved['id']);
    }

    private function pendenteRemoto(array $t): array
    {
        return collect($this->gateway()->subscriptionPayments($this->sub($t)->asaasSubscriptionId))->firstWhere('status', 'PENDING');
    }

    private static function falhaTemporaria(): callable
    {
        return static function () {
            throw Errors::upstream('Falha temporária');
        };
    }

    public function test_cartao_usa_fatura_aberta_e_registra_forma_paga(): void
    {
        $t = $this->trialMes();
        $co = $t['client']->post('/subscription/checkout', array_merge($this->corpo(), ['billingType' => 'CREDIT_CARD']));
        $co->assertOk();
        $this->assertSame('CREDIT_CARD', $co->json('subscription.billingType'));
        $s = $this->sub($t);
        $this->assertSame('CREDIT_CARD', $s->billingType);
        $this->assertSame('UNDEFINED', $this->gateway()->getSubscription($s->asaasSubscriptionId)['billingType']);
        $p = $this->gateway()->subscriptionPayments($s->asaasSubscriptionId)[0];
        $this->evento(array_merge($p, ['billingType' => 'CREDIT_CARD', 'status' => 'CONFIRMED']), 'PAYMENT_CONFIRMED');
        $this->assertSame('CREDIT_CARD', PlatformInvoice::admin()->findOrFail($co->json('invoice.id'))->billingType);
        $this->assertSame('ACTIVE', $this->sub($t)->status);
    }

    public function test_plano_aceita_so_pix_boleto_ou_cartao(): void
    {
        $t = $this->trialMes();
        $t['client']->post('/subscription/checkout', array_merge($this->corpo(), ['billingType' => 'UNDEFINED']))->assertStatus(422);
        $s = $this->ativo();
        $s['client']->post('/subscription/billing-type', ['billingType' => 'UNDEFINED'])->assertStatus(422);
        $ok = $s['client']->post('/subscription/billing-type', ['billingType' => 'CREDIT_CARD']);
        $ok->assertOk();
        $this->assertSame('CREDIT_CARD', $ok->json('billingType'));
    }

    public function test_troca_de_plano_nao_contorna_checkout(): void
    {
        $t = $this->trialMes();
        $input = ['planCode' => 'BUSINESS', 'cycle' => 'MONTHLY'];
        $this->assertSame('CHECKOUT_REQUIRED', $t['client']->post('/subscription/change-plan', $input)->json('error.code'));
        $this->sub($t)->update(['status' => 'ACTIVE', 'contractedPrice' => '0.00']);
        $this->assertSame('CHECKOUT_REQUIRED', $t['client']->post('/subscription/change-plan', $input)->json('error.code'));
        $this->sub($t)->update(['status' => 'TRIAL']);
        $t['client']->post('/subscription/checkout', $this->corpo())->assertOk();
        $this->assertSame('CHECKOUT_PENDING', $t['client']->post('/subscription/change-plan', $input)->json('error.code'));
    }

    #[DataProvider('origensDaContratacao')]
    public function test_contratacao_paga_so_libera_depois_do_recebimento(string $status): void
    {
        $t = $this->trialMes();
        $this->tenantRow($t)->update(['status' => $status]);
        $this->sub($t)->update(['status' => $status, 'contractedPrice' => '0.00']);
        $co = $t['client']->post('/subscription/checkout', $this->corpo());
        $co->assertOk();
        $this->assertTrue($t['client']->get('/subscription')->json('tenant.readOnly'));
        $sa = $this->createSuperAdmin();
        $sa['client']->post("/superadmin/invoices/{$co->json('invoice.id')}/simulate", ['event' => 'PAYMENT_RECEIVED'])->assertStatus(202);
        $this->assertSame('ACTIVE', $t['client']->get('/subscription')->json('tenant.status'));
        $this->assertFalse($t['client']->get('/subscription')->json('tenant.readOnly'));
    }

    public static function origensDaContratacao(): array
    {
        return ['ativa' => ['ACTIVE'], 'cancelada' => ['CANCELED']];
    }

    public function test_resposta_de_criacao_perdida_e_recuperada_sem_segunda_assinatura(): void
    {
        $t = $this->trialMes();
        $chamadas = 0;
        FalhaSimulatedGateway::$falhas['createSubscription'] = static function () use (&$chamadas) {
            $chamadas++;
            throw new AppError(502, 'UPSTREAM', 'Resposta perdida', ['network' => true]);
        };
        $t['client']->post('/subscription/checkout', $this->corpo())->assertStatus(502);
        $this->assertSame('PENDING_PAYMENT', $this->sub($t)->status);
        $retry = $t['client']->post('/subscription/checkout', $this->corpo());
        $retry->assertOk();
        $this->assertNotEmpty($retry->json('invoice.invoiceUrl'));
        $this->assertSame(1, $chamadas);
        $this->assertSame(1, PlatformInvoice::admin()->where('tenantId', $t['tenant']->id)->count());
    }

    public function test_consulta_da_primeira_fatura_que_falha_pode_ser_retomada(): void
    {
        $t = $this->trialMes();
        FalhaSimulatedGateway::$falhas['subscriptionPayments'] = self::falhaTemporaria();
        $co = $t['client']->post('/subscription/checkout', $this->corpo());
        $co->assertOk();
        $this->assertNull($co->json('invoice'));
        $retry = $t['client']->post('/subscription/checkout', $this->corpo());
        $retry->assertOk();
        $this->assertSame($co->json('subscription.asaasSubscriptionId'), $retry->json('subscription.asaasSubscriptionId'));
        $this->assertNotEmpty($retry->json('invoice.invoiceUrl'));
    }

    public function test_cancela_contratacao_pendente_e_permite_outro_plano(): void
    {
        $t = $this->trialMes();
        $t['client']->post('/subscription/checkout', $this->corpo())->assertOk();
        $canceled = $t['client']->post('/subscription/cancel', ['reason' => 'Trocar a contratação']);
        $canceled->assertOk();
        $this->assertSame('CANCELED', $canceled->json('status'));
        $t['client']->post('/subscription/checkout', $this->corpo('BUSINESS'))->assertOk();
    }

    public function test_anual_para_mensal_fica_na_renovacao(): void
    {
        $t = $this->ativo('PROFISSIONAL', 'YEARLY');
        $input = ['planCode' => 'BUSINESS', 'cycle' => 'MONTHLY'];
        $preview = $t['client']->post('/subscription/change-plan/preview', $input);
        $this->assertSame('NEXT_RENEWAL', $preview->json('when'));
        $changed = $t['client']->post('/subscription/change-plan', $input + ['quoteToken' => $preview->json('quoteToken')]);
        $changed->assertOk();
        $this->assertSame('YEARLY', $changed->json('subscription.cycle'));
        $this->assertNull($changed->json('prorationInvoice'));
        $this->assertEquals(419, $this->pendenteRemoto($t)['value']);
    }

    public function test_mensal_para_anual_tem_previa_estavel_e_renovacao_no_ano_seguinte(): void
    {
        $t = $this->ativo();
        $input = ['planCode' => 'PROFISSIONAL', 'cycle' => 'YEARLY'];
        $preview = $t['client']->post('/subscription/change-plan/preview', $input);
        $repeated = $t['client']->post('/subscription/change-plan/preview', $input);
        $this->assertSame($preview->json('quoteToken'), $repeated->json('quoteToken'));
        $r = $t['client']->post('/subscription/change-plan', $input + ['quoteToken' => $preview->json('quoteToken')]);
        $r->assertOk();
        $this->assertSame($preview->json('prorationAmount'), $r->json('prorationInvoice.value'));
        $s = $this->sub($t);
        $this->assertSame(B::isoOf(B::addCycle(B::dateOf(B::todaySP()), 'YEARLY')), B::isoOf($s->currentPeriodEnd));
        $this->assertSame(B::isoOf($s->currentPeriodEnd), $this->gateway()->getSubscription($s->asaasSubscriptionId)['nextDueDate']);
        $this->assertCount(0, array_filter($this->gateway()->subscriptionPayments($s->asaasSubscriptionId), static fn ($p) => $p['status'] === 'PENDING'));
    }

    public function test_falha_remota_nao_muda_plano_e_retry_reaproveita_cobranca(): void
    {
        $t = $this->ativo();
        FalhaSimulatedGateway::$falhas['updateSubscription'] = self::falhaTemporaria();
        $input = ['planCode' => 'BUSINESS', 'cycle' => 'MONTHLY'];
        $t['client']->post('/subscription/change-plan', $input)->assertStatus(502);
        $this->assertSame('PROFISSIONAL', $t['client']->get('/subscription')->json('subscription.plan.code'));
        $inv = PlatformInvoice::admin()->where('tenantId', $t['tenant']->id)->where('kind', 'PRORATION')->firstOrFail();
        $remote = $this->gateway()->getSubscription($this->sub($t)->asaasSubscriptionId);
        app(WebhooksService::class)->ingest(['scope' => 'PLATFORM', 'payload' => ['id' => 'evt_'.self::uid(), 'event' => 'SUBSCRIPTION_UPDATED', 'subscription' => $remote]], ['inline' => 'await']);
        $retry = $t['client']->post('/subscription/change-plan', $input);
        $retry->assertOk();
        $this->assertSame($inv->id, $retry->json('prorationInvoice.id'));
        $this->assertSame(1, PlatformInvoice::admin()->where('tenantId', $t['tenant']->id)->where('kind', 'PRORATION')->count());
    }

    public function test_upgrade_atualiza_renovacao_sem_reescrever_dividas(): void
    {
        $t = $this->ativo();
        $s = $this->sub($t);
        $gw = $this->gateway();
        $old = $gw->createPayment(['customer' => $s->asaasCustomerId, 'billingType' => 'PIX', 'value' => 123, 'dueDate' => '2026-01-10', 'externalReference' => "old-debt:{$s->id}"]);
        PlatformInvoice::admin()->create(['subscriptionId' => $s->id, 'tenantId' => $s->tenantId, 'asaasPaymentId' => $old['id'], 'status' => 'OVERDUE', 'value' => 123, 'dueDate' => B::dateOf($old['dueDate']), 'kind' => 'SUBSCRIPTION']);
        $next = $this->pendenteRemoto($t);
        $t['client']->post('/subscription/change-plan', ['planCode' => 'BUSINESS', 'cycle' => 'MONTHLY'])->assertOk();
        $this->assertEquals(419, $gw->getPayment($next['id'])['value']);
        $this->assertSame('419.00', B::fixed2(PlatformInvoice::admin()->where('asaasPaymentId', $next['id'])->firstOrFail()->value));
        $this->assertEquals(123, $gw->getPayment($old['id'])['value']);
    }

    public function test_catalogo_preserva_contratado_e_preco_agendado_preserva_periodo(): void
    {
        $t = $this->ativo();
        $svc = app(SubscriptionService::class);
        $plan = $this->planoFixture('BILL', '900.00');
        $svc->changePlan($t['tenant']->id, ['planCode' => $plan->code, 'cycle' => 'MONTHLY', 'when' => 'NOW_NO_CHARGE'], 'ADMIN');
        app(PlansService::class)->update($plan->id, ['prices' => [['cycle' => 'MONTHLY', 'value' => '950.00']]]);
        $this->assertSame('900.00', $t['client']->get('/subscription')->json('subscription.value'));
        $svc->changePlan($t['tenant']->id, ['planCode' => 'BUSINESS', 'cycle' => 'MONTHLY', 'when' => 'NEXT_RENEWAL', 'customPrice' => '600.00'], 'ADMIN');
        $current = $t['client']->get('/subscription')->json('subscription');
        $this->assertSame('900.00', $current['value']);
        $this->assertNull($current['customPrice']);
        $this->assertSame('600.00', $current['pendingPrice']);
        $this->sub($t)->update(['pendingChangeAt' => Carbon::now()->subSecond()]);
        $svc->applyScheduled();
        $this->assertSame('600.00', $t['client']->get('/subscription')->json('subscription.value'));
    }

    public function test_falha_ao_cancelar_nao_confirma_local_e_cancelamento_elimina_renovacao(): void
    {
        $t = $this->ativo();
        FalhaSimulatedGateway::$falhas['updateSubscription'] = self::falhaTemporaria();
        $t['client']->post('/subscription/cancel', ['reason' => 'Teste'])->assertStatus(502);
        $this->assertNull($this->sub($t)->cancelAt);
        $t['client']->post('/subscription/cancel', ['reason' => 'Teste'])->assertOk();
        $this->assertCount(0, array_filter($this->gateway()->subscriptionPayments($this->sub($t)->asaasSubscriptionId), static fn ($p) => $p['status'] === 'PENDING'));
        $this->assertSame(0, PlatformInvoice::admin()->where('tenantId', $t['tenant']->id)->where('status', 'PENDING')->count());
    }

    public function test_cancelamento_mantem_dividas_e_nova_contratacao_exige_quitar_as_duas(): void
    {
        $t = $this->ativo();
        $s = $this->sub($t);
        $invoice = PlatformInvoice::admin()->where('tenantId', $t['tenant']->id)->where('status', 'PENDING')->firstOrFail();
        $this->gateway()->updatePayment($invoice->asaasPaymentId, ['dueDate' => '2026-01-10']);
        $sa = $t['sa']['client'];
        $sa->post("/superadmin/invoices/{$invoice->id}/simulate", ['event' => 'PAYMENT_OVERDUE']);
        $s->update(['currentPeriodEnd' => B::dateOf('2026-01-10')]);
        $t['client']->post('/subscription/cancel', ['reason' => 'Encerramento'])->assertOk();
        $this->assertSame('CANCELED', $this->sub($t)->status);
        $this->assertSame('OVERDUE', PlatformInvoice::admin()->findOrFail($invoice->id)->status);
        $this->assertNotTrue($this->gateway()->getPayment($invoice->asaasPaymentId)['deleted'] ?? null);
        $co = $t['client']->post('/subscription/checkout', $this->corpo());
        $co->assertOk();
        $sa->post("/superadmin/invoices/{$co->json('invoice.id')}/simulate", ['event' => 'PAYMENT_RECEIVED']);
        $this->assertSame('PENDING_PAYMENT', $this->sub($t)->status);
        $sa->post("/superadmin/invoices/{$invoice->id}/simulate", ['event' => 'PAYMENT_RECEIVED']);
        $this->assertSame('ACTIVE', $this->sub($t)->status);
        $this->assertSame('ACTIVE', $t['client']->get('/subscription')->json('tenant.status'));
    }

    public function test_reajuste_mantem_preco_atual_e_prepara_proxima_fatura(): void
    {
        $t = $this->ativo();
        $plans = app(PlansService::class);
        $plan = $this->planoFixture('REPRICE', '700.00');
        app(SubscriptionService::class)->changePlan($t['tenant']->id, ['planCode' => $plan->code, 'cycle' => 'MONTHLY', 'when' => 'NOW_NO_CHARGE'], 'ADMIN');
        $updated = $plans->update($plan->id, ['prices' => [['cycle' => 'MONTHLY', 'value' => '800.00']], 'applyPriceToExisting' => true]);
        $result = $plans->repriceBatch($plan->id, $updated['reprice']['id']);
        $this->assertSame([1, 0, 0, 'COMPLETED'], [$result['scheduled'], $result['skipped'], $result['failed'], $result['status']]);
        $s = $this->sub($t);
        $this->assertSame('700.00', B::fixed2($s->contractedPrice));
        $this->assertSame('800.00', B::fixed2($s->pendingPrice));
        $this->assertEquals(800, $this->pendenteRemoto($t)['value']);
    }

    public function test_pagamento_avulso_nao_ativa_e_eventos_posteriores_nao_regridem(): void
    {
        $t = $this->trialMes();
        $s = $this->sub($t);
        $inv = PlatformInvoice::admin()->create(['subscriptionId' => $s->id, 'tenantId' => $s->tenantId, 'kind' => 'MANUAL', 'asaasPaymentId' => 'pay_'.self::uid(), 'status' => 'PENDING', 'value' => 100, 'dueDate' => B::dateOf(B::todaySP())]);
        $payment = ['id' => $inv->asaasPaymentId, 'customer' => '', 'value' => 100, 'billingType' => 'PIX', 'dueDate' => B::todaySP(), 'status' => 'RECEIVED'];
        $this->assertSame('PROCESSED', $this->evento($payment, 'PAYMENT_RECEIVED')->status);
        $this->assertSame('TRIAL', $this->sub($t)->status);
        $this->assertSame('IGNORED_STALE', $this->evento(['status' => 'OVERDUE'] + $payment, 'PAYMENT_OVERDUE')->status);
        $this->assertSame('RECEIVED', PlatformInvoice::admin()->findOrFail($inv->id)->status);
    }

    public function test_indisponibilidade_na_conciliacao_nao_cancela_cobrancas_locais(): void
    {
        $t = $this->ativo();
        $next = $this->pendenteRemoto($t);
        FalhaSimulatedGateway::$falhas['listPayments'] = static fn () => null;
        FalhaSimulatedGateway::$falhas['getPayment'] = self::falhaTemporaria();
        ReconciliationRun::admin()->where('status', 'RUNNING')->update(['status' => 'FAILED', 'finishedAt' => Carbon::now()]);
        $run = app(ReconcileService::class)->start('PLATFORM');
        $this->assertSame('FAILED', $run->status);
        $this->assertSame('PENDING', PlatformInvoice::admin()->where('asaasPaymentId', $next['id'])->firstOrFail()->status);
    }

    public function test_pagamento_mantem_notificacao_unica_no_reprocessamento(): void
    {
        $t = $this->escritorio();
        $sub = $this->sub($t);
        $sub->update(['status' => 'ACTIVE', 'isComplimentary' => false]);
        $invoice = PlatformInvoice::admin()->create(['tenantId' => $t['tenant']->id, 'subscriptionId' => $sub->id, 'kind' => 'SUBSCRIPTION', 'value' => '100.00', 'dueDate' => B::dateOf(B::todaySP()), 'status' => 'PENDING', 'asaasPaymentId' => 'pay_opr_'.self::uid()]);
        $event = WebhookEvent::admin()->create(['provider' => 'SYNTHETIC', 'externalId' => 'evt_opr_'.self::uid(), 'scope' => 'PLATFORM', 'eventType' => 'PAYMENT_RECEIVED', 'tenantId' => $t['tenant']->id, 'payload' => ['payment' => ['id' => $invoice->asaasPaymentId, 'status' => 'RECEIVED', 'value' => 100, 'netValue' => 95, 'billingType' => 'PIX', 'dueDate' => B::todaySP(), 'paymentDate' => B::todaySP()]]]);
        $webhooks = app(WebhooksService::class);
        $webhooks->process($event->id);
        $this->assertSame('PROCESSED', WebhookEvent::admin()->findOrFail($event->id)->status);
        $this->assertSame('RECEIVED', PlatformInvoice::admin()->findOrFail($invoice->id)->status);
        $where = fn () => OutboundMessage::admin()->where('tenantId', $t['tenant']->id)->where('template', 'invoice-paid')->where('to', $t['email']);
        $this->assertSame(1, $where()->count());
        $webhooks->process($event->id);
        $this->assertSame(1, $where()->count());
    }
}
