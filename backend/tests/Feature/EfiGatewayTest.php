<?php

namespace Tests\Feature;

use App\Core\Errors\AppError;
use App\Modules\Efi\EfiClient;
use App\Modules\Efi\EfiGateway;
use App\Modules\Efi\EfiService;
use App\Modules\Efi\EfiStatus;
use App\Modules\Efi\EfiUpstreamError;
use App\Modules\Efi\RealEfiGateway;
use App\Modules\Efi\RedisEfiMetaStore;
use App\Modules\Efi\SimulatedEfiGateway;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Redis;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/** Porte de apps/api/test/efi-gateway.test.ts: OAuth, conversões, gateway real (contra Http::fake) e simulado. */
class EfiGatewayTest extends TestCase
{
    private EfiFake $efi;

    private array $creds = ['clientId' => EfiFake::CLIENT_ID, 'clientSecret' => EfiFake::CLIENT_SECRET];

    private array $payer = ['name' => 'Maria Teste', 'document' => '94271564656', 'email' => 'maria@teste.local', 'phone' => '(51) 99999-8888'];

    private array $retries;

    protected function setUp(): void
    {
        parent::setUp();
        EfiClient::resetTokens();
        $this->retries = EfiClient::$retryDelaysMs;
        EfiClient::$retryDelaysMs = [0, 0, 0];
        Http::preventStrayRequests();
        $this->efi = new EfiFake;
        $this->efi->install();
    }

    protected function tearDown(): void
    {
        EfiClient::$retryDelaysMs = $this->retries;
        parent::tearDown();
    }

    private static function addDays(int $n): string
    {
        return EfiGateway::addDays(EfiStatus::todaySP(), $n);
    }

    private function client(?array $creds = null): EfiClient
    {
        return new EfiClient($creds ?? $this->creds, $this->efi->host);
    }

    private function gateway(?object $meta = null, array $extra = []): RealEfiGateway
    {
        return new RealEfiGateway($this->client(), 'SANDBOX', array_merge(['notificationUrl' => 'https://orvya.test/api/v1/webhooks/efi/tenant/t1/tok', 'meta' => $meta ?? EfiFake::memoryMeta()], $extra));
    }

    private function firstRequest(string $path): array
    {
        foreach ($this->efi->requests as $r) {
            if ($r['path'] === $path) {
                return $r;
            }
        }
        self::fail("Sem requisição para $path");
    }

    private function requestCount(string $path): int
    {
        return count(array_filter($this->efi->requests, static fn ($r) => $r['path'] === $path));
    }

    private function listQuery(): array
    {
        return ['charge_type' => 'billet', 'begin_date' => self::addDays(-1), 'end_date' => self::addDays(0)];
    }

    private function thrown(callable $fn): AppError
    {
        try {
            $fn();
        } catch (AppError $e) {
            return $e;
        }
        self::fail('Era esperada uma exceção AppError');
    }

    public static function statuses(): array
    {
        return [
            ['paid', 'RECEIVED'], ['settled', 'RECEIVED_IN_CASH'], ['identified', 'CONFIRMED'], ['approved', 'CONFIRMED'], ['unpaid', 'OVERDUE'],
            ['refunded', 'REFUNDED'], ['contested', 'CHARGEBACK_REQUESTED'], ['canceled', 'CANCELED'], ['expired', 'CANCELED'], ['waiting', 'PENDING'], ['link', 'PENDING'], ['new', 'PENDING'],
        ];
    }

    #[DataProvider('statuses')]
    public function test_situacao_vira_status_canonico(string $efi, string $canonical): void
    {
        self::assertSame($canonical, EfiStatus::efiStatus($efi, '2026-12-01', '2026-11-01'));
    }

    public function test_aguardando_depois_do_vencimento_e_vencida(): void
    {
        self::assertSame('OVERDUE', EfiStatus::efiStatus('waiting', '2026-10-01', '2026-10-02'));
        self::assertSame('PENDING', EfiStatus::efiStatus('waiting', '2026-10-02', '2026-10-02'));
    }

    public function test_juros_mensais_viram_inteiro_diario_e_voltam(): void
    {
        self::assertSame(33, EfiStatus::efiDailyInterest(1));
        self::assertSame(0, EfiStatus::efiDailyInterest(0));
        self::assertSame(330, EfiStatus::efiDailyInterest(50));
        self::assertSame(0.99, EfiStatus::monthlyFromEfiInterest(33));
    }

