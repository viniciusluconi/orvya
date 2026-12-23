<?php

namespace Tests\Feature;

use App\Core\Errors\AppError;
use App\Core\Http\Attributes\PublicRoute;
use App\Core\Http\Attributes\RequireOffice;
use App\Core\Http\Attributes\SkipCsrf;
use App\Core\Jobs\JobsService;
use App\Core\Services\AuditService;
use App\Core\Services\SettingsService;
use App\Core\Support\Crypto;
use App\Models\Alert;
use App\Models\AuditLog;
use App\Models\Bill;
use App\Models\Contact;
use App\Models\FinancialAccount;
use App\Models\FinancialCategory;
use App\Models\FinancialEntry;
use App\Models\Plan;
use App\Models\PlatformInvoice;
use App\Models\ProviderCustomerLink;
use App\Models\Subscription;
use App\Models\Tenant;
use App\Models\WebhookEvent;
use App\Modules\Asaas\AsaasClient;
use App\Modules\Asaas\AsaasService;
use App\Modules\Asaas\AsaasUpstreamError;
use App\Modules\Asaas\AsaasWebhooksController;
use App\Modules\Asaas\RealAsaasGateway;
use App\Modules\Asaas\SimulatedAsaasGateway;
use App\Modules\Asaas\TenantAsaasController;
use App\Modules\Asaas\TenantAsaasService;
use App\Modules\Asaas\TenantChargesController;
use App\Modules\Asaas\WebhooksService;
use Illuminate\Http\Client\Request as HttpRequest;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Route;
use Mockery;
use ReflectionClass;
use RuntimeException;
use Tests\TestCase;

/** Porte de apps/api/test/asaas*.api.test.ts, webhook-concurrency.api.test.ts e asaas.gateway.test.ts. */
class AsaasTest extends TestCase
{
    use AsaasFixtures;

    private const TOKEN = 'orvya-synthetic-webhook-token-for-tests-only';

    private function platformPost(array $body, ?string $token = self::TOKEN, string $path = '/api/v1/webhooks/asaas/platform')
    {
        return $this->call('POST', $path, [], [], [], array_filter(['CONTENT_TYPE' => 'application/json', 'HTTP_ACCEPT' => 'application/json', 'HTTP_ASAAS_ACCESS_TOKEN' => $token]), json_encode($body));
    }

    private function tenantPost(string $tenantId, array $body, string $token)
    {
        return $this->platformPost($body, $token, "/api/v1/webhooks/asaas/tenant/$tenantId");
    }

    private static function event(string $type, string $paymentId, string $entryId, string $dateCreated, string $status): array
    {
        return ['id' => 'evt_'.self::uid(), 'event' => $type, 'dateCreated' => $dateCreated, 'payment' => ['id' => $paymentId, 'status' => $status, 'value' => 1500, 'netValue' => 1500, 'billingType' => 'BOLETO', 'dueDate' => '2026-11-10', 'paymentDate' => '2026-11-01', 'externalReference' => "entry:$entryId"]];
    }

    // ---------------------------------------------------------------- rotas e registro

    public function test_as_54_rotas_do_original_e_as_4_do_vinculo_com_contatos_estao_registradas_com_os_decorators(): void
    {
        $routes = array_values(array_filter(iterator_to_array(Route::getRoutes()->getIterator()), static fn ($r) => str_starts_with((string) $r->getActionName(), 'App\\Modules\\Asaas\\')));
        // 54 do original + 4 do vínculo das cobranças com o cadastro de contatos (12/11/2026).
        $this->assertCount(58, $routes);
        $byController = [];
        foreach ($routes as $r) {
            $byController[explode('@', $r->getActionName())[0]][] = $r;
        }
        $this->assertCount(3, $byController[AsaasWebhooksController::class]);
        $this->assertCount(28, $byController[TenantAsaasController::class]);
        $this->assertCount(27, $byController[TenantChargesController::class]);
        $contact = array_map(static fn ($r) => implode('|', $r->methods()).' '.preg_replace('#^.*?financial/#', 'financial/', $r->uri()), array_filter($byController[TenantChargesController::class], static fn ($r) => str_contains($r->uri(), 'contact')));
        $this->assertEqualsCanonicalizing([
            'GET|HEAD financial/charges/contacts/{contactId}', 'GET|HEAD financial/charges/{id}/contact',
            'POST financial/charges/{id}/contact', 'POST financial/charges/{id}/contact/new',
        ], array_values($contact));
        $hook = new ReflectionClass(AsaasWebhooksController::class);
        $this->assertNotEmpty($hook->getAttributes(PublicRoute::class));
        $this->assertNotEmpty($hook->getAttributes(SkipCsrf::class));
        foreach ([TenantAsaasController::class, TenantChargesController::class] as $c) {
            $this->assertSame('financial.access', (new ReflectionClass($c))->getAttributes(RequireOffice::class)[0]->getArguments()[0]);
        }
    }

    public function test_job_e_crons_registrados_com_os_mesmos_nomes(): void
    {
        $jobs = app(JobsService::class);
        $crons = array_column((fn () => $this->crons)->call($jobs), 'pattern', 'name');
        $this->assertSame('*/5 * * * *', $crons['asaas.webhook.sweep']);
        $this->assertSame('0 6 * * 1', $crons['asaas.keepalive']);
        $this->assertArrayHasKey('asaas.webhook.process', (fn () => $this->handlers)->call($jobs));
    }

    // ---------------------------------------------------------------- webhooks da plataforma

    public function test_token_errado_401_e_nada_e_gravado(): void
    {
        $id = 'evt_'.self::uid();
        $this->platformPost(['id' => $id, 'event' => 'PAYMENT_RECEIVED', 'payment' => ['id' => 'pay_x']], str_pad('token-errado-', 40, 'x'))->assertStatus(401);
        $this->assertSame(0, WebhookEvent::admin()->where('externalId', $id)->count());
        $this->platformPost(['id' => $id, 'event' => 'PAYMENT_RECEIVED'], null, '/api/v1/webhooks/asaas')->assertStatus(401);
    }

    public function test_aceita_so_os_ips_autorizados_no_painel_inclusive_por_faixa(): void
    {
        $settings = app(SettingsService::class);
        $post = fn () => $this->platformPost(['id' => 'evt_'.self::uid(), 'event' => 'PAYMENT_CHECKOUT_VIEWED', 'dateCreated' => '2026-10-26 10:15:03', 'payment' => ['id' => 'pay_'.self::uid(), 'status' => 'PENDING', 'value' => 10, 'dueDate' => '2026-11-01', 'billingType' => 'PIX']]);
        try {
            $settings->set('billing.webhookIps', ['asaas' => ['203.0.113.0/24'], 'efi' => []]);
            $refused = $post();
            $refused->assertStatus(403);
            $this->assertSame('WEBHOOK_IP_FORBIDDEN', $refused->json('error.code'));
            $settings->set('billing.webhookIps', ['asaas' => ['127.0.0.0/8', '::1/128'], 'efi' => []]);
            $post()->assertStatus(200);
        } finally {
            $settings->remove('billing.webhookIps');
        }
    }

    public function test_mesmo_evento_3x_gera_1_webhook_event_processado_1_vez(): void
    {
        $id = 'evt_'.self::uid();
        $body = ['id' => $id, 'event' => 'PAYMENT_CHECKOUT_VIEWED', 'dateCreated' => '2026-10-26 10:15:03', 'payment' => ['id' => 'pay_'.self::uid(), 'status' => 'PENDING', 'value' => 10, 'dueDate' => '2026-11-01', 'billingType' => 'PIX', 'customer' => 'cus_x']];
        for ($i = 0; $i < 3; $i++) {
            $r = $this->platformPost($body);
            $r->assertStatus(200);
            $this->assertTrue($r->json('received'));
        }
        $this->assertSame(1, WebhookEvent::admin()->where('externalId', $id)->count());
        $e = WebhookEvent::admin()->where('externalId', $id)->firstOrFail();
        $this->assertSame(1, $e->attempts);
        $this->assertContains($e->status, ['IGNORED', 'PROCESSED']);
    }

    public function test_payload_invalido_400(): void
    {
        $r = $this->platformPost(['event' => 'PAYMENT_RECEIVED']);
        $r->assertStatus(400);
        $this->assertSame('INVALID_PAYLOAD', $r->json('error.code'));
    }

