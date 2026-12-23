<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Jobs\HandlerJob;
use App\Core\Jobs\JobsService;
use App\Core\Services\SettingsService;
use App\Core\Support\Crypto;
use App\Models\Contact;
use App\Models\FinancialAccount;
use App\Models\FinancialCategory;
use App\Models\FinancialEntry;
use App\Models\ProviderCharge;
use App\Models\ProviderStatementLine;
use App\Models\Tenant;
use App\Models\User;
use App\Models\WebhookEvent;
use App\Modules\Asaas\AsaasService;
use App\Modules\Charges\ProviderChargeMirrorService;
use App\Modules\Efi\EfiAccountService;
use App\Modules\Efi\EfiClient;
use App\Modules\Efi\EfiGateway;
use App\Modules\Efi\EfiNotificationsService;
use App\Modules\Efi\EfiPixClient;
use App\Modules\Efi\EfiService;
use App\Modules\Efi\EfiStatus;
use App\Modules\Efi\RealEfiGateway;
use App\Modules\Efi\Schemas as EfiSchemas;
use App\Modules\Efi\SimulatedEfiGateway;
use App\Modules\Reports\ReportData;
use App\Modules\Tenants\TenantProvisioningService;
use GuzzleHttp\Promise\PromiseInterface;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Facades\Redis;
use Illuminate\Testing\TestResponse;
use RuntimeException;
use Tests\ApiClient;
use Tests\TestCase;

/**
 * Porte de apps/api/test/efi-sync.api.test.ts (certificado, saldo, extrato), de efi.api.test.ts (webhook, notificações e
 * isolamento) e de efi-notifications.test.ts. API Cobranças e API Pix respondidas por Http::fake; nenhuma chamada real.
 */
class EfiTest extends TestCase
{
    private const CLIENT_ID = EfiFake::CLIENT_ID;

    private const CLIENT_SECRET = EfiFake::CLIENT_SECRET;

    private static ?string $p12 = null;

    private EfiFake $efi;

    /** @var array<string, mixed> */
    private array $pix;

    /** @var list<array{path: string, cert: mixed, key: mixed}> */
    private array $pixCalls = [];

    protected function setUp(): void
    {
        parent::setUp();
        EfiClient::resetTokens();
        EfiPixClient::reset();
        EfiClient::$retryDelaysMs = [0, 0, 0];
        EfiPixClient::$retryDelaysMs = [0, 0];
        Http::preventStrayRequests();
        $this->efi = new EfiFake('https://cobrancas-h.api.efipay.com.br');
        $this->pix = ['saldo' => '0.00', 'bloqueios' => null, 'recebidos' => [], 'enviados' => [], 'denied' => [], 'rejectTls' => false];
        $handler = fn (Request $r, array $options) => $this->pixHandle($r, $options);
        $this->efi->install();
        Http::fake(['pix-h.api.efipay.com.br/*' => $handler, '*/v1/pdf/efi-receipt' => fn (Request $r) => Http::response('%PDF-1.7 comprovante', 200, ['Content-Type' => 'application/pdf'])]);
    }

    private static function addDays(int $n): string
    {
        return EfiGateway::addDays(EfiStatus::todaySP(), $n);
    }

    /** Certificado PKCS#12 autoassinado (sem senha), gerado para os testes. */
    private static function p12(int $days = 3650): string
    {
        if ($days === 3650 && self::$p12 !== null) {
            return self::$p12;
        }
        $config = ['private_key_bits' => 2048, 'private_key_type' => OPENSSL_KEYTYPE_RSA];
        $key = openssl_pkey_new($config);
        $csr = openssl_csr_new(['commonName' => 'orvya-teste-efi'], $key, $config);
        $x509 = openssl_csr_sign($csr, null, $key, $days, $config);
        $out = '';
        openssl_pkcs12_export($x509, $out, $key, '');
        if ($days === 3650) {
            self::$p12 = $out;
        }

        return $out;
    }

    private function pixHandle(Request $r, array $options): PromiseInterface
    {
        $path = (string) parse_url($r->url(), PHP_URL_PATH);
        $this->pixCalls[] = ['path' => $path, 'cert' => $options['cert'] ?? null, 'key' => $options['ssl_key'] ?? null, 'certPem' => is_string($options['cert'] ?? null) && is_file($options['cert']) ? file_get_contents($options['cert']) : null, 'keyPem' => is_string($options['ssl_key'] ?? null) && is_file($options['ssl_key']) ? file_get_contents($options['ssl_key']) : null];
        if ($path === '/oauth/token') {
            if ($this->pix['rejectTls']) {
                throw new ConnectionException('tls handshake');
            }

            return $r->header('Authorization')[0] === 'Basic '.base64_encode(self::CLIENT_ID.':'.self::CLIENT_SECRET)
                ? Http::response(['access_token' => 'pix-token', 'expires_in' => 3600], 200)
                : Http::response(['error' => 'invalid_client'], 401);
        }
        $scope = ['/v2/gn/saldo/' => 'gn.balance.read', '/v2/pix' => 'pix.read', '/v2/gn/pix/enviados' => 'gn.pix.send.read'][$path] ?? null;
        if (in_array($scope, $this->pix['denied'], true)) {
            return Http::response(['title' => 'Acesso negado', 'detail' => 'Escopo não autorizado'], 403);
        }
        if ($path === '/v2/gn/saldo/') {
            return Http::response(array_filter(['saldo' => $this->pix['saldo'], 'bloqueios' => $this->pix['bloqueios']], static fn ($v) => $v !== null), 200);
        }
        $q = EfiFake::queryOf($r->url());
        $inicio = strtotime($q['inicio'] ?? '2000-01-01');
        $fim = strtotime($q['fim'] ?? '2999-01-01');
        $dateOf = static fn ($p) => is_array($p['horario'] ?? null) ? ($p['horario']['liquidacao'] ?? $p['horario']['solicitacao'] ?? null) : ($p['horario'] ?? null);
        $source = $path === '/v2/pix' ? $this->pix['recebidos'] : $this->pix['enviados'];
        $items = array_values(array_filter($source, static function ($p) use ($dateOf, $inicio, $fim) {
            $at = strtotime((string) $dateOf($p));

            return $at >= $inicio && $at <= $fim;
        }));

        return Http::response(['pix' => $items, 'parametros' => ['paginacao' => ['quantidadeDePaginas' => 1]]], 200);
    }

