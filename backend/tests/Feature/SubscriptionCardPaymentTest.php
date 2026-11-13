<?php

namespace Tests\Feature;

use App\Models\AuditLog;
use App\Models\PlatformInvoice;
use App\Models\WebhookEvent;
use App\Modules\Asaas\AsaasService;
use App\Modules\Asaas\AsaasUpstreamError;
use App\Modules\Asaas\WebhooksService;
use Illuminate\Support\Facades\Redis;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

require_once __DIR__.'/PlanosFixtures.php';

/**
 * Pagamento da fatura do plano com o cartão digitado no Orvya (`POST /subscription/invoices/:id/card`): usa o
 * `payWithCreditCard` do Asaas sem tokenização, mantém a assinatura como está e não guarda nada do cartão.
 */
class SubscriptionCardPaymentTest extends TestCase
{
    use PlanosFixtures;

    /** Cartões de teste do sandbox do Asaas: aprovado e recusado. */
    private const APROVADO = '4539656048392220';

    private const RECUSADO = '5184019740373151';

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

    private function cartao(string $numero = self::APROVADO, array $ajuste = []): array
    {
        return array_replace_recursive([
            'card' => ['holderName' => 'Maria Titular', 'number' => $numero, 'expiryMonth' => '12', 'expiryYear' => (string) ((int) date('Y') + 2), 'ccv' => '737'],
            'holder' => ['cpfCnpj' => '529.982.247-25', 'phone' => '(45) 99809-4531', 'postalCode' => '85851-000', 'addressNumber' => '100'],
        ], $ajuste);
    }

    /** Contratação aguardando o pagamento da 1ª fatura. */
    private function contratacao(string $billingType = 'CREDIT_CARD'): array
    {
        $t = $this->trial();
        $co = $t['client']->post('/subscription/checkout', $this->corpo('PROFISSIONAL', 'MONTHLY', $billingType));
        $co->assertOk();
        $this->assertNotNull($co->json('invoice.id'));

        return $t + ['invoice' => (string) $co->json('invoice.id')];
    }

    private function pagar(array $t, array $corpo): TestResponse
    {
        return $t['client']->post("/subscription/invoices/{$t['invoice']}/card", $corpo);
    }

    /** @return list<string> */
    private function resultadosAuditados(string $invoiceId): array
    {
        return AuditLog::admin()->where('action', 'subscription.invoice.card')->where('entityId', $invoiceId)->orderBy('createdAt')->get()
            ->map(static fn ($a) => $a->after['result'] ?? null)->all();
    }

    public function test_cartao_aprovado_paga_a_fatura_ativa_o_plano_e_nao_guarda_o_cartao(): void
    {
        $t = $this->contratacao();
        $this->assertTrue($t['client']->get('/subscription')->json('cardInApp'));

        $r = $this->pagar($t, $this->cartao());
        $r->assertOk();
        $this->assertSame('PAID', $r->json('outcome'));
        $this->assertSame('ACTIVE', $r->json('subscription.status'));
        $this->assertSame('CONFIRMED', $r->json('invoice.status'));
        $this->assertSame('CREDIT_CARD', $r->json('invoice.billingType'));
        $this->assertSame('ACTIVE', $this->tenantRow($t)->status);

        // A recorrência no Asaas continua como estava (cartão = UNDEFINED, sem cartão salvo): só a cobrança foi paga.
        $s = $this->sub($t);
        $this->assertSame('CREDIT_CARD', $s->billingType);
        $this->assertSame('UNDEFINED', $this->gateway()->getSubscription($s->asaasSubscriptionId)['billingType']);

        // Nada do cartão no Orvya: nem na resposta, nem nos eventos internos, nem na auditoria.
        $this->assertStringNotContainsString(self::APROVADO, $r->getContent());
        $this->assertStringNotContainsString('creditCard', $r->getContent());
        $pagamento = PlatformInvoice::admin()->findOrFail($t['invoice'])->asaasPaymentId;
        $eventos = WebhookEvent::admin()->where('paymentRef', $pagamento)->get();
        $this->assertNotEmpty($eventos);
        foreach ($eventos as $evento) {
            $payload = json_encode($evento->payload);
            $this->assertStringNotContainsString(self::APROVADO, $payload);
            $this->assertStringNotContainsString('creditCard', $payload);
        }
        $this->assertSame(['APPROVED'], $this->resultadosAuditados($t['invoice']));
        $this->assertStringNotContainsString(self::APROVADO, json_encode(AuditLog::admin()->where('tenantId', $t['tenant']->id)->get()->toArray()));
    }