    public function test_ingest_grava_data_de_brasilia_e_enfileira_job_com_as_opcoes_do_original(): void
    {
        $jobs = Mockery::mock(JobsService::class);
        $captured = [];
        $jobs->shouldReceive('enqueue')->once()->andReturnUsing(static function (string $name, array $data, array $opts) use (&$captured) {
            $captured = [$name, $data, $opts];

            return ['id' => $opts['jobId'], 'name' => $name, 'data' => $data];
        });
        $r = (new WebhooksService($jobs))->ingest(['scope' => 'PLATFORM', 'payload' => ['id' => 'evt_'.self::uid(), 'event' => 'PAYMENT_UPDATED', 'dateCreated' => '2026-10-26 10:15:03', 'payment' => ['id' => 'pay_ref_'.self::uid()]]], ['inline' => false]);
        $e = WebhookEvent::admin()->findOrFail($r['id']);
        $this->assertSame('2026-10-26T13:15:03.000Z', $e->eventCreatedAt->utc()->format('Y-m-d\TH:i:s.v\Z'));
        $this->assertSame('RECEIVED', $e->status);
        $this->assertStringStartsWith('pay_ref_', $e->paymentRef);
        $this->assertSame('asaas.webhook.process', $captured[0]);
        $this->assertSame($e->id, $captured[1]['id']);
        $this->assertSame(['jobId' => "whk-{$e->id}", 'delay' => 15000, 'attempts' => 8, 'backoff' => ['type' => 'exponential', 'delay' => 30000]], $captured[2]);
        $this->assertSame(1, app(WebhooksService::class)->process($e->id) === ['status' => 'IGNORED'] ? 1 : 0);
    }

    public function test_falha_ao_enfileirar_nao_impede_a_gravacao_nem_o_processamento(): void
    {
        $jobs = Mockery::mock(JobsService::class);
        $jobs->shouldReceive('enqueue')->once()->andThrow(new RuntimeException('redis fora'));
        $r = (new WebhooksService($jobs))->ingest(['scope' => 'PLATFORM', 'payload' => ['id' => 'evt_'.self::uid(), 'event' => 'PAYMENT_UPDATED', 'payment' => ['id' => 'pay_'.self::uid()]]], ['inline' => 'await']);
        $this->assertFalse($r['duplicate']);
        $this->assertSame('IGNORED', WebhookEvent::admin()->findOrFail($r['id'])->status);
    }

    public function test_handlers_de_job_executam_processamento_e_varredura(): void
    {
        $jobs = app(JobsService::class);
        $r = app(WebhooksService::class)->ingest(['scope' => 'PLATFORM', 'payload' => ['id' => 'evt_'.self::uid(), 'event' => 'PAYMENT_UPDATED', 'payment' => ['id' => 'pay_'.self::uid()]]], ['inline' => false]);
        $this->assertSame(['status' => 'IGNORED'], $jobs->runNow('asaas.webhook.process', ['id' => $r['id']]));
        $this->assertArrayHasKey('swept', $jobs->runNow('asaas.webhook.sweep'));
    }

    public function test_conversao_de_datas_do_asaas(): void
    {
        $iso = static fn ($v) => WebhooksService::parseAsaasDate($v)?->format('Y-m-d\TH:i:s\Z');
        $this->assertSame('2026-10-26T13:15:03Z', $iso('2026-10-26 10:15:03'));
        $this->assertSame('2026-10-26T13:15:00Z', $iso('2026-10-26 10:15'));
        $this->assertSame('2026-10-26T00:00:00Z', $iso('2026-10-26'));
        $this->assertSame('2026-10-26T10:00:00Z', $iso('2026-10-26T10:00:00Z'));
        $this->assertNull($iso(null));
        $this->assertNull($iso('nao-e-data'));
    }

    public function test_erro_no_processador_acumula_tentativas_e_apos_8_fica_failed_reprocessar_funciona(): void
    {
        $s = app(WebhooksService::class);
        $r = $s->ingest(['scope' => 'PLATFORM', 'payload' => ['id' => 'evt_'.self::uid(), 'event' => 'PAYMENT_RECEIVED', 'payment' => ['id' => 'pay_'.self::uid()]]], ['inline' => false]);
        $property = (new ReflectionClass($s))->getProperty('handlers');
        $original = $property->getValue($s);
        $s->registerHandler('PLATFORM', static fn () => throw new RuntimeException('falha simulada'));
        try {
            for ($i = 0; $i < 8; $i++) {
                try {
                    $s->process($r['id']);
                } catch (RuntimeException $e) {
                    $this->assertSame('falha simulada', $e->getMessage());
                }
            }
        } finally {
            $property->setValue($s, $original);
        }
        $e = WebhookEvent::admin()->findOrFail($r['id']);
        $this->assertSame('FAILED', $e->status);
        $this->assertSame(8, $e->attempts);
        $this->assertSame('falha simulada', $e->error);
        $this->assertSame('FAILED', $s->process($r['id'])['status']);
        $this->assertSame('IGNORED', $s->reprocess($r['id'])['status']);
        $this->assertSame(1, WebhookEvent::admin()->findOrFail($r['id'])->attempts);
        $this->assertNull($s->reprocess('inexistente'));
    }

    public function test_sweep_retoma_recebido_antigo_e_lease_expirada(): void
    {
        $s = app(WebhooksService::class);
        $mk = fn (string $status, array $extra) => WebhookEvent::admin()->create(['provider' => 'SYNTHETIC', 'externalId' => self::uid(), 'scope' => 'PLATFORM', 'eventType' => 'PAYMENT_UPDATED', 'payload' => ['payment' => ['id' => 'x']], 'status' => $status] + $extra);
        $old = Carbon::now()->subMinutes(30);
        $stuck = $mk('RECEIVED', ['receivedAt' => $old]);
        $lease = $mk('PROCESSING', ['receivedAt' => $old, 'lastAttemptAt' => Carbon::now()->subMinutes(20), 'attempts' => 1]);
        $live = $mk('PROCESSING', ['receivedAt' => $old, 'lastAttemptAt' => Carbon::now(), 'attempts' => 1]);
        $recent = $mk('RECEIVED', []);
        $this->assertGreaterThanOrEqual(2, $s->sweep()['swept']);
        $this->assertSame('IGNORED', WebhookEvent::admin()->findOrFail($stuck->id)->status);
        $this->assertSame('IGNORED', WebhookEvent::admin()->findOrFail($lease->id)->status);
        $this->assertSame(2, WebhookEvent::admin()->findOrFail($lease->id)->attempts);
        $this->assertSame('PROCESSING', WebhookEvent::admin()->findOrFail($live->id)->status);
        $this->assertSame('RECEIVED', WebhookEvent::admin()->findOrFail($recent->id)->status);
    }

    public function test_lease_perdida_nao_sobrescreve_o_novo_dono(): void
    {
        $s = app(WebhooksService::class);
        $r = $s->ingest(['scope' => 'PLATFORM', 'payload' => ['id' => 'evt_'.self::uid(), 'event' => 'PAYMENT_UPDATED', 'payment' => ['id' => 'pay_'.self::uid()]]], ['inline' => false]);
        $property = (new ReflectionClass($s))->getProperty('handlers');
        $original = $property->getValue($s);
        // Durante o handler, outro worker retoma o evento (attempts e lastAttemptAt mudam): o CAS do primeiro falha.
        $s->registerHandler('PLATFORM', static function ($evt) {
            WebhookEvent::admin()->where('id', $evt->id)->update(['status' => 'PROCESSING', 'attempts' => 2, 'lastAttemptAt' => '2026-01-01 00:00:00.123']);

            return 'PROCESSED';
        });
        try {
            $this->assertSame(['status' => 'PROCESSING', 'skipped' => true], $s->process($r['id']));
        } finally {
            $property->setValue($s, $original);
        }
        $this->assertSame(2, WebhookEvent::admin()->findOrFail($r['id'])->attempts);
    }

    // ---------------------------------------------------------------- cliente HTTP e gateway real (Http::fake)

    public function test_chave_e_ambiente_divergentes(): void
    {
        try {
            AsaasClient::checkKeyEnvironment('$aact_hmlg_abc', 'PRODUCTION');
            $this->fail('devia recusar');
        } catch (AppError $e) {
            $this->assertSame('ASAAS_ENV_MISMATCH', $e->errorCode);
            $this->assertStringContainsString('Sandbox', $e->getMessage());
        }
        $this->expectExceptionMessage('produção');
        AsaasClient::checkKeyEnvironment('$aact_prod_abc', 'SANDBOX');
    }

