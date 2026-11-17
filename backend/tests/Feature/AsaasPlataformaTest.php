<?php

namespace Tests\Feature;

use App\Core\Errors\AppError;
use App\Models\AuditLog;
use App\Models\Plan;
use App\Models\PlatformInvoice;
use App\Models\ReconciliationItem;
use App\Models\Subscription;
use App\Models\WebhookEvent;
use App\Modules\Asaas\AsaasClient;
use App\Modules\Asaas\AsaasService;
use App\Modules\Asaas\RealAsaasGateway;
use App\Modules\Asaas\WebhooksService;
use App\Modules\Subscription\BillingUtil as B;
use Illuminate\Http\Client\Request as HttpRequest;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Tests\TestCase;

require_once __DIR__.'/PlanosFixtures.php';

/**
 * Revisão da integração "Asaas da plataforma" (14/11/2026): chave do servidor × ambiente, eventos desconhecidos,
 * cliente de outro ambiente na contratação e validação do evento recebido. Revisão de 16/11/2026: simulação no
 * Sandbox, linha digitável depois de outro vencimento, PIX e boleto de outro ambiente, evento sem id da cobrança ou da
 * assinatura e contratação pendente de outro ambiente. Nunca chama o Asaas real.
 */
class AsaasPlataformaTest extends TestCase
{
    use PlanosFixtures;

    private const PROD_KEY = '$aact_prod_chave-do-servidor-9876';

    private const HMLG_KEY = '$aact_hmlg_chave-do-servidor-5432';

    protected function setUp(): void
    {
        parent::setUp();
        Http::preventStrayRequests();
        AsaasClient::$retryDelaysMs = [1, 1, 1];
    }

    protected function tearDown(): void
    {
        AsaasClient::$retryDelaysMs = [1000, 4000, 10000];
        parent::tearDown();
    }

    // ---------------------------------------------------------------- chave do servidor × ambiente

    public function test_chave_do_servidor_sem_url_usa_o_ambiente_do_prefixo_da_chave(): void
    {
        $asaas = app(AsaasService::class);
        Http::fake([
            'api.asaas.com/v3/finance/balance' => Http::response(['balance' => 10]),
            'api.asaas.com/v3/wallets/' => Http::response(['data' => [['id' => 'wal_prod']]]),
            'api-sandbox.asaas.com/v3/finance/balance' => Http::response(['balance' => 1]),
            'api-sandbox.asaas.com/v3/wallets/' => Http::response(['data' => [['id' => 'wal_hmlg']]]),
        ]);

        config(['orvya.asaas.api_key' => self::PROD_KEY, 'orvya.asaas.api_url' => '']);
        $c = $asaas->platformConfig();
        $this->assertSame(['PRODUCTION', 'env', AsaasClient::ASAAS_URLS['PRODUCTION']], [$c['mode'], $c['source'], $c['baseUrl']]);
        $gw = $asaas->platform();
        $this->assertInstanceOf(RealAsaasGateway::class, $gw);
        $this->assertSame('PRODUCTION', $gw->mode);
        $this->assertSame('wal_prod', $gw->test()['walletId']);

        config(['orvya.asaas.api_key' => self::HMLG_KEY, 'orvya.asaas.api_url' => '  ']);
        $this->assertSame('SANDBOX', $asaas->platformConfig()['mode']);
        $this->assertSame('wal_hmlg', $asaas->platform()->test()['walletId']);

        Http::assertSent(static fn (HttpRequest $q) => str_starts_with($q->url(), 'https://api.asaas.com/v3/') && $q->header('access_token')[0] === self::PROD_KEY);
        Http::assertNotSent(static fn (HttpRequest $q) => str_starts_with($q->url(), 'https://api-sandbox.asaas.com/') && $q->header('access_token')[0] === self::PROD_KEY);
    }

    public function test_url_do_servidor_com_barra_final_nao_duplica_a_barra_dos_caminhos(): void
    {
        Http::fake([
            'api-sandbox.asaas.com/v3/finance/balance' => Http::response(['balance' => 1]),
            'api-sandbox.asaas.com/v3/wallets/' => Http::response(['data' => [['id' => 'wal_hmlg']]]),
        ]);
        config(['orvya.asaas.api_key' => self::HMLG_KEY, 'orvya.asaas.api_url' => AsaasClient::ASAAS_URLS['SANDBOX'].'/ ']);
        $asaas = app(AsaasService::class);
        $this->assertSame(['SANDBOX', AsaasClient::ASAAS_URLS['SANDBOX']], [$asaas->platformConfig()['mode'], $asaas->platformConfig()['baseUrl']]);
        $this->assertSame('wal_hmlg', $asaas->platform()->test()['walletId']);
        Http::assertSent(static fn (HttpRequest $q) => $q->url() === 'https://api-sandbox.asaas.com/v3/finance/balance');
        Http::assertNotSent(static fn (HttpRequest $q) => str_contains($q->url(), 'v3//'));
    }