    /** @return array{client: ApiClient, user: User, tenant: Tenant, account: FinancialAccount, token: string} */
    private function office(string $environment = 'SANDBOX'): array
    {
        $t = $this->createTenantWithOwner();
        Db::adminTx(fn () => app(TenantProvisioningService::class)->provision($t['tenant']->id, $t['user']->id));
        $account = FinancialAccount::admin()->where('tenantId', $t['tenant']->id)->where('isDefault', true)->firstOrFail();
        $token = Crypto::token(24);
        $data = ['chargeEnabled' => true, 'chargeProvider' => 'EFI', 'chargeEnvironment' => $environment, 'chargeWebhookTokenHash' => Crypto::sha256($token), 'chargeKeyLast4' => 'este'];
        if ($environment !== 'SIMULATED') {
            $data['chargeCredentialsEnc'] = app(EfiService::class)->seal($account->id, $t['tenant']->id, ['clientId' => self::CLIENT_ID, 'clientSecret' => self::CLIENT_SECRET, 'notificationToken' => $token]);
        }
        FinancialAccount::admin()->where('id', $account->id)->update($data);
        $t['account'] = FinancialAccount::admin()->where('id', $account->id)->firstOrFail();
        $t['token'] = $token;

        return $t;
    }

    private function webhook(string $tenantId, string $token, array|string|null $body, array $headers = []): TestResponse
    {
        $server = ['CONTENT_TYPE' => 'application/x-www-form-urlencoded'] + $headers;
        $content = is_array($body) ? http_build_query($body) : (string) $body;
        // A consulta à Efí roda na fila: executa aqui o que a notificação enfileirou.
        Queue::fake([HandlerJob::class]);
        $r = $this->call('POST', "/api/v1/webhooks/efi/tenant/$tenantId/$token", [], [], [], $server, $content);
        foreach (Queue::pushed(HandlerJob::class, static fn (HandlerJob $j) => $j->jobName === 'efi.notification.fetch') as $job) {
            app(JobsService::class)->execute($job->jobId, $job->jobName, $job->data, 0, $job->tries, []);
        }

        return $r;
    }

    private static function bodyContains(TestResponse $r, string $needle): bool
    {
        return str_contains((string) json_encode($r->json(), JSON_UNESCAPED_UNICODE), $needle);
    }

    private function certificateUpload(array $t, ?string $p12 = null): TestResponse
    {
        return $t['client']->upload("/financial/efi/{$t['account']->id}/certificate", 'file', $p12 ?? self::p12(), 'cert.p12');
    }

    public function test_certificado_confere_arquivo_credenciais_escopos_e_so_admin_altera(): void
    {
        $t = $this->office();
        $base = "/financial/efi/{$t['account']->id}";
        $view = $t['client']->get("$base/certificate")->assertStatus(200)->json();
        self::assertTrue($view['required']);
        self::assertFalse($view['present']);
        self::assertFalse($view['available']);
        $t['client']->get("$base/balance")->assertStatus(422);
        self::assertTrue($t['client']->post("$base/statement/sync")->assertStatus(200)->json('skipped'));
        $t['client']->post("$base/certificate")->assertStatus(422);
        $t['client']->upload("$base/certificate", 'file', str_repeat('x', 64 * 1024 + 1), 'cert.p12')->assertStatus(413);
        $t['client']->post("$base/certificate/test")->assertStatus(422);

        $garbage = $t['client']->upload("$base/certificate", 'file', 'nao e um p12', 'cert.p12');
        $garbage->assertStatus(422);
        self::assertTrue(self::bodyContains($garbage, 'certificado inválido'));

        $this->pix['rejectTls'] = true;
        $otherEnv = $this->certificateUpload($t);
        $otherEnv->assertStatus(422);
        self::assertTrue(self::bodyContains($otherEnv, 'mesmo ambiente'), json_encode($otherEnv->json()));
        $this->pix['rejectTls'] = false;

        $member = $this->addMember($t['tenant']->id, 'AUTONOMOUS_LAWYER', ['canAccessFinancial' => true]);
        $member['client']->upload("$base/certificate", 'file', self::p12(), 'cert.p12')->assertStatus(403);

        $this->pix['denied'] = ['gn.pix.send.read'];
        $up = $this->certificateUpload($t);
        $up->assertStatus(200);
        $body = $up->json();
        self::assertTrue($body['present']);
        self::assertTrue($body['available']);
        self::assertIsString($body['fingerprint']);
        self::assertIsString($body['expiresAt']);
        self::assertMatchesRegularExpression('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/D', $body['expiresAt']);
        self::assertFalse($body['expiringSoon']);
        self::assertSame(['gn.balance.read', 'pix.read', 'gn.pix.send.read'], array_column($body['probes'], 'scope'));
        self::assertSame([true, true, false], array_column($body['probes'], 'ok'));

        $row = FinancialAccount::admin()->where('id', $t['account']->id)->firstOrFail();
        self::assertStringStartsWith('v1:', $row->chargeCertificateEnc);
        self::assertStringNotContainsString(substr(base64_encode(self::p12()), 0, 40), $row->chargeCertificateEnc);
        self::assertStringNotContainsString(substr(base64_encode(self::p12()), 0, 40), $up->getContent());
        self::assertSame(base64_encode(self::p12()), app(AsaasService::class)->decryptAccountKey($t['account']->id, $t['tenant']->id, $row->chargeCertificateEnc));

        $member['client']->post("$base/certificate/test")->assertStatus(403);
        $this->pix['denied'] = [];
        $probes = $t['client']->post("$base/certificate/test")->assertStatus(200)->json('probes');
        self::assertSame([true, true, true], array_column($probes, 'ok'));

        $member['client']->del("$base/certificate")->assertStatus(403);
        $t['client']->del("$base/certificate")->assertStatus(204);
        self::assertFalse($t['client']->get("$base/certificate")->json('present'));
    }