    public function test_cliente_envia_headers_sem_corpo_em_get_e_nunca_a_chave_na_url(): void
    {
        Http::fake(['api-sandbox.asaas.com/v3/finance/balance' => Http::response(['balance' => 12.5]), 'api-sandbox.asaas.com/v3/wallets/' => Http::response(['data' => [['id' => 'wal_1']]])]);
        $r = AsaasClient::forEnvironment('$aact_hmlg_chave', 'SANDBOX')->test();
        $this->assertSame(['ok' => true, 'balance' => 12.5, 'walletId' => 'wal_1'], $r);
        Http::assertSent(static fn (HttpRequest $q) => $q->method() === 'GET' && $q->header('access_token')[0] === '$aact_hmlg_chave' && str_starts_with($q->header('User-Agent')[0], 'Orvya/') && $q->body() === '' && ! str_contains($q->url(), 'aact'));
    }

    public function test_cliente_mapeia_erros_do_asaas(): void
    {
        $client = AsaasClient::forEnvironment('$aact_hmlg_k', 'SANDBOX');
        $cases = [
            [401, ['errors' => [['code' => 'x']]], 422, 'ASAAS_INVALID_KEY'],
            [404, [], 404, 'ASAAS_NOT_FOUND'],
            [400, ['errors' => [['code' => 'invalid_cpfCnpj', 'description' => 'ignorada']]], 422, 'ASAAS_invalid_cpfCnpj'],
            [400, ['errors' => []], 422, 'ASAAS_ERROR'],
        ];
        $next = null;
        Http::fake(static function () use (&$next) {
            return $next;
        });
        foreach ($cases as [$status, $body, $expected, $code]) {
            $next = Http::response($body, $status);
            try {
                $client->request('POST', '/x', []);
                $this->fail('devia falhar');
            } catch (AppError $e) {
                $this->assertSame($expected, $e->status);
                $this->assertSame($code, $e->errorCode);
                if ($code === 'ASAAS_invalid_cpfCnpj') {
                    $this->assertSame('CPF/CNPJ recusado pelo provedor de cobrança.', $e->getMessage());
                }
            }
        }
        $next = Http::response([], 429, ['RateLimit-Reset' => '37']);
        try {
            $client->request('GET', '/x');
            $this->fail('devia falhar');
        } catch (AppError $e) {
            $this->assertSame(429, $e->status);
            $this->assertSame(37, $e->details['retryAfter']);
        }
    }

    public function test_get_repete_em_5xx_e_post_nao_repete_e_fica_ambiguo(): void
    {
        $client = AsaasClient::forEnvironment('$aact_hmlg_k', 'SANDBOX');
        Http::fake(['*' => Http::sequence()->push([], 500)->push([], 502)->push(['ok' => 1], 200)->push([], 500)]);
        $this->assertSame(['ok' => 1], $client->request('GET', '/x'));
        Http::assertSentCount(3);

        try {
            $client->request('POST', '/y', ['a' => 1]);
            $this->fail('devia falhar');
        } catch (AsaasUpstreamError $e) {
            $this->assertTrue($e->ambiguous);
            $this->assertSame(502, $e->status);
        }
        Http::assertSentCount(4);
    }

    public function test_resposta_incompleta_e_invalida(): void
    {
        $client = AsaasClient::forEnvironment('$aact_hmlg_k', 'SANDBOX');
        Http::fake(['*' => Http::response('[]', 200)]);
        try {
            $client->request('POST', '/x', ['a' => 1]);
            $this->fail('devia falhar');
        } catch (AsaasUpstreamError $e) {
            $this->assertTrue($e->ambiguous);
            $this->assertStringContainsString('resposta inválida', $e->getMessage());
        }
    }

    public function test_criacao_ambigua_consulta_externalreference_em_vez_de_repetir(): void
    {
        $gw = new RealAsaasGateway(AsaasClient::forEnvironment('$aact_hmlg_k', 'SANDBOX'), 'SANDBOX');
        $posts = 0;
        Http::fake(static function (HttpRequest $q) use (&$posts) {
            if ($q->method() === 'POST') {
                $posts++;

                return Http::response([], 503);
            }

            return Http::response(['data' => [['id' => 'pay_existente']], 'hasMore' => false]);
        });
        $p = $gw->createPayment(['customer' => 'c', 'value' => 10, 'externalReference' => 'charge:abc']);
        $this->assertSame('pay_existente', $p['id']);
        $this->assertSame(1, $posts);
    }

    public function test_lista_todas_as_cobrancas_da_assinatura_inclusive_apos_a_primeira_pagina(): void
    {
        $first = array_map(static fn ($n) => ['id' => "pay_$n"], range(0, 99));
        Http::fake(['*' => Http::sequence()->push(['data' => $first, 'hasMore' => true])->push(['data' => [['id' => 'pay_last']], 'hasMore' => false])]);
        $gw = new RealAsaasGateway(AsaasClient::forEnvironment('$aact_hmlg_k', 'SANDBOX'), 'SANDBOX');
        $payments = $gw->subscriptionPayments('sub_fixture');
        $this->assertCount(101, $payments);
        $this->assertSame('pay_last', end($payments)['id']);
        Http::assertSent(static fn (HttpRequest $q) => str_contains($q->url(), '/subscriptions/sub_fixture/payments') && str_contains($q->url(), 'offset=100') && str_contains($q->url(), 'limit=100'));
    }

    public function test_cobranca_ja_excluida_e_idempotente_mas_falha_do_provedor_continua_visivel(): void
    {
        $gw = new RealAsaasGateway(AsaasClient::forEnvironment('$aact_hmlg_k', 'SANDBOX'), 'SANDBOX');
        Http::fake(['*' => Http::sequence()->push([], 404)->push([], 502)]);
        $gw->deletePayment('pay_fixture');
        try {
            $gw->deletePayment('pay_fixture');
            $this->fail('devia falhar');
        } catch (AppError $e) {
            $this->assertSame(502, $e->status);
        }
    }

    public function test_save_webhook_mantem_o_email_ao_atualizar(): void
    {
        $gw = new RealAsaasGateway(AsaasClient::forEnvironment('$aact_hmlg_k', 'SANDBOX'), 'SANDBOX');
        Http::fake(static function (HttpRequest $q) {
            return $q->method() === 'GET'
                ? Http::response(['data' => [['id' => 'wh_1', 'name' => 'Orvya', 'email' => 'cadastrado@teste.local']]])
                : Http::response(['id' => 'wh_1']);
        });
        $this->assertSame('wh_1', $gw->saveWebhook(['name' => 'Orvya', 'url' => 'https://x', 'email' => null])['id']);
        Http::assertSent(static fn (HttpRequest $q) => $q->method() === 'PUT' && str_ends_with($q->url(), '/webhooks/wh_1') && $q['email'] === 'cadastrado@teste.local');
    }

    // ---------------------------------------------------------------- modo simulado (D-08)

    public function test_simulacao_so_fora_de_producao_e_com_a_variavel(): void
    {
        $asaas = app(AsaasService::class);
        $this->assertSame('SIMULATED', $asaas->platformConfig()['mode']);
        $this->assertInstanceOf(SimulatedAsaasGateway::class, $asaas->platform());
        $this->assertStringContainsString(':platform', $asaas->simulatedPlatform()->scope);

        config(['orvya.node_env' => 'production']);
        $this->assertSame('DISCONNECTED', $asaas->platformConfig()['mode']);
        foreach ([[fn () => $asaas->platform(), 'BILLING_DISCONNECTED'], [fn () => $asaas->simulatedForAccount('a'), 'SIMULATION_DISABLED'], [fn () => $asaas->forAccount(['id' => 'a', 'tenantId' => 't', 'chargeEnvironment' => 'SIMULATED']), 'SIMULATION_DISABLED']] as [$call, $code]) {
            try {
                $call();
                $this->fail("devia falhar: $code");
            } catch (AppError $e) {
                $this->assertSame($code, $e->errorCode);
                $this->assertSame(409, $e->status);
            }
        }

        config(['orvya.node_env' => 'test', 'orvya.asaas.simulation_enabled' => false]);
        $this->assertSame('DISCONNECTED', $asaas->platformConfig()['mode']);
    }