    public function test_chave_do_servidor_de_outro_ambiente_e_recusada_antes_de_chamar_o_asaas_sem_expor_a_chave(): void
    {
        Http::fake();
        $asaas = app(AsaasService::class);
        config(['orvya.asaas.api_key' => self::PROD_KEY, 'orvya.asaas.api_url' => AsaasClient::ASAAS_URLS['SANDBOX']]);
        try {
            $asaas->platform();
            $this->fail('devia recusar a chave de produção com a URL do Sandbox');
        } catch (AppError $e) {
            $this->assertSame(409, $e->status);
            $this->assertSame('ASAAS_ENV_MISMATCH', $e->errorCode);
            $this->assertStringContainsString('ASAAS_API_URL', $e->getMessage());
            $this->assertStringNotContainsString('chave-do-servidor', $e->getMessage());
        }

        config(['orvya.asaas.api_key' => self::HMLG_KEY, 'orvya.asaas.api_url' => AsaasClient::ASAAS_URLS['PRODUCTION']]);
        $sa = $this->createSuperAdmin();
        $r = $sa['client']->post('/superadmin/integrations/asaas/test');
        $r->assertOk();
        $this->assertFalse($r->json('ok'));
        $this->assertSame('ASAAS_ENV_MISMATCH', $r->json('code'));
        $this->assertStringNotContainsString('chave-do-servidor', $r->getContent());
        Http::assertNothingSent();
    }

    // ---------------------------------------------------------------- webhooks da plataforma

    /** @return array{0: Subscription, 1: array<string, mixed>} */
    private function remoteSubscription(): array
    {
        $t = $this->createTenantWithOwner();
        $sub = Subscription::admin()->create(['tenantId' => $t['tenant']->id, 'planId' => Plan::admin()->firstOrFail()->id, 'cycle' => 'MONTHLY', 'status' => 'ACTIVE', 'isComplimentary' => false, 'asaasSubscriptionId' => 'sub_rev_'.self::uid()]);
        $payment = ['id' => 'pay_rev_'.self::uid(), 'subscription' => $sub->asaasSubscriptionId, 'value' => 100, 'netValue' => 98, 'billingType' => 'PIX', 'dueDate' => '2026-11-20', 'paymentDate' => '2026-11-14'];

        return [$sub, $payment];
    }

    /** @param array<string, mixed> $payment */
    private function deliver(string $event, array $payment, ?string $id = null): array
    {
        return app(WebhooksService::class)->ingest(['scope' => 'PLATFORM', 'payload' => ['id' => $id ?? 'evt_rev_'.self::uid(), 'event' => $event, 'dateCreated' => '2026-11-14 10:00:00', 'payment' => $payment]], ['inline' => 'await']);
    }

    public function test_evento_desconhecido_da_plataforma_e_ignorado_sem_criar_fatura(): void
    {
        [$sub, $payment] = $this->remoteSubscription();
        $r = $this->deliver('PAYMENT_ANTICIPATED', $payment + ['status' => 'RECEIVED']);
        $this->assertFalse($r['duplicate']);
        $this->assertSame('IGNORED', WebhookEvent::admin()->findOrFail($r['id'])->status);
        $this->assertSame(0, PlatformInvoice::admin()->where('asaasPaymentId', $payment['id'])->count());

        // O evento assinado segue criando a fatura pelo mesmo pipeline.
        $created = $this->deliver('PAYMENT_CREATED', $payment + ['status' => 'PENDING']);
        $this->assertSame('PROCESSED', WebhookEvent::admin()->findOrFail($created['id'])->status);
        $this->assertSame($sub->id, PlatformInvoice::admin()->where('asaasPaymentId', $payment['id'])->firstOrFail()->subscriptionId);
    }