    public function test_pagador_pf_pj_telefone_e_endereco(): void
    {
        self::assertEquals(['name' => 'Maria Teste', 'cpf' => '94271564656', 'email' => 'maria@teste.local', 'phone_number' => '51999998888'], EfiGateway::efiCustomer($this->payer));
        self::assertEquals(
            ['juridical_person' => ['corporate_name' => 'Empresa X', 'cnpj' => '99794567000144'], 'address' => ['street' => 'Rua A', 'number' => '1', 'neighborhood' => 'Centro', 'zipcode' => '35400000', 'city' => 'Ouro Preto', 'state' => 'MG']],
            EfiGateway::efiCustomer(['name' => 'Empresa X', 'document' => '99.794.567/0001-44', 'address' => ['street' => 'Rua A', 'number' => '1', 'district' => 'Centro', 'zipCode' => '35400-000', 'city' => 'Ouro Preto', 'state' => 'MG']]),
        );
        self::assertArrayNotHasKey('address', EfiGateway::efiCustomer(array_merge($this->payer, ['phone' => '+55 51 99999-8888', 'address' => ['street' => 'Rua A']])));
        self::assertSame('51999998888', EfiGateway::efiCustomer(array_merge($this->payer, ['phone' => '+55 51 99999-8888']))['phone_number']);
    }

    public function test_cancelada_removida_e_valores_em_centavos(): void
    {
        $p = EfiGateway::fromEfi(['charge_id' => 9, 'status' => 'canceled', 'total' => 15050, 'payment' => ['banking_billet' => ['expire_at' => '2026-12-01']]], null, '2026-11-01');
        self::assertSame('9', $p['id']);
        self::assertSame(150.5, $p['value']);
        self::assertSame('CANCELED', $p['status']);
        self::assertTrue($p['deleted']);
        self::assertSame('2026-12-01', $p['dueDate']);
    }

    public function test_referencias_custom_id(): void
    {
        self::assertSame('charge-abc', EfiGateway::toEfiRef('charge:abc'));
        self::assertSame('entry-a_b', EfiGateway::toEfiRef('entry:a:b'));
        self::assertSame('entry:e1', EfiGateway::fromEfiRef('entry-e1'));
        self::assertNull(EfiGateway::fromEfiRef(null));
    }

    public function test_mensagem_do_boleto_em_ate_quatro_linhas_de_100(): void
    {
        $msg = EfiGateway::billetMessage(str_repeat('palavra ', 80));
        $lines = explode("\n", $msg);
        self::assertCount(4, $lines);
        foreach ($lines as $l) {
            self::assertLessThanOrEqual(100, mb_strlen($l));
        }
        self::assertNull(EfiGateway::billetMessage('   '));
    }

    public function test_reaproveita_o_token_entre_chamadas(): void
    {
        $client = $this->client();
        $client->request('GET', '/v1/charges', null, $this->listQuery());
        $client->token();
        $client->request('GET', '/v1/charges', null, $this->listQuery());
        self::assertSame(1, $this->efi->authorizations);
    }

    public function test_credenciais_invalidas_sem_expor_o_segredo(): void
    {
        $e = $this->thrown(fn () => $this->client(['clientId' => 'x', 'clientSecret' => 'segredo-errado'])->test());
        self::assertSame(422, $e->status);
        self::assertSame('EFI_INVALID_CREDENTIALS', $e->errorCode);
        self::assertStringNotContainsString('segredo-errado', $e->getMessage().json_encode($e->details));
    }

    public function test_token_recusado_renova_e_repete_uma_vez(): void
    {
        $client = $this->client();
        $client->token();
        $this->efi->failNext['/v1/charges'] = ['status' => 401, 'body' => ['error' => 'unauthorized']];
        $r = $client->request('GET', '/v1/charges', null, $this->listQuery());
        self::assertIsArray($r['data']);
        self::assertSame(2, $this->efi->authorizations);
    }