    public function test_certificado_vencido_e_recusado(): void
    {
        $t = $this->office();
        $expired = self::p12(0);
        sleep(1);
        $r = $this->certificateUpload($t, $expired);
        $r->assertStatus(422);
        self::assertTrue(self::bodyContains($r, 'vencido'));
    }

    public function test_mtls_usa_pem_em_arquivo_temporario_e_apaga_depois(): void
    {
        $t = $this->office();
        $before = glob(sys_get_temp_dir().'/efi*') ?: [];
        $this->certificateUpload($t)->assertStatus(200);
        $paths = [];
        self::assertNotEmpty($this->pixCalls);
        foreach ($this->pixCalls as $call) {
            self::assertIsString($call['cert']);
            self::assertIsString($call['key']);
            self::assertStringContainsString('-----BEGIN CERTIFICATE-----', (string) $call['certPem']);
            self::assertStringContainsString('PRIVATE KEY-----', (string) $call['keyPem']);
            $paths[] = $call['cert'];
            $paths[] = $call['key'];
        }
        foreach ($paths as $p) {
            self::assertFileDoesNotExist($p);
        }
        self::assertSame($before, glob(sys_get_temp_dir().'/efi*') ?: []);
    }

    public function test_saldo_extrato_pix_devolucoes_boletos_totais_comprovante_e_csv(): void
    {
        $t = $this->office();
        $base = "/financial/efi/{$t['account']->id}";
        $now = time();
        $iso = static fn (int $secAgo) => gmdate('Y-m-d\TH:i:s.000\Z', $now - $secAgo);
        $this->pix['saldo'] = '2345.67';
        $this->pix['bloqueios'] = ['judicial' => '0.00', 'med' => '10.00'];
        $this->pix['recebidos'] = [[
            'endToEndId' => 'E1111', 'txid' => 'tx1', 'valor' => '300.00', 'horario' => $iso(3600), 'infoPagador' => 'Honorários outubro', 'gnExtras' => ['pagador' => ['nome' => 'Maria Recebida', 'cpf' => '12345678909', 'nomeBanco' => 'Banco Teste']],
            'devolucoes' => [['id' => 'D1', 'rtrId' => 'D1E2E', 'valor' => '50.00', 'status' => 'DEVOLVIDO', 'horario' => ['solicitacao' => $iso(1800), 'liquidacao' => $iso(1800)]]],
        ]];
        $this->pix['enviados'] = [
            ['endToEndId' => 'E2222', 'idEnvio' => 'env1', 'valor' => '120.00', 'status' => 'REALIZADO', 'horario' => ['solicitacao' => $iso(7200), 'liquidacao' => $iso(7200)], 'favorecido' => ['chave' => 'joao@teste.local', 'identificacao' => ['nome' => 'João Favorecido', 'cpf' => '***.456.789-**']]],
            ['endToEndId' => 'E3333', 'idEnvio' => 'env2', 'valor' => '999.00', 'status' => 'NAO_REALIZADO', 'horario' => ['solicitacao' => $iso(5400)], 'favorecido' => ['chave' => '+5511999999999']],
        ];
        // Boleto pago no espelho (entra no extrato) e boleto com baixa manual (não credita a conta).
        $mirror = app(ProviderChargeMirrorService::class);
        $today = self::addDays(0);
        $paid = ['id' => '9001', 'customer' => '52998224725', 'payer' => ['name' => 'Pagador boleto', 'document' => '52998224725'], 'value' => 450, 'netValue' => null, 'billingType' => 'BOLETO', 'status' => 'RECEIVED', 'dueDate' => self::addDays(2), 'paymentDate' => $today, 'clientPaymentDate' => $today, 'invoiceUrl' => null, 'bankSlipUrl' => null, 'externalReference' => null, 'description' => 'Boleto', 'deleted' => false];
        $settled = array_merge($paid, ['id' => '9002', 'status' => 'RECEIVED_IN_CASH', 'value' => 700, 'payer' => ['name' => 'Baixa manual', 'document' => '52998224725']]);
        $mirror->upsert($t['account'], [$paid, $settled]);

        $this->certificateUpload($t)->assertStatus(200);
        $sync = $t['client']->post("$base/statement/sync");
        $sync->assertStatus(200);
        self::assertSame(4, $sync->json('lines'));
        self::assertIsString($sync->json('statementSyncedAt'));
        // Repetir não duplica (linha única por origem + identificador).
        FinancialAccount::admin()->where('id', $t['account']->id)->update(['statementSyncedAt' => null]);
        $t['client']->post("$base/statement/sync")->assertStatus(200);
        self::assertSame(4, ProviderStatementLine::admin()->where('accountId', $t['account']->id)->count());

        $bal = $t['client']->get("$base/balance")->assertStatus(200)->json();
        self::assertSame('2345.67', $bal['available']);
        self::assertSame('10.00', $bal['blocked']);
        self::assertFalse($bal['simulated']);
        // 60 s em cache; `fresh` consulta de novo.
        $this->pix['saldo'] = '1.00';
        self::assertSame('2345.67', $t['client']->get("$base/balance")->json('available'));
        self::assertSame('1.00', $t['client']->get("$base/balance?fresh=true")->json('available'));
        $t['client']->get("$base/balance?fresh=talvez")->assertStatus(422);

        // Sincronização em andamento: a segunda chamada não concorre.
        Redis::connection()->set("efi:statement:lock:{$t['account']->id}", '1', 'EX', 30);
        self::assertTrue($t['client']->post("$base/statement/sync")->assertStatus(200)->json('busy'));
        Redis::connection()->del("efi:statement:lock:{$t['account']->id}");

        $st = $t['client']->get("$base/statement")->assertStatus(200)->json();
        $by = static fn (string $src) => array_values(array_filter($st['items'], static fn ($l) => $l['source'] === $src));
        $pixIn = $by('PIX_IN')[0];
        self::assertSame(['IN', '300.00', 'Maria Recebida', '***.456.789-**', 'Banco Teste', 'E1111', true], [$pixIn['direction'], $pixIn['amount'], $pixIn['counterpartName'], $pixIn['counterpartDoc'], $pixIn['counterpartBank'], $pixIn['endToEndId'], $pixIn['counted']]);
        $refund = $by('REFUND_OUT')[0];
        self::assertSame(['OUT', '50.00', 'DEVOLVIDO', true], [$refund['direction'], $refund['amount'], $refund['status'], $refund['counted']]);
        // Mais recentes primeiro; o Pix não realizado aparece, mas não conta nos totais.
        self::assertSame([['999.00', false], ['120.00', true]], array_map(static fn ($l) => [$l['amount'], $l['counted']], $by('PIX_OUT')));
        $boletos = $by('BOLETO');
        self::assertCount(1, $boletos);
        self::assertSame(['c:9001', '450.00', true, 'Pagador boleto', '9001'], [$boletos[0]['id'], $boletos[0]['amount'], $boletos[0]['dateOnly'], $boletos[0]['counterpartName'], $boletos[0]['chargeId']]);
        self::assertSame(['in' => '750.00', 'out' => '170.00', 'net' => '580.00'], $st['totals']);

        $outs = $t['client']->get("$base/statement?direction=OUT")->json();
        self::assertSame(['OUT'], array_values(array_unique(array_column($outs['items'], 'direction'))));
        $search = array_column($t['client']->get("$base/statement?q=maria")->json('items'), 'source');
        sort($search);
        self::assertSame(['PIX_IN', 'REFUND_OUT'], $search);
        self::assertSame(['BOLETO'], array_column($t['client']->get("$base/statement?q=".rawurlencode('450,00'))->json('items'), 'source'));
        self::assertSame([], $t['client']->get("$base/statement?from=".self::addDays(-60).'&to='.self::addDays(-31))->json('items'));
        $t['client']->get("$base/statement?direction=X")->assertStatus(422);
        self::assertSame('from', $t['client']->get("$base/statement?from=".self::addDays(1).'&to='.self::addDays(0))->assertStatus(422)->json('error.details.fieldErrors.0.path'));

        $line = $t['client']->get("$base/statement/".rawurlencode($pixIn['id']))->assertStatus(200)->json();
        self::assertSame(['E1111', 'tx1'], [$line['endToEndId'], $line['txid']]);
        $receipt = $t['client']->get("$base/statement/".rawurlencode($pixIn['id']).'/receipt');
        $receipt->assertStatus(200);
        self::assertStringContainsString('application/pdf', (string) $receipt->headers->get('content-type'));
        self::assertStringStartsWith('inline;', (string) $receipt->headers->get('content-disposition'));
        self::assertStringStartsWith('%PDF', $receipt->getContent());
        Http::assertSent(static fn (Request $r) => str_contains($r->url(), '/v1/pdf/efi-receipt') && $r['line']['sourceLabel'] === 'Pix recebido' && $r['accountName'] === $t['account']->name);
        $t['client']->get("$base/statement/c:9002")->assertStatus(404);
        $t['client']->get("$base/statement/l:inexistente")->assertStatus(404);

        $csv = $t['client']->get("$base/statement/export");
        $csv->assertStatus(200);
        self::assertStringContainsString('text/csv', (string) $csv->headers->get('content-type'));
        self::assertStringStartsWith("\xEF\xBB\xBF", $csv->getContent());
        self::assertStringContainsString('Pix recebido', $csv->getContent());
        self::assertStringContainsString('Maria Recebida', $csv->getContent());

        // Sem acesso ao financeiro: nada da conta.
        $noFin = $this->addMember($t['tenant']->id, 'AUTONOMOUS_LAWYER', ['canAccessFinancial' => false]);
        $noFin['client']->get("$base/statement")->assertStatus(403);
        $noFin['client']->get("$base/balance")->assertStatus(403);

        // Outro escritório: conta inexistente para ele.
        $other = $this->createTenantWithOwner();
        $other['client']->get("$base/statement")->assertStatus(404);
    }