    public function test_mesmo_evento_reentregue_nao_duplica_nem_regride_a_fatura_paga(): void
    {
        [, $payment] = $this->remoteSubscription();
        $this->deliver('PAYMENT_CREATED', $payment + ['status' => 'PENDING']);
        $eventId = 'evt_rev_'.self::uid();
        $first = $this->deliver('PAYMENT_RECEIVED', $payment + ['status' => 'RECEIVED'], $eventId);
        $this->assertSame('PROCESSED', WebhookEvent::admin()->findOrFail($first['id'])->status);
        $this->assertSame(['duplicate' => true, 'id' => null], $this->deliver('PAYMENT_RECEIVED', $payment + ['status' => 'RECEIVED'], $eventId));
        // Outra entrega (id novo) de um estado anterior não desfaz o pagamento.
        $late = $this->deliver('PAYMENT_OVERDUE', $payment + ['status' => 'OVERDUE']);
        $this->assertSame('IGNORED_STALE', WebhookEvent::admin()->findOrFail($late['id'])->status);
        $inv = PlatformInvoice::admin()->where('asaasPaymentId', $payment['id'])->firstOrFail();
        $this->assertSame('RECEIVED', $inv->status);
        $this->assertSame(1, WebhookEvent::admin()->where('provider', 'ASAAS')->where('externalId', $eventId)->count());
        $this->assertSame(1, AuditLog::admin()->where('entityId', $inv->id)->where('action', 'billing.invoice.paid')->count());
    }

    public function test_evento_com_id_ou_tipo_nao_textual_e_recusado_com_400(): void
    {
        $webhooks = app(WebhooksService::class);
        foreach ([['id' => ['evt_x'], 'event' => 'PAYMENT_RECEIVED'], ['id' => 'evt_'.self::uid(), 'event' => ['PAYMENT_RECEIVED']], ['id' => 'evt_'.self::uid(), 'event' => 7]] as $payload) {
            try {
                $webhooks->ingest(['scope' => 'PLATFORM', 'payload' => $payload + ['payment' => ['id' => 'pay_x']]], ['inline' => false]);
                $this->fail('devia recusar o evento');
            } catch (AppError $e) {
                $this->assertSame(400, $e->status);
                $this->assertSame('INVALID_PAYLOAD', $e->errorCode);
            }
        }
        // Pela rota pública, com o token certo, a resposta é 400 (antes: 500 por conversão de lista em texto).
        $r = $this->call('POST', '/api/v1/webhooks/asaas/platform', [], [], [], ['CONTENT_TYPE' => 'application/json', 'HTTP_ACCEPT' => 'application/json', 'HTTP_ASAAS_ACCESS_TOKEN' => (string) config('orvya.asaas.webhook_token')], (string) json_encode(['id' => ['a' => 1], 'event' => 'PAYMENT_RECEIVED']));
        $r->assertStatus(400);
        $this->assertSame('INVALID_PAYLOAD', $r->json('error.code'));
        // Referência de cobrança não textual não vai para `paymentRef`.
        $ok = $webhooks->ingest(['scope' => 'PLATFORM', 'payload' => ['id' => 'evt_'.self::uid(), 'event' => 'PAYMENT_UPDATED', 'payment' => ['id' => ['x']]]], ['inline' => false]);
        $this->assertNull(WebhookEvent::admin()->findOrFail($ok['id'])->paymentRef);
    }

    // ---------------------------------------------------------------- cliente de outro ambiente na contratação