    public function test_post_5xx_e_ambiguo_e_nao_repete_get_5xx_repete(): void
    {
        $client = $this->client();
        $this->efi->failNext['/v1/charge/one-step'] = ['status' => 503];
        $e = $this->thrown(fn () => $client->request('POST', '/v1/charge/one-step', ['x' => 1]));
        self::assertSame(502, $e->status);
        self::assertInstanceOf(EfiUpstreamError::class, $e);
        self::assertTrue($e->ambiguous);
        self::assertSame(1, $this->requestCount('/v1/charge/one-step'));
        $this->efi->failNext['/v1/charges'] = ['status' => 500];
        $client->request('GET', '/v1/charges', null, $this->listQuery());
        self::assertSame(2, $this->requestCount('/v1/charges'));
    }

    public function test_erro_de_validacao_vira_422_com_a_mensagem_da_efi(): void
    {
        $e = $this->thrown(fn () => $this->client()->request('POST', '/v1/charge/one-step', ['items' => [], 'payment' => ['banking_billet' => ['customer' => []]]]));
        self::assertSame(422, $e->status);
        self::assertSame('EFI_validation_error', $e->errorCode);
        self::assertStringContainsString('Dados do pagador inválidos', $e->getMessage());
    }

    public function test_emite_boleto_com_multa_juros_desconto_e_url_de_notificacao(): void
    {
        $gw = $this->gateway(null, ['daysToWriteOff' => 15]);
        $due = self::addDays(10);
        $p = $gw->createPayment(['customer' => $this->payer['document'], 'payer' => $this->payer, 'billingType' => 'BOLETO', 'value' => 150.5, 'dueDate' => $due, 'description' => 'Honorários', 'externalReference' => 'charge:abc', 'fine' => ['value' => 2, 'type' => 'PERCENTAGE'], 'interest' => ['value' => 1], 'discount' => ['value' => 5, 'type' => 'PERCENTAGE', 'dueDateLimitDays' => 3]]);
        $sent = $this->firstRequest('/v1/charge/one-step')['body'];
        self::assertEquals([['name' => 'Honorários', 'value' => 15050, 'amount' => 1]], $sent['items']);
        self::assertEquals(['custom_id' => 'charge-abc', 'notification_url' => 'https://orvya.test/api/v1/webhooks/efi/tenant/t1/tok'], $sent['metadata']);
        $billet = $sent['payment']['banking_billet'];
        self::assertSame('Maria Teste', $billet['customer']['name']);
        self::assertSame($due, $billet['expire_at']);
        self::assertEquals(['fine' => 200, 'interest' => 33, 'days_to_write_off' => 15], $billet['configurations']);
        self::assertSame('percentage', $billet['conditional_discount']['type']);
        self::assertSame(500, $billet['conditional_discount']['value']);
        self::assertSame(EfiGateway::addDays($due, -3), $billet['conditional_discount']['until_date']);
        self::assertSame('Honorários', $billet['message']);
        self::assertSame('PENDING', $p['status']);
        self::assertSame(150.5, $p['value']);
        self::assertSame('BOLETO', $p['billingType']);
        self::assertSame('charge:abc', $p['externalReference']);
        self::assertSame('Honorários', $p['description']);
        self::assertSame('Maria Teste', $p['payer']['name']);
        self::assertStringContainsString($p['id'], $gw->identificationField($p['id'])['identificationField']);
        self::assertStringContainsString($p['id'], $gw->pixQrCode($p['id'])['payload']);
        self::assertSame('QUJD', $gw->pixQrCode($p['id'])['encodedImage']);
        self::assertMatchesRegularExpression('#^https://download\.efipay\.com\.br/#', $gw->getPayment($p['id'])['bankSlipUrl']);
    }

    public function test_cartao_gera_link_e_guarda_o_link(): void
    {
        $gw = $this->gateway();
        $p = $gw->createPayment(['customer' => $this->payer['document'], 'payer' => $this->payer, 'billingType' => 'CREDIT_CARD', 'value' => 80, 'dueDate' => self::addDays(5), 'description' => 'Consulta']);
        self::assertMatchesRegularExpression('/pagamento\.efipay/', $p['invoiceUrl']);
        self::assertSame('credit_card', $this->firstRequest('/v1/charge/one-step/link')['body']['settings']['payment_method']);
        $again = $gw->getPayment($p['id']);
        self::assertSame($p['invoiceUrl'], $again['invoiceUrl']);
        self::assertSame('CREDIT_CARD', $again['billingType']);
        self::assertSame('PENDING', $again['status']);
    }