    public function test_conta_simulada_saldo_pelos_boletos_sem_certificado(): void
    {
        $t = $this->office('SIMULATED');
        $base = "/financial/efi/{$t['account']->id}";
        $cert = $t['client']->get("$base/certificate")->json();
        self::assertFalse($cert['required']);
        self::assertTrue($cert['available']);
        $bal = $t['client']->get("$base/balance")->json();
        self::assertSame('0.00', $bal['available']);
        self::assertTrue($bal['simulated']);
        $st = $t['client']->get("$base/statement")->json();
        self::assertSame([], $st['items']);
        self::assertSame('0.00', $st['totals']['in']);
        self::assertSame('0.00', $st['totals']['out']);
        $this->certificateUpload($t)->assertStatus(422);
        $t['client']->post("$base/statement/sync")->assertStatus(200);
    }

    public function test_conta_nao_credenciada_na_efi(): void
    {
        $t = $this->createTenantWithOwner();
        Db::adminTx(fn () => app(TenantProvisioningService::class)->provision($t['tenant']->id, $t['user']->id));
        $account = FinancialAccount::admin()->where('tenantId', $t['tenant']->id)->where('isDefault', true)->firstOrFail();
        $r = $t['client']->get("/financial/efi/{$account->id}/certificate");
        $r->assertStatus(422);
        self::assertSame('ACCOUNT_NOT_EFI', $r->json('error.code'));
    }