    /**
     * Asaas Sandbox falso: cliente, assinatura e a 1ª cobrança; `PUT /customers/{removido}` responde 404.
     *
     * @return array{customer: string, subscription: string}
     */
    private function fakeSandbox(string $removedCustomer = ''): array
    {
        $ids = ['customer' => 'cus_rev_'.self::uid(), 'subscription' => 'sub_rev_'.self::uid(), 'payment' => 'pay_rev_'.self::uid()];
        $state = ['value' => null];
        Http::fake(static function (HttpRequest $q) use (&$state, $removedCustomer, $ids) {
            $path = (string) parse_url($q->url(), PHP_URL_PATH);
            $m = $q->method();
            if ($m === 'PUT' && $removedCustomer !== '' && $path === "/v3/customers/$removedCustomer") {
                return Http::response(['errors' => [['code' => 'not_found', 'description' => 'Cliente não encontrado.']]], 404);
            }
            if ($m === 'POST' && $path === '/v3/customers') {
                return Http::response(['id' => $ids['customer']]);
            }
            if ($m === 'GET' && $path === '/v3/subscriptions') {
                return Http::response(['data' => [], 'hasMore' => false]);
            }
            if ($m === 'POST' && $path === '/v3/subscriptions') {
                $state['value'] = $q['value'];

                return Http::response(['id' => $ids['subscription'], 'customer' => $q['customer'], 'cycle' => $q['cycle'], 'value' => $q['value'], 'status' => 'ACTIVE', 'nextDueDate' => $q['nextDueDate'], 'externalReference' => $q['externalReference']]);
            }
            if ($m === 'GET' && $path === "/v3/subscriptions/{$ids['subscription']}/payments") {
                return Http::response(['data' => [['id' => $ids['payment'], 'customer' => $ids['customer'], 'subscription' => $ids['subscription'], 'value' => $state['value'], 'billingType' => 'UNDEFINED', 'status' => 'PENDING', 'dueDate' => '2026-11-20', 'invoiceUrl' => 'https://sandbox.asaas.com/i/rev']], 'hasMore' => false]);
            }

            return Http::response(['errors' => [['code' => 'unexpected', 'description' => "$m $path"]]], 400);
        });
        config(['orvya.asaas.api_key' => self::HMLG_KEY, 'orvya.asaas.api_url' => AsaasClient::ASAAS_URLS['SANDBOX']]);

        return $ids;
    }

    public function test_contratacao_com_cliente_do_simulado_cria_cliente_na_conta_real(): void
    {
        $t = $this->trial();
        $old = 'sim_cus_'.self::uid();
        $this->sub($t)->update(['asaasCustomerId' => $old]);
        $ids = $this->fakeSandbox();
        $r = $t['client']->post('/subscription/checkout', $this->corpo());
        $r->assertOk();
        $this->assertFalse($r->json('simulated'));
        $sub = $this->sub($t);
        $this->assertSame($ids['customer'], $sub->asaasCustomerId);
        $this->assertSame($ids['subscription'], $sub->asaasSubscriptionId);
        $this->assertSame('PENDING', PlatformInvoice::admin()->where('subscriptionId', $sub->id)->firstOrFail()->status);
        Http::assertNotSent(static fn (HttpRequest $q) => str_contains($q->url(), $old));
        Http::assertSent(static fn (HttpRequest $q) => $q->method() === 'POST' && str_ends_with((string) parse_url($q->url(), PHP_URL_PATH), '/customers') && $q['cpfCnpj'] === '52998224725');
    }

    public function test_contratacao_com_cliente_removido_no_asaas_cria_outro_cliente(): void
    {
        $t = $this->trial();
        $removed = 'cus_rev_'.self::uid();
        $this->sub($t)->update(['asaasCustomerId' => $removed]);
        $ids = $this->fakeSandbox($removed);
        $t['client']->post('/subscription/checkout', $this->corpo())->assertOk();
        $this->assertSame($ids['customer'], $this->sub($t)->asaasCustomerId);
        Http::assertSent(static fn (HttpRequest $q) => $q->method() === 'PUT' && str_ends_with($q->url(), "/customers/$removed"));
    }

    public function test_fatura_avulsa_com_cliente_do_simulado_cria_cliente_na_conta_real(): void
    {
        $t = $this->trial();
        $old = 'sim_cus_'.self::uid();
        $this->sub($t)->update(['asaasCustomerId' => $old, 'billingCustomer' => $this->cliente]);
        $this->tenantRow($t)->update(['document' => $this->cliente['cpfCnpj']]);
        $ids = ['customer' => 'cus_rev_'.self::uid(), 'payment' => 'pay_rev_'.self::uid()];
        Http::fake(static function (HttpRequest $q) use ($ids) {
            $path = (string) parse_url($q->url(), PHP_URL_PATH);
            if ($q->method() === 'POST' && $path === '/v3/customers') {
                return Http::response(['id' => $ids['customer']]);
            }
            if ($q->method() === 'POST' && $path === '/v3/payments') {
                return Http::response(['id' => $ids['payment'], 'customer' => $q['customer'], 'value' => $q['value'], 'billingType' => $q['billingType'], 'status' => 'PENDING', 'dueDate' => $q['dueDate'], 'externalReference' => $q['externalReference'], 'invoiceUrl' => 'https://sandbox.asaas.com/i/avulsa']);
            }

            return Http::response(['errors' => [['code' => 'unexpected', 'description' => $q->method().' '.$path]]], 400);
        });
        config(['orvya.asaas.api_key' => self::HMLG_KEY, 'orvya.asaas.api_url' => AsaasClient::ASAAS_URLS['SANDBOX']]);
        $sa = $this->createSuperAdmin();
        $r = $sa['client']->post('/superadmin/invoices', ['operationId' => (string) Str::uuid(), 'tenantId' => $t['tenant']->id, 'value' => '50.00', 'dueDate' => self::isoIn(3), 'description' => 'Serviço avulso', 'billingType' => 'PIX']);
        $r->assertStatus(201);
        $this->assertSame($ids['customer'], $this->sub($t)->asaasCustomerId);
        $this->assertSame($ids['payment'], PlatformInvoice::admin()->where('tenantId', $t['tenant']->id)->where('kind', 'MANUAL')->firstOrFail()->asaasPaymentId);
        Http::assertSent(static fn (HttpRequest $q) => $q->method() === 'POST' && str_ends_with((string) parse_url($q->url(), PHP_URL_PATH), '/payments') && $q['customer'] === $ids['customer']);
        Http::assertNotSent(static fn (HttpRequest $q) => str_contains($q->body(), $old));
    }