    public function test_recusa_parcelamento_fora_do_carne_e_multa_fixa_antes_de_chamar(): void
    {
        $gw = $this->gateway();
        $e = $this->thrown(fn () => $gw->createPayment(['customer' => 'x', 'payer' => $this->payer, 'billingType' => 'BOLETO', 'totalValue' => 300, 'installmentCount' => 3, 'dueDate' => self::addDays(5)]));
        self::assertSame(422, $e->status);
        $e = $this->thrown(fn () => $gw->createPayment(['customer' => 'x', 'payer' => $this->payer, 'billingType' => 'BOLETO', 'value' => 300, 'dueDate' => self::addDays(5), 'fine' => ['value' => 10, 'type' => 'FIXED']]));
        self::assertSame('CHARGE_UNSUPPORTED', $e->errorCode);
        self::assertSame(0, $this->requestCount('/v1/charge/one-step'));
        $e = $this->thrown(fn () => $gw->createPayment(['customer' => 'x', 'billingType' => 'BOLETO', 'value' => 300, 'dueDate' => self::addDays(5)]));
        self::assertSame('CONTACT_MISSING_DOCUMENT', $e->errorCode);
    }

    public function test_emissao_inconclusiva_adota_a_cobranca_em_vez_de_duplicar(): void
    {
        $gw = $this->gateway();
        $input = ['customer' => 'x', 'payer' => $this->payer, 'billingType' => 'BOLETO', 'value' => 50, 'dueDate' => self::addDays(5), 'externalReference' => 'entry:e1'];
        $first = $gw->createPayment($input);
        $this->efi->failNext['/v1/charge/one-step'] = ['status' => 503];
        $adopted = $gw->createPayment($input);
        self::assertSame($first['id'], $adopted['id']);
        self::assertCount(1, $this->efi->charges);
    }

    public function test_lista_pelo_vencimento_altera_cancela_e_da_baixa(): void
    {
        $gw = $this->gateway();
        $a = $gw->createPayment(['customer' => 'x', 'payer' => $this->payer, 'billingType' => 'BOLETO', 'value' => 10, 'dueDate' => self::addDays(3), 'externalReference' => 'charge:a']);
        $b = $gw->createPayment(['customer' => 'x', 'payer' => $this->payer, 'billingType' => 'BOLETO', 'value' => 20, 'dueDate' => self::addDays(40), 'externalReference' => 'charge:b']);
        self::assertSame([$a['id']], array_column($gw->listPayments(['dueFrom' => self::addDays(0), 'dueTo' => self::addDays(10)]), 'id'));
        self::assertSame($b['id'], $gw->findPaymentByExternalReference('charge:b')['id']);
        $moved = $gw->updatePayment($a['id'], ['dueDate' => self::addDays(20)]);
        self::assertSame(self::addDays(20), $moved['dueDate']);
        $gw->deletePayment($b['id']);
        $canceled = $gw->getPayment($b['id']);
        self::assertSame('CANCELED', $canceled['status']);
        self::assertTrue($canceled['deleted']);
        $gw->sandboxConfirm($a['id']);
        self::assertSame('RECEIVED_IN_CASH', $gw->getPayment($a['id'])['status']);
    }

    public function test_sandbox_confirm_somente_em_homologacao(): void
    {
        $gw = new RealEfiGateway($this->client(), 'PRODUCTION', ['notificationUrl' => null, 'meta' => EfiFake::memoryMeta()]);
        $e = $this->thrown(fn () => $gw->sandboxConfirm('1'));
        self::assertSame(409, $e->status);
        self::assertSame('NOT_SANDBOX', $e->errorCode);
    }