    public function test_webhook_token_errado_corpo_invalido_e_escritorio_inexistente(): void
    {
        $t = $this->office();
        $this->webhook($t['tenant']->id, 'token-errado', ['notification' => 'abc'])->assertStatus(401);
        $this->webhook($t['tenant']->id, $t['token'], ['outra' => 'x'])->assertStatus(400);
        $this->webhook($t['tenant']->id, $t['token'], ['notification' => 'com espaço'])->assertStatus(400);
        $r = $this->webhook('tenant-inexistente-'.self::uid(), 'qualquer', ['notification' => 'abc']);
        $r->assertStatus(200);
        self::assertTrue($r->json('ignored'));
    }

    public function test_webhook_respeita_allowlist_de_ip(): void
    {
        $t = $this->office();
        $settings = app(SettingsService::class);
        $original = $settings->get('billing.webhookIps');
        try {
            $settings->set('billing.webhookIps', ['efi' => ['10.9.8.7']]);
            $this->webhook($t['tenant']->id, $t['token'], ['notification' => 'abc'])->assertStatus(403);
            // Token inválido é recusado antes da allowlist.
            $this->webhook($t['tenant']->id, 'token-errado', ['notification' => 'abc'])->assertStatus(401);
        } finally {
            if ($original === null) {
                $settings->remove('billing.webhookIps');
            } else {
                $settings->set('billing.webhookIps', $original);
            }
        }
    }

    public function test_webhook_nao_exige_sessao_nem_csrf_e_atualiza_o_espelho(): void
    {
        $t = $this->office();
        $charge = $this->efi->addExternal(['total' => 150000, 'customer' => ['name' => 'Pagador', 'cpf' => '52998224725'], 'custom_id' => null, 'expire_at' => self::addDays(5)]);
        $token = $this->efi->transition($charge['charge_id'], 'paid', ['received_by_bank_at' => self::addDays(0), 'value' => 150000]);
        $r = $this->webhook($t['tenant']->id, $t['token'], ['notification' => $token]);
        $r->assertStatus(200);
        self::assertTrue($r->json('received'));
        $mirror = ProviderCharge::admin()->where('accountId', $t['account']->id)->where('externalId', (string) $charge['charge_id'])->firstOrFail();
        self::assertSame('RECEIVED', $mirror->status);
        self::assertSame(self::addDays(0), substr((string) $mirror->paidAt, 0, 10));
        $externalId = "{$t['tenant']->id}:efi_{$charge['charge_id']}_1";
        self::assertSame(1, WebhookEvent::admin()->where('provider', 'EFI')->where('externalId', $externalId)->count());

        // A repetição da Efí é deduplicada e não lista a Efí.
        $this->webhook($t['tenant']->id, $t['token'], ['notification' => $token])->assertStatus(200);
        self::assertSame(1, WebhookEvent::admin()->where('provider', 'EFI')->where('externalId', $externalId)->count());
        self::assertEmpty(array_filter($this->efi->requests, static fn ($q) => $q['path'] === '/v1/charges'));
    }

    public function test_notificacao_da_baixa_no_lancamento_sem_tarifa(): void
    {
        $t = $this->office();
        $contact = Contact::admin()->create(['tenantId' => $t['tenant']->id, 'kind' => 'PERSON', 'isClient' => true, 'name' => 'Cliente '.self::uid(), 'createdById' => $t['user']->id]);
        $entry = FinancialEntry::admin()->create(['tenantId' => $t['tenant']->id, 'direction' => 'IN', 'kind' => 'STANDALONE', 'dueDate' => Carbon::parse(self::addDays(5).'T00:00:00Z')->utc(), 'description' => 'Honorários Efí', 'value' => '1500.00', 'categoryId' => FinancialCategory::admin()->where('tenantId', $t['tenant']->id)->where('allowsEntries', true)->firstOrFail()->id, 'accountId' => $t['account']->id, 'counterpartId' => $contact->id, 'createdById' => $t['user']->id]);
        $charge = $this->efi->addExternal(['total' => 150000, 'customer' => ['name' => 'Pagador', 'cpf' => '52998224725'], 'custom_id' => "entry-{$entry->id}", 'expire_at' => self::addDays(5)]);
        FinancialEntry::admin()->where('id', $entry->id)->update(['chargeExternalId' => (string) $charge['charge_id'], 'chargeProvider' => 'EFI', 'chargeStatus' => 'PENDING']);
        $token = $this->efi->transition($charge['charge_id'], 'paid', ['received_by_bank_at' => self::addDays(0), 'value' => 150000]);
        $this->webhook($t['tenant']->id, $t['token'], ['notification' => $token])->assertStatus(200);
        $fresh = FinancialEntry::admin()->where('id', $entry->id)->firstOrFail();
        self::assertTrue($fresh->settled);
        self::assertSame('RECEIVED', $fresh->chargeStatus);
        self::assertSame('EFI', $fresh->chargeProvider);
    }

    public function test_token_de_outra_conta_nao_processa_a_notificacao(): void
    {
        $a = $this->office();
        $b = $this->office();
        $charge = $this->efi->addExternal(['total' => 1000, 'customer' => ['name' => 'P', 'cpf' => '52998224725'], 'expire_at' => self::addDays(5)]);
        $token = $this->efi->transition($charge['charge_id'], 'paid', ['received_by_bank_at' => self::addDays(0)]);
        // Token do escritório A na URL do escritório B: recusado.
        $this->webhook($b['tenant']->id, $a['token'], ['notification' => $token])->assertStatus(401);
        self::assertSame(0, ProviderCharge::admin()->where('accountId', $b['account']->id)->count());
    }