    private static function isoIn(int $days): string
    {
        return gmdate('Y-m-d', time() - 3 * 3600 + $days * 86400);
    }

    public function test_falha_do_asaas_ao_atualizar_o_cliente_continua_visivel(): void
    {
        $t = $this->trial();
        $existing = 'cus_rev_'.self::uid();
        $this->sub($t)->update(['asaasCustomerId' => $existing]);
        Http::fake(['*' => Http::response(['errors' => [['code' => 'invalid_cpfCnpj', 'description' => 'x']]], 400)]);
        config(['orvya.asaas.api_key' => self::HMLG_KEY, 'orvya.asaas.api_url' => AsaasClient::ASAAS_URLS['SANDBOX']]);
        $r = $t['client']->post('/subscription/checkout', $this->corpo());
        $r->assertStatus(422);
        $this->assertSame('ASAAS_invalid_cpfCnpj', $r->json('error.code'));
        $this->assertStringNotContainsString('chave-do-servidor', $r->getContent());
        $this->assertSame($existing, $this->sub($t)->asaasCustomerId);
        Http::assertNotSent(static fn (HttpRequest $q) => $q->method() === 'POST');
    }

    // ---------------------------------------------------------------- revisão de 16/11/2026

    /** @param array<string, mixed> $data */
    private function invoiceOf(Subscription $sub, array $data): PlatformInvoice
    {
        return PlatformInvoice::admin()->create($data + [
            'subscriptionId' => $sub->id, 'tenantId' => $sub->tenantId, 'kind' => 'SUBSCRIPTION', 'value' => '219.00',
            'dueDate' => B::dateOf(self::isoIn(2)), 'status' => 'PENDING', 'billingType' => 'UNDEFINED',
        ]);
    }

    private function sandboxKey(): void
    {
        config(['orvya.asaas.api_key' => self::HMLG_KEY, 'orvya.asaas.api_url' => AsaasClient::ASAAS_URLS['SANDBOX']]);
    }

    public function test_simular_estorno_no_sandbox_e_recusado_sem_confirmar_a_cobranca(): void
    {
        $sub = $this->sub($this->trial());
        $paid = $this->invoiceOf($sub, ['status' => 'RECEIVED', 'billingType' => 'PIX', 'asaasPaymentId' => 'pay_rev_'.self::uid(), 'paidAt' => Carbon::now()]);
        $open = $this->invoiceOf($sub, ['asaasPaymentId' => 'pay_rev_'.self::uid()]);
        Http::fake(['api-sandbox.asaas.com/v3/sandbox/payment/*' => Http::response(['success' => true])]);
        $this->sandboxKey();
        $sa = $this->createSuperAdmin();

        $r = $sa['client']->post("/superadmin/invoices/{$paid->id}/simulate", ['event' => 'PAYMENT_REFUNDED']);
        $r->assertStatus(409);
        $this->assertSame('SANDBOX_REFUND_UNSUPPORTED', $r->json('error.code'));
        // Antes, o "estorno" ia para o endpoint de confirmação do Sandbox.
        Http::assertNothingSent();
        $this->assertSame('RECEIVED', PlatformInvoice::admin()->findOrFail($paid->id)->status);

        // Pagamento e vencimento continuam nos endpoints do Sandbox.
        $ok = $sa['client']->post("/superadmin/invoices/{$open->id}/simulate", ['event' => 'PAYMENT_RECEIVED']);
        $ok->assertStatus(202);
        $this->assertSame('SENT_TO_SANDBOX', $ok->json('status'));
        Http::assertSent(static fn (HttpRequest $q) => $q->method() === 'POST' && str_ends_with($q->url(), "/v3/sandbox/payment/{$open->asaasPaymentId}/confirm"));
        $sa['client']->post("/superadmin/invoices/{$open->id}/simulate", ['event' => 'PAYMENT_OVERDUE'])->assertStatus(202);
        Http::assertSent(static fn (HttpRequest $q) => str_ends_with($q->url(), "/v3/sandbox/payment/{$open->asaasPaymentId}/overdue"));
        Http::assertSentCount(2);
    }