    public function test_cartao_recusado_mantem_a_fatura_em_aberto_e_aceita_outro_cartao(): void
    {
        $t = $this->contratacao();
        $r = $this->pagar($t, $this->cartao(self::RECUSADO));
        $r->assertStatus(422);
        $this->assertSame('CARD_DECLINED', $r->json('error.code'));
        $this->assertStringContainsString('Transação não autorizada', $r->json('error.message'));
        $this->assertStringNotContainsString(self::RECUSADO, $r->getContent());
        $this->assertSame('PENDING', PlatformInvoice::admin()->findOrFail($t['invoice'])->status);
        $this->assertSame('PENDING_PAYMENT', $this->sub($t)->status);

        $ok = $this->pagar($t, $this->cartao());
        $ok->assertOk();
        $this->assertSame('PAID', $ok->json('outcome'));
        $this->assertSame(['DECLINED', 'APPROVED'], $this->resultadosAuditados($t['invoice']));
    }

    public function test_dados_invalidos_sao_recusados_antes_do_asaas_sem_ecoar_o_cartao(): void
    {
        $t = $this->contratacao();
        $casos = [
            'card.number' => $this->cartao('4539656048392221'),
            'card.expiryMonth' => $this->cartao(self::APROVADO, ['card' => ['expiryMonth' => '01', 'expiryYear' => '2020']]),
            'card.ccv' => $this->cartao(self::APROVADO, ['card' => ['ccv' => '12']]),
            'holder.cpfCnpj' => $this->cartao(self::APROVADO, ['holder' => ['cpfCnpj' => '111.111.111-11']]),
            'holder.phone' => $this->cartao(self::APROVADO, ['holder' => ['phone' => '9988']]),
            'holder.postalCode' => $this->cartao(self::APROVADO, ['holder' => ['postalCode' => '858']]),
        ];
        foreach ($casos as $campo => $corpo) {
            $r = $this->pagar($t, $corpo);
            $r->assertStatus(422);
            $this->assertSame('VALIDATION_ERROR', $r->json('error.code'), $campo);
            $this->assertContains($campo, array_column($r->json('error.details.fieldErrors'), 'path'), $campo);
            $this->assertStringNotContainsString('453965604839222', $r->getContent());
        }
        // Validação não chega ao Asaas nem consome tentativas: o cartão certo ainda paga.
        $this->assertSame([], $this->resultadosAuditados($t['invoice']));
        $this->pagar($t, $this->cartao())->assertOk();
    }

    public function test_fatura_de_outro_escritorio_paga_ou_em_analise_nao_aceita_cartao(): void
    {
        $t = $this->contratacao();
        $outro = $this->trial();
        $outro['client']->post("/subscription/invoices/{$t['invoice']}/card", $this->cartao())->assertStatus(404);

        PlatformInvoice::admin()->where('id', $t['invoice'])->update(['status' => 'AWAITING_RISK_ANALYSIS']);
        $this->assertSame('PAYMENT_IN_ANALYSIS', $this->pagar($t, $this->cartao())->assertStatus(409)->json('error.code'));

        PlatformInvoice::admin()->where('id', $t['invoice'])->update(['status' => 'PENDING']);
        $this->pagar($t, $this->cartao())->assertOk();
        $this->assertSame('INVOICE_NOT_PAYABLE', $this->pagar($t, $this->cartao())->assertStatus(409)->json('error.code'));
    }