    public function test_fila_fora_responde_503(): void
    {
        $jobs = $this->createMock(JobsService::class);
        $jobs->method('enqueue')->willThrowException(new RuntimeException('Fila temporariamente indisponível'));
        $s = $this->notificationsWith($jobs);
        try {
            $s->receive('office', 'conta', 'token');
            self::fail('Era esperado 503');
        } catch (AppError $e) {
            self::assertSame(503, $e->status);
            self::assertSame('NOTIFICATION_RETRY', $e->errorCode);
        }
    }

    public function test_notificacao_vai_para_a_fila_e_e_confirmada(): void
    {
        $jobs = $this->createMock(JobsService::class);
        $jobs->expects(self::once())->method('enqueue')->with('efi.notification.fetch', self::callback(static fn ($d) => $d['tenantId'] === 'office' && $d['accountId'] === 'conta' && $d['token'] === 'token' && $d['__tenantId'] === 'office'), self::callback(static fn ($o) => $o['attempts'] === 8 && ! isset($o['delay']) && $o['backoff'] === ['type' => 'exponential', 'delay' => 60000]))->willReturn(['id' => 'x', 'name' => 'efi.notification.fetch', 'data' => []]);
        self::assertSame(['queued' => true], $this->notificationsWith($jobs)->receive('office', 'conta', 'token'));
    }

    private function notificationsWith(JobsService $jobs): EfiNotificationsService
    {
        return new class(app(EfiService::class), $jobs, app(ProviderChargeMirrorService::class)) extends EfiNotificationsService
        {
            public function fetch(string $tenantId, string $accountId, string $token): array
            {
                throw new RuntimeException('Efí fora');
            }
        };
    }

    public function test_jobs_e_crons_registrados(): void
    {
        $jobs = app(JobsService::class);
        $names = $jobs->handlerNames();
        foreach (['efi.notification.fetch', 'efi.statement.sync.account', 'efi.statement.sync', 'efi.certificate.check'] as $name) {
            self::assertContains($name, $names);
        }
        $crons = [];
        foreach ($jobs->listCrons() as $c) {
            $crons[$c['name']] = $c['pattern'];
        }
        self::assertSame('15,45 * * * *', $crons['efi.statement.sync']);
        self::assertSame('0 7 * * 1', $crons['efi.certificate.check']);
    }

    public function test_job_sincroniza_por_conta_e_ignora_sem_certificado(): void
    {
        $t = $this->office();
        $svc = app(EfiAccountService::class);
        self::assertSame(['ignored' => true], $svc->syncById($t['tenant']->id, $t['account']->id));
        $this->certificateUpload($t)->assertStatus(200);
        $this->pix['recebidos'] = [['endToEndId' => 'EJOB', 'valor' => '1.00', 'horario' => gmdate('Y-m-d\TH:i:s\Z', time() - 60)]];
        $r = $svc->syncById($t['tenant']->id, $t['account']->id);
        self::assertSame(1, $r['lines']);
        self::assertSame(['ignored' => true], $svc->syncById('outro-tenant', $t['account']->id));
    }

    public function test_cron_avisa_certificado_vencendo(): void
    {
        $t = $this->office();
        $soon = Carbon::now()->addDays(10);
        FinancialAccount::admin()->where('id', $t['account']->id)->update(['chargeCertificateEnc' => 'v1:x:y:z', 'chargeCertificateExpiresAt' => $soon]);
        $r = app(EfiAccountService::class)->checkCertificates();
        self::assertGreaterThanOrEqual(1, $r['accounts']);
        self::assertGreaterThanOrEqual(1, $r['notified']);
    }

    public function test_sync_all_continua_apos_falha_de_uma_conta(): void
    {
        $ok = $this->office();
        $this->certificateUpload($ok)->assertStatus(200);
        $bad = $this->office();
        FinancialAccount::admin()->where('id', $bad['account']->id)->update(['chargeCertificateEnc' => 'v1:invalido:invalido:invalido']);
        $r = app(EfiAccountService::class)->syncAll();
        self::assertGreaterThanOrEqual(2, $r['accounts']);
        self::assertGreaterThanOrEqual(1, $r['ok']);
        self::assertLessThan($r['accounts'], $r['ok']);
    }

    public function test_credenciais_seladas_com_aad_da_conta(): void
    {
        $t = $this->office();
        $efi = app(EfiService::class);
        $creds = $efi->credentialsOf($t['account']);
        self::assertSame(self::CLIENT_ID, $creds['clientId']);
        self::assertSame($t['token'], $creds['notificationToken']);
        self::assertStringNotContainsString(self::CLIENT_SECRET, $t['account']->chargeCredentialsEnc);
        $other = clone $t['account'];
        $other->id = 'outra-conta';
        $this->expectException(\Throwable::class);
        $efi->credentialsOf($other);
    }

    public function test_reports_consome_statement_e_export_csv(): void
    {
        $t = $this->office('SIMULATED');
        $svc = app(EfiAccountService::class);
        $f = ['from' => self::addDays(-5), 'to' => self::addDays(0)];
        $total = Ctx::runAsTenant($t['tenant']->id, fn () => $svc->statement($t['account']->id, EfiSchemas::statementQuery()->parse(array_merge($f, ['page' => 1, 'pageSize' => 1])))['total']);
        self::assertSame(0, $total);
        $csv = Ctx::runAsTenant($t['tenant']->id, fn () => $svc->exportCsv($t['account']->id, EfiSchemas::statementQuery()->parse($f)));
        self::assertStringContainsString('Data;Hora;Tipo;Situação;Contraparte;Documento;Instituição;Descrição;Entrada;Saída;Identificador', $csv);
        self::assertIsArray(ReportData::spreadsheetRecords($csv, true));
    }