    public function test_fatura_vencida_cancelada_fica_cancelada_e_a_paga_ou_estornada_nao(): void
    {
        $t = $this->ativo();
        $sa = $t['sa']['client'];
        $sub = $this->sub($t);
        $next = PlatformInvoice::admin()->where('subscriptionId', $sub->id)->where('status', 'PENDING')->firstOrFail();
        $sa->post("/superadmin/invoices/{$next->id}/simulate", ['event' => 'PAYMENT_OVERDUE'])->assertStatus(202);
        $this->assertSame('OVERDUE', PlatformInvoice::admin()->findOrFail($next->id)->status);

        // Antes, o PAYMENT_DELETED da fatura vencida ficava IGNORED_STALE: removida no Asaas, seguia "Vencida" para a régua.
        $r = $sa->post("/superadmin/invoices/{$next->id}/cancel", ['reason' => 'Dívida perdoada']);
        $r->assertOk();
        $this->assertSame('CANCELED', $r->json('status'));
        $this->assertNotNull(PlatformInvoice::admin()->findOrFail($next->id)->canceledAt);
        $this->assertTrue($this->gateway()->getPayment($next->asaasPaymentId)['deleted']);
        $this->assertSame('PROCESSED', WebhookEvent::admin()->where('paymentRef', $next->asaasPaymentId)->where('eventType', 'PAYMENT_DELETED')->firstOrFail()->status);
        $this->assertSame(0, PlatformInvoice::admin()->where('subscriptionId', $sub->id)->where('status', 'OVERDUE')->count());

        // Exclusão vinda do Asaas: a cobrança em análise é cancelada; a estornada (como a paga) não volta para cancelada.
        $analysis = $this->invoiceOf($sub, ['status' => 'AWAITING_RISK_ANALYSIS', 'billingType' => 'CREDIT_CARD', 'asaasPaymentId' => 'pay_rev_'.self::uid()]);
        $refunded = $this->invoiceOf($sub, ['status' => 'REFUNDED', 'billingType' => 'PIX', 'asaasPaymentId' => 'pay_rev_'.self::uid(), 'refundedValue' => '219.00']);
        foreach ([[$analysis, 'PROCESSED', 'CANCELED'], [$refunded, 'IGNORED_STALE', 'REFUNDED']] as [$inv, $result, $status]) {
            $deleted = $this->deliver('PAYMENT_DELETED', ['id' => $inv->asaasPaymentId, 'status' => 'DELETED', 'deleted' => true, 'value' => 219, 'billingType' => $inv->billingType, 'dueDate' => self::isoIn(2), 'subscription' => $sub->asaasSubscriptionId]);
            $this->assertSame($result, WebhookEvent::admin()->findOrFail($deleted['id'])->status);
            $this->assertSame($status, PlatformInvoice::admin()->findOrFail($inv->id)->status);
        }
    }