    public function test_carne_divide_o_total_e_opera_parcela_pelo_carne(): void
    {
        $this->efi->parcelsAsCharges = false;
        $meta = EfiFake::memoryMeta();
        $gw = $this->gateway($meta);
        $due = self::addDays(5);
        $first = $gw->createPayment(['customer' => 'x', 'payer' => $this->payer, 'billingType' => 'CARNET', 'totalValue' => 300, 'installmentCount' => 3, 'dueDate' => $due, 'description' => 'Acordo', 'externalReference' => 'charge:k1', 'fine' => ['value' => 2, 'type' => 'PERCENTAGE'], 'interest' => ['value' => 1]]);
        $sent = $this->firstRequest('/v1/carnet')['body'];
        self::assertSame(3, $sent['repeats']);
        self::assertTrue($sent['split_items']);
        self::assertSame($due, $sent['expire_at']);
        self::assertSame(30000, $sent['items'][0]['value']);
        self::assertEquals(['fine' => 200, 'interest' => 33], $sent['configurations']);
        self::assertSame('charge-k1', $sent['metadata']['custom_id']);
        self::assertSame('charge:k1', $first['externalReference']);
        self::assertSame('CARNET', $first['billingType']);
        self::assertSame(1, $first['installmentNumber']);
        self::assertSame(100, $first['value']);
        self::assertSame($due, $first['dueDate']);
        self::assertSame('Parcela 1 de 3. Acordo', $first['description']);
        self::assertSame('PENDING', $first['status']);
        self::assertCount(3, $meta->data);
        uasort($meta->data, static fn ($x, $y) => ($x['parcel'] ?? 0) <=> ($y['parcel'] ?? 0));
        $second = (string) array_keys($meta->data)[1];
        $p2 = $gw->getPayment($second);
        self::assertSame($second, $p2['id']);
        self::assertSame(2, $p2['installmentNumber']);
        self::assertSame('CARNET', $p2['billingType']);
        self::assertStringContainsString('/carne/', $p2['bankSlipUrl']);
        self::assertStringContainsString($second, $gw->identificationField($second)['identificationField']);
        self::assertStringContainsString($second, $gw->pixQrCode($second)['payload']);
        $moved = $gw->updatePayment($second, ['dueDate' => self::addDays(70)]);
        self::assertSame(self::addDays(70), $moved['dueDate']);
        self::assertNotEmpty(array_filter($this->efi->requests, static fn ($r) => $r['method'] === 'PUT' && preg_match('#/v1/carnet/\d+/parcel/2$#', $r['path'])));
        $gw->deletePayment($second);
        $deleted = $gw->getPayment($second);
        self::assertSame('CANCELED', $deleted['status']);
        self::assertTrue($deleted['deleted']);
        $gw->sandboxConfirm($first['id']);
        self::assertSame('RECEIVED_IN_CASH', $gw->getPayment($first['id'])['status']);
    }

    public function test_carne_de_uma_parcela_sem_desconto(): void
    {
        $gw = $this->gateway();
        $e = $this->thrown(fn () => $gw->createPayment(['customer' => 'x', 'payer' => $this->payer, 'billingType' => 'CARNET', 'totalValue' => 100, 'installmentCount' => 2, 'dueDate' => self::addDays(5), 'discount' => ['value' => 5, 'type' => 'PERCENTAGE']]));
        self::assertSame(422, $e->status);
        $e = $this->thrown(fn () => $gw->createPayment(['customer' => 'x', 'payer' => $this->payer, 'billingType' => 'BOLETO', 'totalValue' => 100, 'installmentCount' => 2, 'dueDate' => self::addDays(5)]));
        self::assertSame(422, $e->status);
        self::assertSame(0, $this->requestCount('/v1/carnet'));
        $single = $gw->createPayment(['customer' => 'x', 'payer' => $this->payer, 'billingType' => 'CARNET', 'value' => 100, 'dueDate' => self::addDays(5), 'description' => 'Consulta', 'externalReference' => 'entry:e9']);
        $body = $this->firstRequest('/v1/carnet')['body'];
        self::assertSame(1, $body['repeats']);
        self::assertSame('entry-e9', $body['metadata']['custom_id']);
        self::assertSame('CARNET', $single['billingType']);
        self::assertSame(100, $single['value']);
        self::assertSame(1, $single['installmentNumber']);
        self::assertSame('Consulta', $single['description']);
        self::assertSame('entry:e9', $single['externalReference']);
        $again = $gw->getPayment($single['id']);
        self::assertSame('CARNET', $again['billingType']);
        self::assertSame(1, $again['installmentNumber']);
        self::assertMatchesRegularExpression('#^https://download\.efipay\.com\.br/#', $again['bankSlipUrl']);
        self::assertSame(self::addDays(5), $again['dueDate']);
        self::assertStringContainsString($single['id'], $gw->identificationField($single['id'])['identificationField']);
    }