    public function test_precedencia_env_sobre_configuracao_salva_e_referencia_de_outro_ambiente(): void
    {
        $asaas = app(AsaasService::class);
        config(['orvya.asaas.api_key' => '$aact_hmlg_envkey1234', 'orvya.asaas.api_url' => 'https://api-sandbox.asaas.com/v3']);
        $c = $asaas->platformConfig();
        $this->assertSame(['SANDBOX', 'env', '1234'], [$c['mode'], $c['source'], $c['keyLast4']]);
        $this->assertInstanceOf(RealAsaasGateway::class, $asaas->platform());
        try {
            $asaas->platform('sim_pay_1');
            $this->fail('devia falhar');
        } catch (AppError $e) {
            $this->assertSame('BILLING_ENVIRONMENT_MISMATCH', $e->errorCode);
        }
        config(['orvya.asaas.api_key' => null]);
        $this->assertSame('SIMULATED', $asaas->platform('sim_pay_1')->mode);
    }

    public function test_gateway_simulado_parcela_com_a_diferenca_na_ultima_e_gera_ciclo_seguinte(): void
    {
        $gw = app(AsaasService::class)->simulatedForAccount('parc_'.self::uid());
        $p = $gw->createPayment(['customer' => 'c', 'billingType' => 'PIX', 'dueDate' => '2026-01-31', 'installmentCount' => 3, 'totalValue' => 100, 'description' => 'Acordo']);
        $this->assertSame(1, $p['installmentNumber']);
        $this->assertSame('Parcela 1 de 3. Acordo', $p['description']);
        $all = $gw->listPayments([]);
        usort($all, static fn ($a, $b) => $a['installmentNumber'] <=> $b['installmentNumber']);
        $this->assertSame([33.33, 33.33, 33.34], array_column($all, 'value'));
        $this->assertSame(['2026-01-31', '2026-03-03', '2026-03-31'], array_column($all, 'dueDate'));

        $gw2 = app(AsaasService::class)->simulatedForAccount('sub_'.self::uid());
        $sub = $gw2->createSubscription(['customer' => 'c', 'billingType' => 'PIX', 'value' => 100, 'nextDueDate' => '2026-01-15', 'cycle' => 'MONTHLY', 'externalReference' => 'sub:x']);
        $first = $gw2->subscriptionPayments($sub['id'])[0];
        $this->assertStringStartsWith('sim_pay_', $first['id']);
        $this->assertSame(98.01, $first['netValue']);
        $r = $gw2->simulate($first['id'], 'PAYMENT_RECEIVED');
        $this->assertSame('RECEIVED', $r['payment']['status']);
        $this->assertSame('2026-02-15', $r['created']['dueDate']);
        $this->assertSame('2026-02-15', $gw2->getSubscription($sub['id'])['nextDueDate']);
        $this->expectExceptionMessage('Evento não suportado na simulação.');
        $gw2->simulate($first['id'], 'PAYMENT_XPTO');
    }

    // ---------------------------------------------------------------- A2 simulado

    public function test_credencia_emite_boleto_e_o_webhook_baixa_com_tarifa_e_alerta(): void
    {
        $t = $this->tenantWithCharge();
        $entryId = $t['entry']->id;
        $c = $t['client'];
        $no = $c->post("/financial/entries/$entryId/charge", ['billingType' => 'BOLETO']);
        $no->assertStatus(422);
        $this->assertSame('ACCOUNT_NOT_CREDENTIALED', $no->json('error.code'));

        $conn = $c->post("/financial/accounts/{$t['account']->id}/asaas/connect", ['environment' => 'SIMULATED']);
        $conn->assertStatus(200);
        $this->assertTrue($conn->json('enabled'));
        $this->assertMatchesRegularExpression('/^sim_wallet/', $conn->json('walletId'));
        $this->assertStringContainsString("/webhooks/asaas/tenant/{$t['tenant']->id}", $conn->json('webhookUrl'));
        $this->assertSame('ACTIVE', $conn->json('webhook.status'));

        $miss = $c->post("/financial/entries/$entryId/charge", ['billingType' => 'BOLETO']);
        $miss->assertStatus(422);
        $this->assertSame('CONTACT_MISSING_DOCUMENT', $miss->json('error.code'));
        $this->giveDocument($t);

        $this->assertSame('DUE_DATE_PAST', $c->post("/financial/entries/$entryId/charge", ['billingType' => 'BOLETO', 'dueDate' => '2020-01-01'])->json('error.code'));

        $ch = $c->post("/financial/entries/$entryId/charge", ['billingType' => 'UNDEFINED']);
        $ch->assertStatus(201);
        $this->assertMatchesRegularExpression('/^sim_pay_/', $ch->json('chargeExternalId'));
        $this->assertSame(47, strlen($ch->json('identificationField')));
        $this->assertStringContainsString('br.gov.bcb.pix', $ch->json('pix.payload'));
        $this->assertTrue($ch->json('simulated'));
        $this->assertSame('CHARGE_ALREADY_EXISTS', $c->post("/financial/entries/$entryId/charge", ['billingType' => 'BOLETO'])->json('error.code'));
        $this->assertSame(1, ProviderCustomerLink::admin()->where('accountId', $t['account']->id)->where('contactId', $t['contact']->id)->count());
        $c->get("/financial/entries/$entryId/asaas-charge")->assertStatus(200)->assertJsonPath('chargeExternalId', $ch->json('chargeExternalId'));

        $paid = $c->post("/financial/entries/$entryId/charge/simulate-payment", ['event' => 'PAYMENT_RECEIVED']);
        $paid->assertStatus(200);
        $this->assertSame('RECEIVED', $paid->json('status'));
        $entry = FinancialEntry::admin()->findOrFail($entryId);
        $this->assertTrue($entry->settled);
        $this->assertSame('1470.15', (string) $entry->chargeNetValue);
        $fee = FinancialEntry::admin()->where('tenantId', $t['tenant']->id)->where('documentNumber', 'asaas-fee:'.$ch->json('chargeExternalId'))->firstOrFail();
        $this->assertSame('OUT', $fee->direction);
        $this->assertSame('29.85', (string) $fee->value);
        $this->assertStringStartsWith('Tarifa Asaas — ', $fee->description);
        $this->assertGreaterThanOrEqual(1, Alert::admin()->where('tenantId', $t['tenant']->id)->where('category', 'FINANCIAL')->where('title', 'like', 'Boleto pago%')->count());
        $this->assertSame('CHARGE_ALREADY_PAID', $c->del("/financial/entries/$entryId/charge")->json('error.code'));
        $view = $c->get("/financial/accounts/{$t['account']->id}/asaas");
        $this->assertStringNotContainsString('chargeCredentialsEnc', $view->getContent());
        $this->assertSame(1, AuditLog::admin()->where('tenantId', $t['tenant']->id)->where('action', 'financial.account.asaas.credential')->count());
    }

    public function test_webhook_http_do_escritorio_token_correto_baixa_token_de_outra_conta_401(): void
    {
        $a = $this->tenantWithCharge();
        $b = $this->tenantWithCharge();
        $this->giveDocument($a);
        $this->connectSimulated($a);
        $this->connectSimulated($b);
        $tokA = str_pad('token-a-'.self::uid(), 40, 'a');
        $tokB = str_pad('token-b-'.self::uid(), 40, 'b');
        FinancialAccount::admin()->where('id', $a['account']->id)->update(['chargeWebhookTokenHash' => Crypto::sha256($tokA)]);
        FinancialAccount::admin()->where('id', $b['account']->id)->update(['chargeWebhookTokenHash' => Crypto::sha256($tokB)]);
        $ch = $a['client']->post("/financial/entries/{$a['entry']->id}/charge", ['billingType' => 'BOLETO'])->assertStatus(201);
        $payload = ['id' => 'evt_'.self::uid(), 'event' => 'PAYMENT_RECEIVED', 'dateCreated' => '2026-10-27 10:00:00', 'payment' => ['id' => $ch->json('chargeExternalId'), 'status' => 'RECEIVED', 'value' => 1500, 'netValue' => 1500, 'billingType' => 'BOLETO', 'dueDate' => '2026-11-01', 'paymentDate' => '2026-10-27', 'externalReference' => "entry:{$a['entry']->id}"]];

        $this->tenantPost($a['tenant']->id, $payload, $tokB)->assertStatus(401);
        $this->assertSame(0, WebhookEvent::admin()->where('externalId', "{$a['tenant']->id}:{$payload['id']}")->count());
        $this->assertFalse(FinancialEntry::admin()->findOrFail($a['entry']->id)->settled);

        $this->tenantPost($a['tenant']->id, $payload, $tokA)->assertStatus(200);
        $entry = FinancialEntry::admin()->findOrFail($a['entry']->id);
        $this->assertTrue($entry->settled);
        $this->assertSame('2026-10-27', $entry->settledAt->format('Y-m-d'));
        $this->assertFalse(FinancialEntry::admin()->findOrFail($b['entry']->id)->settled);

        $ghost = $this->tenantPost('inexistente', $payload, $tokA);
        $ghost->assertStatus(200);
        $this->assertTrue($ghost->json('ignored'));
    }