    public function test_novo_vencimento_descarta_a_linha_digitavel_guardada(): void
    {
        $t = $this->trial();
        $pid = 'pay_rev_'.self::uid();
        $old = str_repeat('1', 47);
        $new = str_repeat('2', 47);
        $inv = $this->invoiceOf($this->sub($t), ['billingType' => 'BOLETO', 'asaasPaymentId' => $pid, 'identificationField' => $old, 'bankSlipUrl' => 'https://sandbox.asaas.com/b/pdf/rev']);
        Http::fake(static function (HttpRequest $q) use ($pid, $new) {
            $path = (string) parse_url($q->url(), PHP_URL_PATH);
            if ($q->method() === 'PUT' && $path === "/v3/payments/$pid") {
                return Http::response(['id' => $pid, 'status' => 'PENDING', 'value' => 219, 'billingType' => 'BOLETO', 'dueDate' => $q['dueDate']]);
            }
            if ($q->method() === 'GET' && $path === "/v3/payments/$pid/identificationField") {
                return Http::response(['identificationField' => $new, 'nossoNumero' => '123', 'barCode' => str_repeat('2', 44)]);
            }

            return Http::response(['errors' => [['code' => 'unexpected', 'description' => $q->method().' '.$path]]], 400);
        });
        $this->sandboxKey();
        $sa = $this->createSuperAdmin();

        // O mesmo vencimento mantém a linha guardada.
        $sa['client']->post("/superadmin/invoices/{$inv->id}/due-date", ['dueDate' => self::isoIn(2)])->assertOk();
        $this->assertSame($old, PlatformInvoice::admin()->findOrFail($inv->id)->identificationField);

        $due = self::isoIn(10);
        $moved = $sa['client']->post("/superadmin/invoices/{$inv->id}/due-date", ['dueDate' => $due]);
        $moved->assertOk();
        $this->assertSame($due, substr((string) $moved->json('dueDate'), 0, 10));
        $this->assertNull(PlatformInvoice::admin()->findOrFail($inv->id)->identificationField);

        // O escritório recebe a linha nova do Asaas, não a do vencimento anterior.
        $slip = $t['client']->get("/subscription/invoices/{$inv->id}/boleto");
        $slip->assertOk();
        $this->assertSame($new, $slip->json('identificationField'));
        $this->assertSame($new, PlatformInvoice::admin()->findOrFail($inv->id)->identificationField);
    }

    public function test_pix_e_boleto_de_fatura_de_outro_ambiente_respondem_409_sem_dados_ficticios(): void
    {
        $t = $this->trial();
        $sub = $this->sub($t);
        $sim = $this->invoiceOf($sub, ['asaasPaymentId' => 'sim_pay_'.self::uid()]);
        Http::fake();
        $this->sandboxKey();
        foreach (['pix', 'boleto'] as $kind) {
            $r = $t['client']->get("/subscription/invoices/{$sim->id}/$kind");
            $r->assertStatus(409);
            $this->assertSame('BILLING_ENVIRONMENT_MISMATCH', $r->json('error.code'));
        }
        Http::assertNothingSent();

        // No modo simulado, a cobrança real não ganha PIX nem linha digitável inventados (antes, a linha ficava gravada).
        config(['orvya.asaas.api_key' => null]);
        $real = $this->invoiceOf($sub, ['asaasPaymentId' => 'pay_rev_'.self::uid()]);
        foreach (['pix', 'boleto'] as $kind) {
            $r = $t['client']->get("/subscription/invoices/{$real->id}/$kind");
            $r->assertStatus(409);
            $this->assertSame('BILLING_ENVIRONMENT_MISMATCH', $r->json('error.code'));
        }
        $this->assertNull(PlatformInvoice::admin()->findOrFail($real->id)->identificationField);
        // A fatura do próprio ambiente segue normal.
        $same = $this->invoiceOf($sub, ['asaasPaymentId' => 'sim_pay_'.self::uid()]);
        $t['client']->get("/subscription/invoices/{$same->id}/boleto")->assertOk();
    }

    public function test_evento_da_plataforma_sem_id_da_cobranca_ou_da_assinatura_e_ignorado(): void
    {
        $sub = $this->sub($this->trial());
        // Fatura avulsa ainda sem id no provedor e assinatura sem id remoto: `where(..., null)` as alcançaria.
        $pending = $this->invoiceOf($sub, ['kind' => 'MANUAL', 'externalReference' => 'inv:rev_'.self::uid(), 'billingType' => 'PIX']);
        $this->assertNull($sub->asaasSubscriptionId);
        $webhooks = app(WebhooksService::class);
        $send = static fn (string $event, array $object) => $webhooks->ingest(['scope' => 'PLATFORM', 'payload' => ['id' => 'evt_rev_'.self::uid(), 'event' => $event, 'dateCreated' => '2026-11-16 10:00:00'] + $object], ['inline' => 'await']);
        $payment = ['status' => 'RECEIVED', 'value' => 50, 'billingType' => 'PIX', 'dueDate' => self::isoIn(2), 'paymentDate' => self::isoIn(0), 'externalReference' => "sub:{$sub->id}"];
        foreach ([['id' => null], [], ['id' => ['pay_x']], ['id' => '']] as $id) {
            $r = $send('PAYMENT_RECEIVED', ['payment' => $id + $payment]);
            $this->assertSame('IGNORED', WebhookEvent::admin()->findOrFail($r['id'])->status);
        }
        $this->assertSame('PENDING', PlatformInvoice::admin()->findOrFail($pending->id)->status);
        $this->assertSame(0, PlatformInvoice::admin()->where('subscriptionId', $sub->id)->where('status', 'RECEIVED')->count());

        foreach (['SUBSCRIPTION_INACTIVATED', 'SUBSCRIPTION_UPDATED'] as $event) {
            $r = $send($event, ['subscription' => ['id' => null, 'status' => 'INACTIVE', 'externalReference' => "sub:{$sub->id}"]]);
            $this->assertSame('IGNORED', WebhookEvent::admin()->findOrFail($r['id'])->status);
        }
        $this->assertSame($sub->asaasStatus, Subscription::admin()->findOrFail($sub->id)->asaasStatus);
        $this->assertSame(0, ReconciliationItem::admin()->where('localRef', $sub->id)->count());
    }