    public function test_fatura_emitida_para_pix_pode_ser_paga_com_cartao_sem_mudar_a_forma_do_plano(): void
    {
        $t = $this->contratacao('PIX');
        $s = $this->sub($t);
        $this->assertSame('PIX', PlatformInvoice::admin()->findOrFail($t['invoice'])->billingType);

        $r = $this->pagar($t, $this->cartao());
        $r->assertOk();
        $this->assertSame('PAID', $r->json('outcome'));
        $this->assertSame('PIX', $this->sub($t)->billingType);
        $this->assertSame('PIX', $this->gateway()->getSubscription($s->asaasSubscriptionId)['billingType']);
    }

    public function test_resposta_inconclusiva_bloqueia_nova_tentativa_ate_confirmar_a_cobranca(): void
    {
        $t = $this->contratacao();
        FalhaSimulatedGateway::$falhas['payWithCreditCard'] = static fn () => throw AsaasUpstreamError::make('Não foi possível completar a resposta do Asaas.', null, network: true);

        $r = $this->pagar($t, $this->cartao());
        $r->assertStatus(502);
        $this->assertSame('CARD_PAYMENT_UNCERTAIN', $r->json('error.code'));
        $this->assertSame('PENDING', PlatformInvoice::admin()->findOrFail($t['invoice'])->status);

        // Sem resposta conclusiva, outra tentativa poderia cobrar duas vezes: espera a cobrança mostrar o resultado.
        $this->assertSame('CARD_PAYMENT_VERIFYING', $this->pagar($t, $this->cartao())->assertStatus(409)->json('error.code'));

        Redis::connection()->del("card:verify:{$t['invoice']}");
        $this->assertSame('PAID', $this->pagar($t, $this->cartao())->assertOk()->json('outcome'));
        $this->assertSame(['UNCERTAIN', 'APPROVED'], $this->resultadosAuditados($t['invoice']));
    }

    public function test_resposta_perdida_depois_do_pagamento_e_confirmada_pela_cobranca(): void
    {
        $t = $this->contratacao();
        FalhaSimulatedGateway::$falhas['payWithCreditCard.depois'] = static fn () => throw AsaasUpstreamError::make('Erro 504 no Asaas', ['status' => 504], ambiguous: true);

        $r = $this->pagar($t, $this->cartao());
        $r->assertOk();
        $this->assertSame('PAID', $r->json('outcome'));
        $this->assertSame('ACTIVE', $this->sub($t)->status);
    }

    public function test_limita_tentativas_de_cartao_por_escritorio(): void
    {
        $t = $this->contratacao();
        for ($i = 0; $i < 5; $i++) {
            $this->pagar($t, $this->cartao(self::RECUSADO))->assertStatus(422);
        }
        $r = $this->pagar($t, $this->cartao());
        $r->assertStatus(429);
        $this->assertSame('RATE_LIMITED', $r->json('error.code'));
        $this->assertStringContainsString('cartão', $r->json('error.message'));
        $this->assertSame('PENDING', PlatformInvoice::admin()->findOrFail($t['invoice'])->status);
    }

    public function test_webhook_nao_grava_o_token_do_cartao(): void
    {
        $saved = app(WebhooksService::class)->ingest(['scope' => 'PLATFORM', 'payload' => [
            'id' => 'evt_card_'.self::uid(), 'event' => 'PAYMENT_UPDATED',
            'payment' => ['id' => 'pay_card_'.self::uid(), 'status' => 'CONFIRMED', 'creditCard' => ['creditCardNumber' => '8829', 'creditCardBrand' => 'MASTERCARD', 'creditCardToken' => 'tok-nao-gravar']],
        ]], ['inline' => false]);
        $evento = WebhookEvent::admin()->findOrFail($saved['id']);
        // jsonb não preserva a ordem das chaves.
        $this->assertEquals(['creditCardNumber' => '8829', 'creditCardBrand' => 'MASTERCARD'], $evento->payload['payment']['creditCard']);
        $this->assertStringNotContainsString('tok-nao-gravar', json_encode($evento->payload));
    }
}