    public function test_fatura_emissao_e_pagamento_marcam_paid_e_o_lancamento_vinculado(): void
    {
        $t = $this->tenantWithCharge();
        $this->giveDocument($t);
        $this->connectSimulated($t, ['settings' => ['registerFees' => false]]);
        $bill = Bill::admin()->create(['tenantId' => $t['tenant']->id, 'number' => random_int(1, 1000000), 'clientId' => $t['contact']->id, 'issueDate' => Carbon::now(), 'dueDate' => Carbon::now()->addDays(3), 'grossValue' => '1500.00', 'taxes' => [], 'netValue' => '1500.00', 'status' => 'OPEN', 'entryId' => $t['entry']->id]);
        FinancialEntry::admin()->where('id', $t['entry']->id)->update(['billId' => $bill->id]);
        $ch = $t['client']->post("/financial/bills/{$bill->id}/charge", ['billingType' => 'PIX']);
        $ch->assertStatus(201);
        $this->assertSame($bill->id, $ch->json('billId'));
        $t['client']->post("/financial/bills/{$bill->id}/charge/simulate-payment", ['event' => 'PAYMENT_RECEIVED'])->assertStatus(200);
        $this->assertSame('PAID', Bill::admin()->findOrFail($bill->id)->status);
        $this->assertTrue(FinancialEntry::admin()->findOrFail($t['entry']->id)->settled);
        $this->assertSame(0, FinancialEntry::admin()->where('tenantId', $t['tenant']->id)->where('documentNumber', 'like', 'asaas-fee:%')->count());
    }

    public function test_cancela_cobranca_viva_e_404_quando_nao_ha_cobranca(): void
    {
        $t = $this->tenantWithCharge();
        $this->giveDocument($t);
        $this->connectSimulated($t);
        $entryId = $t['entry']->id;
        $t['client']->get("/financial/entries/$entryId/charge")->assertStatus(404);
        $ch = $t['client']->post("/financial/entries/$entryId/charge", ['billingType' => 'BOLETO'])->assertStatus(201);
        $t['client']->del("/financial/entries/$entryId/charge")->assertStatus(204);
        $this->assertSame('CANCELED', FinancialEntry::admin()->findOrFail($entryId)->chargeStatus);
        $t['client']->del("/financial/entries/$entryId/charge")->assertStatus(404);
        // Cancelada: nova emissão é permitida e gera outra cobrança.
        $again = $t['client']->post("/financial/entries/$entryId/charge", ['billingType' => 'BOLETO'])->assertStatus(201);
        $this->assertNotSame($ch->json('chargeExternalId'), $again->json('chargeExternalId'));
    }

    public function test_chave_do_escritorio_cifrada_com_aad_v1_e_nao_decifra_em_outra_conta(): void
    {
        $svc = app(AsaasService::class);
        $enc = $svc->encryptAccountKey('acc1', 'ten1', '$aact_hmlg_secreta');
        $this->assertStringStartsWith('v1:', $enc);
        $this->assertSame('$aact_hmlg_secreta', $svc->decryptAccountKey('acc1', 'ten1', $enc));
        $this->expectException(RuntimeException::class);
        $svc->decryptAccountKey('acc2', 'ten1', $enc);
    }

    public function test_chave_antiga_continua_decifrando_com_encryption_key_previous(): void
    {
        $svc = app(AsaasService::class);
        $current = config('orvya.encryption_key');
        $enc = $svc->encryptAccountKey('acc1', 'ten1', 'segredo');
        config(['orvya.encryption_key' => base64_encode(random_bytes(32)), 'orvya.encryption_key_previous' => $current]);
        $this->assertSame('segredo', $svc->decryptAccountKey('acc1', 'ten1', $enc));
    }

    public function test_isolamento_outro_escritorio_recebe_404(): void
    {
        $a = $this->tenantWithCharge();
        $b = $this->createTenantWithOwner();
        $b['client']->get("/financial/accounts/{$a['account']->id}/asaas")->assertStatus(404);
        $b['client']->post("/financial/entries/{$a['entry']->id}/charge", ['billingType' => 'BOLETO'])->assertStatus(404);
    }

    public function test_permissoes_sem_acesso_financeiro_e_sem_admin(): void
    {
        $t = $this->tenantWithCharge();
        $noFin = $this->addMember($t['tenant']->id, 'COLLABORATOR');
        $noFin['client']->get("/financial/accounts/{$t['account']->id}/asaas")->assertStatus(403);
        $fin = $this->addMember($t['tenant']->id, 'COLLABORATOR', ['canAccessFinancial' => true]);
        $fin['client']->get("/financial/accounts/{$t['account']->id}/asaas")->assertStatus(200);
        $r = $fin['client']->post("/financial/accounts/{$t['account']->id}/asaas/connect", ['environment' => 'SIMULATED']);
        $r->assertStatus(403);
        $this->assertSame('Somente administradores podem credenciar contas para emitir cobranças.', $r->json('error.message'));
    }

    public function test_validacao_do_credenciamento(): void
    {
        $t = $this->office();
        $base = "/financial/accounts/{$t['account']->id}/charge-provider";
        $this->assertSame('apiKey', $t['client']->post("$base/test", ['environment' => 'SANDBOX'])->assertStatus(422)->json('error.details.fieldErrors.0.path'));
        $this->assertSame('A chave não pode conter espaços.', $t['client']->post("$base/connect", ['environment' => 'SANDBOX', 'apiKey' => 'a b'])->assertStatus(422)->json('error.details.fieldErrors.0.message'));
        $this->assertSame('clientId', $t['client']->post("$base/test", ['provider' => 'EFI', 'environment' => 'SANDBOX'])->assertStatus(422)->json('error.details.fieldErrors.0.path'));
    }

    public function test_credenciamento_real_grava_chave_cifrada_e_registra_webhook_sem_expor_token(): void
    {
        $t = $this->office();
        $key = '$aact_hmlg_abcdef1234';
        $base = "/financial/accounts/{$t['account']->id}/asaas";
        Http::fake(static function (HttpRequest $q) {
            $path = parse_url($q->url(), PHP_URL_PATH);

            return match (true) {
                str_ends_with($path, '/finance/balance') => Http::response(['balance' => 10]),
                str_ends_with($path, '/wallets/') => Http::response(['data' => [['id' => 'wal_real']]]),
                $q->method() === 'GET' && str_ends_with($path, '/webhooks') => Http::response(['data' => []]),
                $q->method() === 'POST' && str_ends_with($path, '/webhooks') => Http::response(['id' => 'wh_real']),
                $q->method() === 'DELETE' => Http::response(['deleted' => true]),
                default => Http::response(['errors' => [['code' => 'x', 'description' => 'nao mapeada']]], 400),
            };
        });
        $this->assertTrue($t['client']->post("$base/test", ['environment' => 'SANDBOX', 'apiKey' => $key])->assertStatus(200)->json('ok'));
        $r = $t['client']->post("$base/connect", ['environment' => 'SANDBOX', 'apiKey' => $key])->assertStatus(200);
        $this->assertSame('$aact_hmlg_••••••••1234', $r->json('keyMasked'));
        $this->assertSame('wal_real', $r->json('walletId'));
        $this->assertSame('wh_real', $r->json('webhookId'));
        $this->assertNull($r->json('webhook.manualSetup'));
        $stored = FinancialAccount::admin()->findOrFail($t['account']->id);
        $this->assertStringStartsWith('v1:', $stored->chargeCredentialsEnc);
        $this->assertStringNotContainsString($key, $stored->chargeCredentialsEnc);
        $this->assertSame($key, app(AsaasService::class)->decryptAccountKey($stored->id, $stored->tenantId, $stored->chargeCredentialsEnc));
        $this->assertStringNotContainsString($key, $r->getContent());
        $sent = null;
        Http::assertSent(static function (HttpRequest $q) use (&$sent) {
            if ($q->method() === 'POST' && str_ends_with($q->url(), '/webhooks')) {
                $sent = $q->data();
            }

            return true;
        });
        $this->assertSame(48, strlen($sent['authToken']));
        $this->assertSame(Crypto::sha256($sent['authToken']), $stored->chargeWebhookTokenHash);
        $this->assertCount(22, $sent['events']);
        $this->assertSame('SEQUENTIALLY', $sent['sendType']);
        $this->assertStringNotContainsString($key, (string) json_encode(AuditLog::admin()->where('entityId', $stored->id)->where('action', 'financial.account.asaas.credential')->firstOrFail()->after));

        $t['client']->del($base)->assertStatus(204);
        $after = FinancialAccount::admin()->findOrFail($t['account']->id);
        $this->assertFalse($after->chargeEnabled);
        $this->assertNull($after->chargeCredentialsEnc);
        $this->assertNull($after->chargeWebhookTokenHash);
        Http::assertSent(static fn (HttpRequest $q) => $q->method() === 'DELETE' && str_ends_with($q->url(), '/webhooks/wh_real'));
    }