    public function test_contratacao_pendente_do_simulado_nao_trava_depois_da_chave_real(): void
    {
        $t = $this->trial();
        // Contratação iniciada no modo simulado e não paga.
        $t['client']->post('/subscription/checkout', $this->corpo())->assertOk();
        $sub = $this->sub($t);
        $this->assertSame('PENDING_PAYMENT', $sub->status);
        $this->assertStringStartsWith('sim_sub_', (string) $sub->asaasSubscriptionId);
        $simInvoice = PlatformInvoice::admin()->where('subscriptionId', $sub->id)->firstOrFail();

        // A chave real é conectada: os registros `sim_…` não existem nessa conta.
        $ids = $this->fakeSandbox();
        $resume = $t['client']->post('/subscription/checkout', $this->corpo());
        $resume->assertStatus(409);
        $this->assertSame('BILLING_ENVIRONMENT_MISMATCH', $resume->json('error.code'));
        $abandon = $t['client']->del('/subscription/checkout');
        $abandon->assertOk();
        $this->assertSame('TRIAL', $abandon->json('status'));
        $this->assertSame('CANCELED', PlatformInvoice::admin()->findOrFail($simInvoice->id)->status);
        Http::assertNothingSent();

        // A nova contratação nasce na conta real.
        $t['client']->post('/subscription/checkout', $this->corpo())->assertOk();
        $sub = $this->sub($t);
        $this->assertSame([$ids['customer'], $ids['subscription'], 'PENDING_PAYMENT'], [$sub->asaasCustomerId, $sub->asaasSubscriptionId, $sub->status]);
        Http::assertNotSent(static fn (HttpRequest $q) => str_contains($q->url(), 'sim_') || str_contains($q->body(), 'sim_'));
    }

    public function test_assinatura_ativa_do_simulado_e_cancelada_com_a_chave_real_sem_chamar_o_asaas(): void
    {
        $t = $this->ativo();
        $sub = $this->sub($t);
        $this->assertSame('ACTIVE', $sub->status);
        $this->assertStringStartsWith('sim_sub_', (string) $sub->asaasSubscriptionId);
        $next = PlatformInvoice::admin()->where('subscriptionId', $sub->id)->where('status', 'PENDING')->firstOrFail();
        Http::fake();
        $this->sandboxKey();
        $sa = $t['sa']['client'];

        $sync = $sa->post("/superadmin/subscriptions/{$sub->id}/sync");
        $sync->assertStatus(409);
        $this->assertSame('BILLING_ENVIRONMENT_MISMATCH', $sync->json('error.code'));
        // O escritório agenda o cancelamento e o Super Admin o antecipa: nenhum dos dois fica preso no 404 do Asaas.
        $scheduled = $t['client']->post('/subscription/cancel', ['reason' => 'Troca de ambiente']);
        $scheduled->assertOk();
        $this->assertNotNull($scheduled->json('cancelAt'));
        $now = $sa->post("/superadmin/subscriptions/{$sub->id}/cancel", ['when' => 'NOW', 'reason' => 'Troca de ambiente']);
        $now->assertOk();
        $this->assertSame('CANCELED', $now->json('status'));
        $this->assertSame('CANCELED', PlatformInvoice::admin()->findOrFail($next->id)->status);
        Http::assertNothingSent();
    }
}