    public function test_espelho_lista_cobrancas_emitidas_fora_do_orvya(): void
    {
        $t = $this->office();
        $cpf = '52998224725';
        Contact::admin()->create(['tenantId' => $t['tenant']->id, 'kind' => 'PERSON', 'isClient' => true, 'name' => 'Cliente '.self::uid(), 'documents' => ['cpf' => $cpf], 'createdById' => $t['user']->id]);
        $ext = $this->efi->addExternal(['total' => 150000, 'customer' => ['name' => 'Pagador do painel', 'cpf' => $cpf], 'expire_at' => self::addDays(10)]);
        app(ProviderChargeMirrorService::class)->syncAccountById($t['tenant']->id, $t['account']->id, ProviderChargeMirrorService::QUICK_SYNC_DAYS);
        $row = ProviderCharge::admin()->where('accountId', $t['account']->id)->where('externalId', (string) $ext['charge_id'])->firstOrFail();
        self::assertSame($t['tenant']->id, $row->tenantId);
        self::assertSame('EFI', $row->provider);
        self::assertNull($row->ref);
        self::assertSame(self::addDays(10), $row->dueDate);
        self::assertSame('PENDING', $row->status);
        self::assertSame('Pagador do painel', $row->payerName);
        self::assertSame('1500', (string) $row->value);
        self::assertNotNull($row->contactId);
    }

    public function test_notificacao_de_parcela_de_carne_baixa_so_nela(): void
    {
        $t = $this->office();
        $gw = app(EfiService::class)->forAccount($t['account']);
        $first = $gw->createPayment(['customer' => '52998224725', 'payer' => ['name' => 'Maria', 'document' => '52998224725'], 'billingType' => 'CARNET', 'totalValue' => 300, 'installmentCount' => 3, 'dueDate' => self::addDays(5), 'description' => 'Acordo', 'externalReference' => 'charge:'.self::uid()]);
        $second = $first['id'] + 1;
        $token = $this->efi->transition($second, 'paid', ['received_by_bank_at' => self::addDays(0), 'value' => 10000]);
        $this->webhook($t['tenant']->id, $t['token'], ['notification' => $token])->assertStatus(200);
        $rows = ProviderCharge::admin()->where('accountId', $t['account']->id)->get();
        self::assertCount(1, $rows);
        self::assertSame((string) $second, $rows[0]->externalId);
        self::assertSame('RECEIVED', $rows[0]->status);
        self::assertSame("{$t['tenant']->id}:efi_{$second}_1", WebhookEvent::admin()->where('tenantId', $t['tenant']->id)->where('provider', 'EFI')->firstOrFail()->externalId);
    }

    /** @return array{client: ApiClient, user: User, tenant: Tenant, account: FinancialAccount, contact: Contact, entry: FinancialEntry} */
    private function officeWithEntry(): array
    {
        $t = $this->createTenantWithOwner();
        Db::adminTx(fn () => app(TenantProvisioningService::class)->provision($t['tenant']->id, $t['user']->id));
        $t['account'] = FinancialAccount::admin()->where('tenantId', $t['tenant']->id)->where('isDefault', true)->firstOrFail();
        $t['contact'] = Contact::admin()->create(['tenantId' => $t['tenant']->id, 'kind' => 'PERSON', 'isClient' => true, 'name' => 'Cliente '.self::uid(), 'documents' => ['cpf' => '52998224725'], 'emails' => [['type' => 'PERSONAL', 'address' => 'cli-'.self::uid().'@teste.local']], 'createdById' => $t['user']->id]);
        $category = FinancialCategory::admin()->where('tenantId', $t['tenant']->id)->where('allowsEntries', true)->where('name', 'Honorários')->firstOrFail();
        $t['entry'] = FinancialEntry::admin()->create(['tenantId' => $t['tenant']->id, 'direction' => 'IN', 'kind' => 'STANDALONE', 'dueDate' => Carbon::parse(self::addDays(5).'T00:00:00Z')->utc(), 'description' => 'Honorários Efí', 'value' => '1500.00', 'categoryId' => $category->id, 'accountId' => $t['account']->id, 'counterpartId' => $t['contact']->id, 'createdById' => $t['user']->id]);

        return $t;
    }

    public function test_credencia_mascara_client_id_nunca_expoe_segredo_e_recusa_trocar_provedor(): void
    {
        $t = $this->officeWithEntry();
        $base = "/financial/accounts/{$t['account']->id}/charge-provider";
        $creds = ['clientId' => self::CLIENT_ID, 'clientSecret' => self::CLIENT_SECRET];
        $bad = $t['client']->post("$base/test", ['provider' => 'EFI', 'environment' => 'SANDBOX', 'clientId' => 'x', 'clientSecret' => 'y'])->json();
        self::assertFalse($bad['ok']);
        self::assertSame('EFI_INVALID_CREDENTIALS', $bad['code']);
        $t['client']->post("$base/connect", ['provider' => 'EFI', 'environment' => 'SANDBOX', 'clientId' => self::CLIENT_ID])->assertStatus(422);
        $ok = $t['client']->post("$base/connect", array_merge(['provider' => 'EFI', 'environment' => 'SANDBOX', 'settings' => ['daysToWriteOff' => 10]], $creds));
        $ok->assertStatus(200);
        self::assertSame('EFI', $ok->json('provider'));
        self::assertTrue($ok->json('enabled'));
        self::assertSame('SANDBOX', $ok->json('environment'));
        self::assertSame('Client_Id ••••••••este', $ok->json('keyMasked'));
        self::assertSame(['dueDate'], $ok->json('capabilities.editableFields'));
        self::assertStringNotContainsString(self::CLIENT_SECRET, $ok->getContent());
        $row = FinancialAccount::admin()->where('id', $t['account']->id)->firstOrFail();
        self::assertSame('EFI', $row->chargeProvider);
        self::assertTrue($row->chargeEnabled);
        self::assertNull($row->chargeWebhookId);
        self::assertStringNotContainsString(self::CLIENT_SECRET, $row->chargeCredentialsEnc);
        self::assertSame(self::CLIENT_SECRET, app(EfiService::class)->credentialsOf($row)['clientSecret']);
        $asaas = $t['client']->post("$base/connect", ['provider' => 'ASAAS', 'environment' => 'SIMULATED']);
        $asaas->assertStatus(409);
        self::assertSame('CHARGE_PROVIDER_IN_USE', $asaas->json('error.code'));
        self::assertTrue($t['client']->post("$base/webhook/verify")->json('notApplicable'));
        // Recredenciar mantém o token: notificações de cobranças já emitidas continuam aceitas.
        $t['client']->post("$base/connect", array_merge(['provider' => 'EFI', 'environment' => 'SANDBOX'], $creds))->assertStatus(200);
        self::assertSame($row->chargeWebhookTokenHash, FinancialAccount::admin()->where('id', $t['account']->id)->firstOrFail()->chargeWebhookTokenHash);
    }