    public function test_webhook_pendente_devolve_configuracao_manual_e_chave_de_ambiente_errado_nao_chama_o_asaas(): void
    {
        $t = $this->office();
        $base = "/financial/accounts/{$t['account']->id}/asaas";
        $calls = 0;
        Http::fake(static function (HttpRequest $q) use (&$calls) {
            $calls++;
            if (str_ends_with((string) parse_url($q->url(), PHP_URL_PATH), '/finance/balance')) {
                return Http::response(['balance' => 1]);
            }
            if (str_ends_with((string) parse_url($q->url(), PHP_URL_PATH), '/wallets/')) {
                return Http::response(['data' => []]);
            }

            return Http::response([], 400);
        });
        $r = $t['client']->post("$base/connect", ['environment' => 'SANDBOX', 'apiKey' => '$aact_hmlg_x1'])->assertStatus(200);
        $this->assertSame('WEBHOOK_PENDING', $r->json('webhook.status'));
        $this->assertSame(48, strlen($r->json('webhook.manualSetup.token')));

        $before = $calls;
        $wrong = $t['client']->post("$base/test", ['environment' => 'SANDBOX', 'apiKey' => '$aact_prod_x1'])->assertStatus(422);
        $this->assertSame('ASAAS_ENV_MISMATCH', $wrong->json('error.code'));
        $this->assertSame($before, $calls);
    }

    public function test_verify_webhook_e_settings(): void
    {
        $t = $this->tenantWithCharge();
        $base = "/financial/accounts/{$t['account']->id}/asaas";
        $this->assertSame('ACCOUNT_NOT_CREDENTIALED', $t['client']->post("$base/webhook/verify")->assertStatus(422)->json('error.code'));
        $this->connectSimulated($t);
        $this->assertSame('ACTIVE', $t['client']->post("$base/webhook/verify")->assertStatus(200)->json('status'));
        $s = $t['client']->put("$base/settings", ['finePct' => 5, 'interestPct' => '2', 'notifyPayer' => true])->assertStatus(200);
        $this->assertSame(5, $s->json('settings.finePct'));
        $this->assertSame(2, $s->json('settings.interestPct'));
        $this->assertTrue($s->json('settings.notifyPayer'));
        $this->assertTrue($s->json('settings.registerFees'));
        $this->assertSame('MÁXIMO', mb_strtoupper(substr($t['client']->put("$base/settings", ['finePct' => 50])->assertStatus(422)->json('error.details.fieldErrors.0.message'), 0, 7)));
        $this->assertSame(['ASAAS', 'EFI'], $t['client']->get($base)->json('providers'));
        $t['client']->put($base, ['environment' => 'SIMULATED'])->assertStatus(200);
    }

    public function test_conta_sem_simulacao_em_producao_recusa_credenciamento_simulado(): void
    {
        $t = $this->office();
        config(['orvya.node_env' => 'production']);
        $r = $t['client']->post("/financial/accounts/{$t['account']->id}/asaas/connect", ['environment' => 'SIMULATED'])->assertStatus(422);
        $this->assertSame('SIMULATED_NOT_ALLOWED', $r->json('error.code'));
    }

    public function test_simulate_payment_exige_conta_sandbox_ou_simulada(): void
    {
        $t = $this->tenantWithCharge();
        $this->giveDocument($t);
        $this->connectSimulated($t);
        $id = $t['entry']->id;
        $t['client']->post("/financial/entries/$id/charge", ['billingType' => 'BOLETO'])->assertStatus(201);
        FinancialAccount::admin()->where('id', $t['account']->id)->update(['chargeEnvironment' => 'PRODUCTION']);
        $this->assertSame('NOT_SANDBOX', $t['client']->post("/financial/entries/$id/charge/simulate-payment", [])->assertStatus(409)->json('error.code'));
    }

    public function test_keepalive_atualiza_ou_marca_erro_e_nao_altera_contas_sem_credencial(): void
    {
        $t = $this->office();
        $svc = app(AsaasService::class);
        FinancialAccount::admin()->where('id', $t['account']->id)->update(['chargeEnabled' => true, 'chargeProvider' => 'ASAAS', 'chargeEnvironment' => 'SANDBOX', 'chargeStatus' => 'ACTIVE', 'chargeCredentialsEnc' => $svc->encryptAccountKey($t['account']->id, $t['tenant']->id, '$aact_hmlg_k')]);
        $next = Http::response(['balance' => 1, 'data' => []]);
        Http::fake(static function () use (&$next) {
            return $next;
        });
        $r = app(TenantAsaasService::class)->keepalive();
        $this->assertGreaterThanOrEqual(1, $r['checked']);
        $ok = FinancialAccount::admin()->findOrFail($t['account']->id);
        $this->assertSame('ACTIVE', $ok->chargeStatus);
        $this->assertNotNull($ok->chargeLastCheckAt);

        $next = Http::response(['errors' => []], 401);
        app(TenantAsaasService::class)->keepalive();
        $this->assertSame('ERROR', FinancialAccount::admin()->findOrFail($t['account']->id)->chargeStatus);
    }

    public function test_keepalive_em_producao_sem_chave_propaga_billing_disconnected_como_o_original(): void
    {
        config(['orvya.node_env' => 'production']);
        Http::fake(['*' => Http::response(['balance' => 1, 'data' => []])]);
        try {
            app(TenantAsaasService::class)->keepalive();
            $this->fail('devia falhar');
        } catch (AppError $e) {
            $this->assertSame('BILLING_DISCONNECTED', $e->errorCode);
        }
    }

    // ---------------------------------------------------------------- ordem de eventos e retomada

    public function test_payment_received_atrasado_nao_desfaz_um_estorno_ja_aplicado(): void
    {
        $t = $this->tenantWithCharge();
        $this->giveDocument($t);
        $this->connectSimulated($t, ['settings' => ['registerFees' => false]]);
        $webhooks = app(WebhooksService::class);
        $charge = $t['client']->post("/financial/entries/{$t['entry']->id}/charge", ['billingType' => 'BOLETO'])->assertStatus(201);
        $paymentId = $charge->json('chargeExternalId');
        $ingest = fn (array $payload, $inline) => $webhooks->ingest(['scope' => 'TENANT', 'tenantId' => $t['tenant']->id, 'accountId' => $t['account']->id, 'payload' => $payload], ['inline' => $inline]);

        $late = $ingest(self::event('PAYMENT_RECEIVED', $paymentId, $t['entry']->id, '2026-11-01 10:00:00', 'RECEIVED'), false);
        $ingest(self::event('PAYMENT_RECEIVED', $paymentId, $t['entry']->id, '2026-11-01 10:00:00', 'RECEIVED'), 'await');
        $ingest(self::event('PAYMENT_REFUNDED', $paymentId, $t['entry']->id, '2026-11-02 09:00:00', 'REFUNDED'), 'await');
        $e = FinancialEntry::admin()->findOrFail($t['entry']->id);
        $this->assertFalse($e->settled);
        $this->assertSame('REFUNDED', $e->chargeStatus);

        $this->assertSame(['status' => 'IGNORED_STALE'], $webhooks->process($late['id']));
        $e = FinancialEntry::admin()->findOrFail($t['entry']->id);
        $this->assertFalse($e->settled);
        $this->assertNull($e->settledAt);
        $this->assertSame('REFUNDED', $e->chargeStatus);

        $ingest(self::event('PAYMENT_RECEIVED_IN_CASH_UNDONE', $paymentId, $t['entry']->id, '2026-11-03 09:00:00', 'PENDING'), 'await');
        $this->assertSame('REFUNDED', FinancialEntry::admin()->findOrFail($t['entry']->id)->chargeStatus);
    }

