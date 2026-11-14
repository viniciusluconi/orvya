<?php

namespace Tests\Feature;

use App\Core\Errors\AppError;
use App\Models\AuditLog;
use App\Models\Plan;
use App\Models\PlatformInvoice;
use App\Models\Subscription;
use App\Models\WebhookEvent;
use App\Modules\Asaas\AsaasClient;
use App\Modules\Asaas\AsaasService;
use App\Modules\Asaas\RealAsaasGateway;
use App\Modules\Asaas\WebhooksService;
use Illuminate\Http\Client\Request as HttpRequest;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Tests\TestCase;

require_once __DIR__.'/PlanosFixtures.php';

/**
 * Revisão da integração "Asaas da plataforma" (14/11/2026): chave do servidor × ambiente, eventos desconhecidos,
 * cliente de outro ambiente na contratação e validação do evento recebido. Nunca chama o Asaas real.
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
}