    public function test_cobra_lancamento_notificacao_da_baixa_uma_unica_vez_e_sem_tarifa(): void
    {
        $t = $this->officeWithEntry();
        $t['client']->post("/financial/accounts/{$t['account']->id}/charge-provider/connect", ['provider' => 'EFI', 'environment' => 'SANDBOX', 'clientId' => self::CLIENT_ID, 'clientSecret' => self::CLIENT_SECRET])->assertStatus(200);
        $ch = $t['client']->post("/financial/entries/{$t['entry']->id}/charge", ['billingType' => 'BOLETO']);
        $ch->assertStatus(201);
        self::assertSame('PENDING', $ch->json('status'));
        self::assertIsString($ch->json('identificationField'));
        self::assertIsString($ch->json('pix.payload'));
        $sent = array_values(array_filter($this->efi->requests, static fn ($r) => $r['path'] === '/v1/charge/one-step'))[0]['body'];
        self::assertSame("entry-{$t['entry']->id}", $sent['metadata']['custom_id']);
        self::assertStringContainsString("/api/v1/webhooks/efi/tenant/{$t['tenant']->id}/", $sent['metadata']['notification_url']);
        self::assertSame($t['contact']->name, $sent['payment']['banking_billet']['customer']['name']);
        self::assertSame('52998224725', $sent['payment']['banking_billet']['customer']['cpf']);
        self::assertIsString($sent['payment']['banking_billet']['customer']['email']);
        $entry = FinancialEntry::admin()->where('id', $t['entry']->id)->firstOrFail();
        self::assertSame(['EFI', $ch->json('chargeExternalId'), 'PENDING'], [$entry->chargeProvider, $entry->chargeExternalId, $entry->chargeStatus]);

        $chargeId = (int) $ch->json('chargeExternalId');
        $token = $this->efi->transition($chargeId, 'paid', ['received_by_bank_at' => self::addDays(0), 'value' => 150000]);
        $tokenUrl = basename($sent['metadata']['notification_url']);
        $this->webhook($t['tenant']->id, $tokenUrl, ['notification' => $token])->assertStatus(200);
        $paid = FinancialEntry::admin()->where('id', $t['entry']->id)->firstOrFail();
        self::assertTrue($paid->settled);
        self::assertSame('RECEIVED', $paid->chargeStatus);
        self::assertSame(self::addDays(0), $paid->settledAt->format('Y-m-d'));
        // A Efí repete a notificação até 10 vezes: o mesmo evento não gera um segundo efeito.
        $this->webhook($t['tenant']->id, $tokenUrl, ['notification' => $token])->assertStatus(200);
        $events = WebhookEvent::admin()->where('tenantId', $t['tenant']->id)->where('provider', 'EFI')->get();
        self::assertCount(1, $events);
        self::assertSame('PROCESSED', $events[0]->status);
        self::assertSame(0, FinancialEntry::admin()->where('tenantId', $t['tenant']->id)->where('direction', 'OUT')->where('description', 'like', 'Tarifa%')->count());
    }

    public function test_conta_simulada_ignora_notificacao_e_credenciais_sao_testadas(): void
    {
        $t = $this->office('SIMULATED');
        FinancialAccount::admin()->where('id', $t['account']->id)->update(['chargeCredentialsEnc' => app(EfiService::class)->seal($t['account']->id, $t['tenant']->id, ['notificationToken' => $t['token']])]);
        $this->webhook($t['tenant']->id, $t['token'], ['notification' => 'abc'])->assertStatus(200);
        self::assertSame([], $this->efi->requests);
        self::assertSame(['ok' => true, 'walletId' => null, 'balance' => null], app(EfiService::class)->gatewayForCredentials(['clientId' => self::CLIENT_ID, 'clientSecret' => self::CLIENT_SECRET], 'SANDBOX')->test());
    }

    public function test_url_de_notificacao_e_gateway_da_conta(): void
    {
        $t = $this->office();
        $gw = app(EfiService::class)->forAccount($t['account']);
        self::assertInstanceOf(RealEfiGateway::class, $gw);
        self::assertSame('SANDBOX', $gw->mode);
        self::assertSame(config('orvya.app_url')."/api/v1/webhooks/efi/tenant/{$t['tenant']->id}/{$t['token']}", app(EfiService::class)->notificationUrl($t['tenant']->id, $t['token']));
        $sim = FinancialAccount::admin()->where('id', $t['account']->id)->firstOrFail();
        $sim->chargeEnvironment = 'SIMULATED';
        self::assertInstanceOf(SimulatedEfiGateway::class, app(EfiService::class)->forAccount($sim));
    }
}