    public function test_erro_de_validacao_500_e_recusa_definitiva_sem_procurar_orfa(): void
    {
        $gw = $this->gateway();
        $this->efi->failNext['/v1/charge/one-step'] = ['status' => 500, 'body' => ['code' => 3500034, 'error' => 'validation_error', 'error_description' => 'A propriedade [x] é inválida.']];
        $e = $this->thrown(fn () => $gw->createPayment(['customer' => 'x', 'payer' => $this->payer, 'billingType' => 'BOLETO', 'value' => 50, 'dueDate' => self::addDays(5), 'externalReference' => 'entry:e2']));
        self::assertSame(422, $e->status);
        self::assertSame('EFI_validation_error', $e->errorCode);
        self::assertStringContainsString('[x]', $e->getMessage());
        self::assertSame(0, $this->requestCount('/v1/charges'));
    }

    public function test_notificacao_historico_pelo_token_em_qualquer_ordem(): void
    {
        $gw = $this->gateway();
        $p = $gw->createPayment(['customer' => 'x', 'payer' => $this->payer, 'billingType' => 'BOLETO', 'value' => 10, 'dueDate' => self::addDays(3)]);
        $this->efi->transition((int) $p['id'], 'unpaid');
        $token = $this->efi->transition((int) $p['id'], 'paid', ['received_by_bank_at' => self::addDays(0), 'value' => 1000]);
        $events = $gw->notification($token);
        self::assertSame([2, 1], array_column($events, 'id'));
        self::assertSame('charge', $events[0]['type']);
        self::assertSame('paid', $events[0]['status']['current']);
        self::assertSame((int) $p['id'], $events[0]['identifiers']['charge_id']);
        self::assertSame('RECEIVED', $gw->getPayment($p['id'])['status']);
    }

    public function test_detalhe_do_carne_vincula_referencia_e_reenvia(): void
    {
        $meta = EfiFake::memoryMeta();
        $gw = $this->gateway($meta);
        $first = $gw->createPayment(['customer' => 'x', 'payer' => $this->payer, 'billingType' => 'CARNET', 'totalValue' => 200, 'installmentCount' => 2, 'dueDate' => self::addDays(5), 'description' => 'Acordo']);
        $carnetId = $meta->data[$first['id']]['carnetId'];
        $detail = $gw->carnetDetail($carnetId);
        self::assertSame($carnetId, $detail['id']);
        self::assertCount(2, $detail['parcels']);
        self::assertSame(1, $detail['parcels'][0]['installmentNumber']);
        self::assertStringContainsString('/carne/', $detail['parcels'][1]['links']['pdf']);
        self::assertSame('Maria Teste', $detail['customer']['name']);
        $parcelDetail = $gw->chargeDetail($first['id']);
        self::assertSame($carnetId, $parcelDetail['carnet']['id']);
        self::assertSame(2, $parcelDetail['carnet']['parcels']);
        $gw->resend(['carnetId' => $carnetId], 'cliente@teste.local');
        self::assertSame((int) $carnetId, $this->efi->resends[0]['carnet']);
        $avulso = $gw->createPayment(['customer' => 'x', 'payer' => $this->payer, 'billingType' => 'BOLETO', 'value' => 10, 'dueDate' => self::addDays(5)]);
        $gw->linkReference($avulso['id'], 'entry:lanc1');
        self::assertSame('entry-lanc1', $this->efi->charges[(int) $avulso['id']]['custom_id']);
        self::assertStringContainsString('/webhooks/efi/tenant/', $this->efi->charges[(int) $avulso['id']]['notification_url']);
        $e = $this->thrown(fn () => $gw->linkReference($first['id'], 'entry:lanc2'));
        self::assertSame('CHARGE_UNSUPPORTED', $e->errorCode);
        $gw->addNote(['chargeId' => $avulso['id']], 'Observação');
        self::assertSame('Observação', $this->efi->charges[(int) $avulso['id']]['notes'][0]['message']);
    }

    public function test_recursos_nao_oferecidos(): void
    {
        $gw = $this->gateway();
        foreach ([fn () => $gw->createCustomer([]), fn () => $gw->createInvoice([]), fn () => $gw->municipalServices('x'), fn () => $gw->saveWebhook([]), fn () => $gw->sandboxOverdue('1')] as $call) {
            self::assertSame('CHARGE_UNSUPPORTED', $this->thrown($call)->errorCode);
        }
        self::assertSame([], $gw->listCustomers());
        self::assertSame([], $gw->listWebhooks());
        self::assertNull($gw->getCustomer('x'));
    }