    public function test_cobranca_aceita_e_nao_gravada_localmente_e_adotada_sem_segunda_emissao(): void
    {
        $t = $this->tenantWithCharge();
        $this->giveDocument($t);
        FinancialAccount::admin()->where('id', $t['account']->id)->update(['chargeEnabled' => true, 'chargeEnvironment' => 'SANDBOX', 'chargeCredentialsEnc' => app(AsaasService::class)->encryptAccountKey($t['account']->id, $t['tenant']->id, '$aact_hmlg_teste')]);
        $payments = [];
        $posts = 0;
        Http::fake(static function (HttpRequest $q) use (&$payments, &$posts) {
            $path = preg_replace('#^/v3#', '', (string) parse_url($q->url(), PHP_URL_PATH));
            if ($q->method() === 'POST' && $path === '/customers') {
                return Http::response(['id' => 'cus_'.self::uid()]);
            }
            if ($q->method() === 'POST' && $path === '/payments') {
                $posts++;
                $p = array_merge(['id' => 'pay_'.self::uid(), 'status' => 'PENDING', 'deleted' => false, 'invoiceUrl' => 'https://asaas.local/i', 'bankSlipUrl' => null], $q->data());
                $payments[] = $p;

                return Http::response($p);
            }
            if ($q->method() === 'GET' && $path === '/payments') {
                parse_str((string) parse_url($q->url(), PHP_URL_QUERY), $query);

                return Http::response(['data' => array_values(array_filter($payments, static fn ($p) => ($query['externalReference'] ?? null) === null || $p['externalReference'] === $query['externalReference'])), 'hasMore' => false]);
            }
            if ($q->method() === 'GET' && str_ends_with($path, '/identificationField')) {
                return Http::response(['identificationField' => str_repeat('1', 47)]);
            }

            return Http::response('{}', 404);
        });
        $real = app(AuditService::class);
        $audit = new class($real) extends AuditService
        {
            public bool $failCommit = true;

            public function __construct(private AuditService $inner) {}

            public function log(array $input, string $connection = 'admin'): AuditLog
            {
                if ($input['action'] === 'financial.charge.create' && $this->failCommit) {
                    $this->failCommit = false;
                    throw new RuntimeException('conexão encerrada');
                }

                return $this->inner->log($input, $connection);
            }
        };
        $this->app->instance(AuditService::class, $audit);

        $first = $t['client']->post("/financial/entries/{$t['entry']->id}/charge", ['billingType' => 'BOLETO']);
        $first->assertStatus(500);
        $this->assertSame(1, $posts);
        $this->assertNull(FinancialEntry::admin()->findOrFail($t['entry']->id)->chargeExternalId);

        $retry = $t['client']->post("/financial/entries/{$t['entry']->id}/charge", ['billingType' => 'BOLETO']);
        $retry->assertStatus(201);
        $this->assertSame(1, $posts);
        $this->assertCount(1, $payments);
        $this->assertSame($payments[0]['id'], $retry->json('chargeExternalId'));
        $this->assertSame($payments[0]['id'], FinancialEntry::admin()->findOrFail($t['entry']->id)->chargeExternalId);
        $this->assertSame(1, AuditLog::admin()->where('tenantId', $t['tenant']->id)->where('action', 'financial.charge.create')->where('entityId', $t['entry']->id)->count());
    }

    public function test_status_pago_fica_apos_overdue_mais_antigo_e_tarifa_e_unica(): void
    {
        $t = $this->tenantWithCharge();
        $token = 'synthetic-webhook-'.self::uid();
        FinancialAccount::admin()->where('id', $t['account']->id)->update(['chargeWebhookTokenHash' => Crypto::sha256($token)]);
        $paymentId = 'pay_ur_'.self::uid();
        $entry = FinancialEntry::admin()->create(['tenantId' => $t['tenant']->id, 'direction' => 'IN', 'kind' => 'STANDALONE', 'dueDate' => Carbon::parse('2026-10-25T00:00:00Z'), 'description' => 'Pagamento '.self::uid(), 'value' => '100.00', 'categoryId' => $t['category']->id, 'accountId' => $t['account']->id, 'createdById' => $t['user']->id, 'chargeExternalId' => $paymentId, 'chargeStatus' => 'PENDING']);
        $payment = ['id' => $paymentId, 'externalReference' => "entry:{$entry->id}", 'value' => 100, 'netValue' => 95, 'billingType' => 'PIX', 'dueDate' => '2026-10-25', 'paymentDate' => '2026-10-27'];
        $send = function (string $event, string $status, string $date) use ($t, $token, $payment) {
            $id = 'evt_ur_'.self::uid();
            $this->tenantPost($t['tenant']->id, ['id' => $id, 'event' => $event, 'dateCreated' => $date, 'payment' => $payment + ['status' => $status]], $token)->assertStatus(200);

            return WebhookEvent::admin()->where('externalId', "{$t['tenant']->id}:$id")->firstOrFail();
        };
        $this->assertSame('PROCESSED', $send('PAYMENT_RECEIVED', 'RECEIVED', '2026-10-27 10:00:00')->status);
        $this->assertSame('IGNORED_STALE', $send('PAYMENT_OVERDUE', 'OVERDUE', '2026-10-26 10:00:00')->status);
        $fresh = FinancialEntry::admin()->findOrFail($entry->id);
        $this->assertTrue($fresh->settled);
        $this->assertSame('RECEIVED', $fresh->chargeStatus);
        $this->assertSame(1, FinancialEntry::admin()->where('tenantId', $t['tenant']->id)->where('documentNumber', "asaas-fee:$paymentId")->count());
        $this->assertSame('5', (string) FinancialEntry::admin()->where('documentNumber', "asaas-fee:$paymentId")->where('tenantId', $t['tenant']->id)->value('value'));
    }

    public function test_estorno_nao_e_desfeito_por_recebimento_antigo_e_nova_cobranca_e_outra_identidade(): void
    {
        $t = $this->office();
        $category = FinancialCategory::admin()->where('tenantId', $t['tenant']->id)->where('allowsEntries', true)->where('name', 'Honorários')->firstOrFail();
        $webhooks = app(WebhooksService::class);
        $pid = 'pay_'.self::uid();
        $entry = FinancialEntry::admin()->create(['tenantId' => $t['tenant']->id, 'direction' => 'IN', 'kind' => 'STANDALONE', 'dueDate' => Carbon::parse('2026-10-25'), 'description' => 'Refund ordering', 'value' => '100', 'categoryId' => $category->id, 'accountId' => $t['account']->id, 'createdById' => $t['user']->id, 'chargeExternalId' => $pid, 'chargeStatus' => 'RECEIVED', 'settled' => true]);
        $event = function (string $type, string $status, string $at) use (&$pid, $t, $entry) {
            return WebhookEvent::admin()->create(['provider' => 'SYNTHETIC', 'externalId' => self::uid(), 'scope' => 'TENANT', 'tenantId' => $t['tenant']->id, 'accountId' => $t['account']->id, 'eventType' => $type, 'eventCreatedAt' => Carbon::parse($at), 'payload' => ['payment' => ['id' => $pid, 'externalReference' => "entry:{$entry->id}", 'status' => $status, 'value' => 100, 'netValue' => 95, 'paymentDate' => '2026-10-27']]]);
        };
        $this->assertSame('PROCESSED', $webhooks->process($event('PAYMENT_REFUNDED', 'REFUNDED', '2026-10-29T12:00:00Z')->id)['status']);
        $this->assertSame('IGNORED_STALE', $webhooks->process($event('PAYMENT_RECEIVED', 'RECEIVED', '2026-10-27T12:00:00Z')->id)['status']);
        $e = FinancialEntry::admin()->findOrFail($entry->id);
        $this->assertFalse($e->settled);
        $this->assertSame('REFUNDED', $e->chargeStatus);
        foreach (['PAYMENT_UPDATED', 'PAYMENT_OVERDUE', 'PAYMENT_DELETED'] as $type) {
            $this->assertSame('IGNORED_STALE', $webhooks->process($event($type, 'OVERDUE', '2026-11-02T12:00:00Z')->id)['status']);
        }
        $e = FinancialEntry::admin()->findOrFail($entry->id);
        $this->assertSame('REFUNDED', $e->chargeStatus);
        $this->assertSame('2026-10-29T12:00:00', $e->chargeLastEventAt->utc()->format('Y-m-d\TH:i:s'));
        $pid = 'pay_'.self::uid();
        FinancialEntry::admin()->where('id', $entry->id)->update(['chargeExternalId' => $pid, 'chargeStatus' => 'PENDING', 'chargeLastEventAt' => null]);
        $this->assertSame('PROCESSED', $webhooks->process($event('PAYMENT_DELETED', 'DELETED', '2026-10-30T12:00:00Z')->id)['status']);
        $e = FinancialEntry::admin()->findOrFail($entry->id);
        $this->assertFalse($e->settled);
        $this->assertSame('CANCELED', $e->chargeStatus);
    }

    public function test_evento_de_outra_conta_ou_de_outra_cobranca_e_ignorado(): void
    {
        $t = $this->tenantWithCharge();
        $this->giveDocument($t);
        $this->connectSimulated($t);
        $charge = $t['client']->post("/financial/entries/{$t['entry']->id}/charge", ['billingType' => 'BOLETO'])->assertStatus(201);
        $webhooks = app(WebhooksService::class);
        $other = app(WebhooksService::class)->ingest(['scope' => 'TENANT', 'tenantId' => $t['tenant']->id, 'accountId' => 'conta-inexistente', 'payload' => self::event('PAYMENT_RECEIVED', $charge->json('chargeExternalId'), $t['entry']->id, '2026-11-01 10:00:00', 'RECEIVED')], ['inline' => 'await']);
        $e = WebhookEvent::admin()->findOrFail($other['id']);
        $this->assertSame('IGNORED', $e->status);
        $this->assertSame('Conta inexistente ou fora do escritório.', $e->error);
        $wrong = $webhooks->ingest(['scope' => 'TENANT', 'tenantId' => $t['tenant']->id, 'accountId' => $t['account']->id, 'payload' => self::event('PAYMENT_RECEIVED', 'pay_outra', $t['entry']->id, '2026-11-01 10:00:00', 'RECEIVED')], ['inline' => 'await']);
        $this->assertSame('IGNORED', WebhookEvent::admin()->findOrFail($wrong['id'])->status);
        $this->assertFalse(FinancialEntry::admin()->findOrFail($t['entry']->id)->settled);
    }

    public function test_simulated_payload_e_ingest_remote_state_deduplicam(): void
    {
        $p = TenantAsaasService::simulatedPayload('PAYMENT_UPDATED', ['id' => 'pay_1', 'status' => 'PENDING'], 'evt_sub_sync');
        $this->assertMatchesRegularExpression('/^evt_sub_sync_[0-9a-f]{16}$/', $p['id']);
        $this->assertSame('payment', $p['payment']['object']);
        $this->assertMatchesRegularExpression('/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/', $p['dateCreated']);
        $t = $this->tenantWithCharge();
        $svc = app(TenantAsaasService::class);
        $a = $svc->ingestRemoteState(['id' => $t['account']->id, 'tenantId' => $t['tenant']->id], 'ASAAS', ['id' => 'pay_x', 'status' => 'RECEIVED'], ['eventId' => 'link_x_'.self::uid(), 'source' => 'RECONCILE']);
        $this->assertFalse($a['duplicate']);
        $this->assertSame('ASAAS_RECONCILE', WebhookEvent::admin()->findOrFail($a['id'])->provider);
    }

    // ---------------------------------------------------------------- webhooks da plataforma até o processador real

    /** @return array{0: array<string, mixed>, 1: PlatformInvoice, 2: array<string, mixed>} */
    private function platformInvoice(): array
    {
        $t = $this->createTenantWithOwner();
        $sub = Subscription::admin()->create(['tenantId' => $t['tenant']->id, 'planId' => Plan::admin()->firstOrFail()->id, 'cycle' => 'MONTHLY', 'status' => 'ACTIVE', 'isComplimentary' => false]);
        $invoice = PlatformInvoice::admin()->create(['tenantId' => $t['tenant']->id, 'subscriptionId' => $sub->id, 'kind' => 'SUBSCRIPTION', 'value' => '100.00', 'dueDate' => Carbon::parse('2026-10-25T00:00:00Z'), 'status' => 'PENDING', 'asaasPaymentId' => 'pay_ur_'.self::uid()]);

        return [$t, $invoice, ['id' => $invoice->asaasPaymentId, 'customer' => 'synthetic-customer', 'value' => 100, 'netValue' => 95, 'billingType' => 'PIX', 'dueDate' => '2026-10-25', 'paymentDate' => '2026-10-27']];
    }

    private function deliverPlatform(string $event, array $payment, string $date): WebhookEvent
    {
        $id = 'evt_ur_'.self::uid();
        $this->platformPost(['id' => $id, 'event' => $event, 'dateCreated' => $date, 'payment' => $payment])->assertStatus(200);

        return WebhookEvent::admin()->where('externalId', $id)->firstOrFail();
    }

    public function test_overdue_mais_antigo_nao_regride_pagamento_da_plataforma(): void
    {
        [$t, $invoice, $payment] = $this->platformInvoice();
        $this->assertSame('PROCESSED', $this->deliverPlatform('PAYMENT_RECEIVED', $payment + ['status' => 'RECEIVED'], '2026-10-27 10:00:00')->status);
        $this->assertSame('IGNORED_STALE', $this->deliverPlatform('PAYMENT_OVERDUE', $payment + ['status' => 'OVERDUE'], '2026-10-26 10:00:00')->status);
        $this->assertSame('RECEIVED', PlatformInvoice::admin()->findOrFail($invoice->id)->status);
        $this->assertSame('ACTIVE', Tenant::admin()->findOrFail($t['tenant']->id)->status);
        $this->assertSame(0, AuditLog::admin()->where('tenantId', $t['tenant']->id)->where('entityId', $invoice->id)->where('action', 'billing.invoice.overdue')->count());
    }

    public function test_estorno_parcial_atrasado_nao_reduz_o_total_estornado(): void
    {
        [, $invoice, $payment] = $this->platformInvoice();
        PlatformInvoice::admin()->where('id', $invoice->id)->update(['status' => 'RECEIVED']);
        $this->assertSame('PROCESSED', $this->deliverPlatform('PAYMENT_PARTIALLY_REFUNDED', $payment + ['status' => 'RECEIVED', 'refundedValue' => 40], '2026-10-28 10:00:00')->status);
        $this->assertSame('IGNORED_STALE', $this->deliverPlatform('PAYMENT_PARTIALLY_REFUNDED', $payment + ['status' => 'RECEIVED', 'refundedValue' => 20], '2026-10-27 10:00:00')->status);
        $saved = PlatformInvoice::admin()->findOrFail($invoice->id);
        $this->assertSame('40', (string) $saved->refundedValue);
        $this->assertSame('2026-10-28T13:00:00.000Z', $saved->lastEventAt->utc()->format('Y-m-d\TH:i:s.v\Z'));
        $this->assertSame(1, AuditLog::admin()->where('entityId', $invoice->id)->where('action', 'billing.invoice.partially_refunded')->count());
    }

    public function test_parcelamento_com_contagem_zero_e_erro_de_validacao_e_nao_500(): void
    {
        $t = $this->tenantWithCharge();
        $this->connectSimulated($t);
        $r = $t['client']->post('/financial/charges', ['accountId' => $t['account']->id, 'contactId' => $t['contact']->id, 'billingType' => 'BOLETO', 'value' => '100.00', 'dueDate' => self::addDays(self::todaySP(), 1), 'installmentCount' => 0, 'fine' => ['type' => 'FIXED', 'value' => 1]]);
        $r->assertStatus(422);
        $this->assertContains('installmentCount', array_column($r->json('error.details.fieldErrors'), 'path'));
    }

    public function test_documento_invalido_do_contato_e_recusado_com_detalhes(): void
    {
        $t = $this->tenantWithCharge();
        Contact::admin()->where('id', $t['contact']->id)->update(['documents' => json_encode(['cpf' => '111'])]);
        $this->connectSimulated($t);
        $r = $t['client']->post("/financial/entries/{$t['entry']->id}/charge", ['billingType' => 'BOLETO'])->assertStatus(422);
        $this->assertSame('CONTACT_MISSING_DOCUMENT', $r->json('error.code'));
        $this->assertSame($t['contact']->id, $r->json('error.details.contactId'));
    }
}