    public function test_meta_store_redis_devolve_na_ordem_dos_ids(): void
    {
        $key = 'efi:meta:teste:'.self::uid();
        try {
            $store = new RedisEfiMetaStore($key);
            $store->set('1', ['description' => 'um']);
            $store->set('5', ['description' => 'cinco']);
            $got = $store->get(['1', '5', '9']);
            self::assertSame('um', $got['1']['description']);
            self::assertSame('cinco', $got['5']['description']);
            self::assertArrayNotHasKey('9', $got);
            self::assertSame([], $store->get([]));
        } finally {
            Redis::connection()->del($key);
        }
    }

    public function test_simulada_aplica_as_regras_da_efi(): void
    {
        $gw = app(EfiService::class)->simulatedForAccount('sim-'.self::uid());
        self::assertInstanceOf(SimulatedEfiGateway::class, $gw);
        self::assertSame('EFI', $gw->provider);
        self::assertSame('SIMULATED', $gw->mode);
        $e = $this->thrown(fn () => $gw->createPayment(['customer' => 'x', 'billingType' => 'BOLETO', 'value' => 10, 'dueDate' => self::addDays(3)]));
        self::assertSame('CONTACT_MISSING_DOCUMENT', $e->errorCode);
        $e = $this->thrown(fn () => $gw->createPayment(['customer' => 'x', 'payer' => $this->payer, 'billingType' => 'BOLETO', 'totalValue' => 30, 'installmentCount' => 3, 'dueDate' => self::addDays(3)]));
        self::assertSame(422, $e->status);
        $e = $this->thrown(fn () => $gw->createPayment(['customer' => 'x', 'payer' => $this->payer, 'billingType' => 'BOLETO', 'value' => 10, 'dueDate' => self::addDays(3), 'fine' => ['value' => 1, 'type' => 'FIXED']]));
        self::assertSame('CHARGE_UNSUPPORTED', $e->errorCode);
        $p = $gw->createPayment(['customer' => 'x', 'payer' => $this->payer, 'billingType' => 'BOLETO', 'value' => 10, 'dueDate' => self::addDays(3), 'description' => 'Sim']);
        self::assertNull($p['netValue']);
        self::assertSame('94271564656', $gw->getPayment($p['id'])['customer']);
        $moved = $gw->updatePayment($p['id'], ['dueDate' => self::addDays(9), 'value' => 99]);
        self::assertSame(self::addDays(9), $moved['dueDate']);
        self::assertSame(10, $moved['value']);
        self::assertNotEmpty($gw->listCreated(self::addDays(-1), self::addDays(1)));
        self::assertSame([], $gw->listInvoices([]));
        $this->thrown(fn () => $gw->municipalServices('x'));
        $gw->addNote(['chargeId' => $p['id']], 'Anotação');
        $detail = $gw->chargeDetail($p['id']);
        self::assertSame('Anotação', end($detail['history'])['message']);
        self::assertSame('Sim', $detail['items'][0]['name']);
        $gw->settle($p['id']);
        self::assertSame('RECEIVED_IN_CASH', $gw->getPayment($p['id'])['status']);
        $e = $this->thrown(fn () => $gw->settle('sim_pay_inexistente'));
        self::assertSame('EFI_NOT_FOUND', $e->errorCode);
        $carnet = $gw->createPayment(['customer' => 'x', 'payer' => $this->payer, 'billingType' => 'CARNET', 'totalValue' => 90, 'installmentCount' => 3, 'dueDate' => self::addDays(3), 'description' => 'Acordo']);
        $carnetDetail = $gw->carnetDetail($carnet['installment']);
        self::assertCount(3, $carnetDetail['parcels']);
        self::assertSame(90, $carnetDetail['value']);
        self::assertSame('active', $carnetDetail['status']);
        self::assertSame('Acordo', $carnetDetail['items'][0]['name']);
        $gw->cancelCarnet($carnet['installment']);
        self::assertSame('canceled', $gw->carnetDetail($carnet['installment'])['status']);
        $e = $this->thrown(fn () => $gw->linkReference($carnet['id'], 'entry:x'));
        self::assertSame('CHARGE_UNSUPPORTED', $e->errorCode);
        $avulso = $gw->createPayment(['customer' => 'x', 'payer' => $this->payer, 'billingType' => 'BOLETO', 'value' => 10, 'dueDate' => self::addDays(3)]);
        $gw->linkReference($avulso['id'], 'entry:y');
        self::assertSame('entry:y', $gw->getPayment($avulso['id'])['externalReference']);
    }
}
