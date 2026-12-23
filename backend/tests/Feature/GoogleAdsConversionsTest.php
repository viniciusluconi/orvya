<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Core\Database\Cuid;
use App\Core\Services\RateLimitService;
use App\Core\Services\SettingsService;
use App\Core\Support\Crypto;
use App\Models\MarketingConversion;
use App\Models\Tenant;
use App\Models\TenantAttribution;
use App\Models\User;
use App\Modules\Marketing\ConversionSettings;
use App\Modules\Marketing\ConversionsService;
use App\Modules\Marketing\GoogleAdsConversions;
use App\Modules\Marketing\MarketingEvents;
use Illuminate\Http\Client\Request as ClientRequest;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

/**
 * Conversões do Google Ads pelo servidor, pela Data Manager API: padronização e hash do e-mail e do celular, data e
 * hora com o fuso de Brasília, mapeamento evento → ação de conversão, espera de 6 horas do clique, janela de 90 dias,
 * exclusões na hora do envio, novas tentativas com espera crescente, consulta do processamento, teste com
 * validateOnly, o arquivo de importação com as colunas do modelo do Google e o Order ID, e o cadastro vindo de
 * anúncio, de ponta a ponta, pela API e pelo arquivo. Nenhuma chamada real ao Google (Http::fake).
 */
class GoogleAdsConversionsTest extends TestCase
{
    use AcessoFixtures;

    private const CUSTOMER = '4043173603';

    private const ACTIONS = [
        'cadastro' => 'customers/4043173603/conversionActions/111111111', 'teste_iniciado' => '222222222', 'processos_importados' => '333333333',
        'publicacao_tratada' => '444444444', 'pagamento_1' => '555555555', 'renovacao' => '666666666',
    ];

    /** @var array{json: string, public: string}|null */
    private static ?array $serviceAccount = null;

    /** @var list<ClientRequest> */
    private array $sent = [];

    protected function tearDown(): void
    {
        Carbon::setTestNow();
        app(SettingsService::class)->set(ConversionSettings::KEY, []);
        app(SettingsService::class)->invalidate(ConversionSettings::KEY);
        parent::tearDown();
    }

    /** Conta de serviço fictícia, com uma chave RSA gerada para o teste. @return array{json: string, public: string} */
    private static function serviceAccount(): array
    {
        if (self::$serviceAccount === null) {
            $key = openssl_pkey_new(['private_key_bits' => 2048, 'private_key_type' => OPENSSL_KEYTYPE_RSA]);
            openssl_pkey_export($key, $pem);
            self::$serviceAccount = [
                'json' => (string) json_encode(['type' => 'service_account', 'project_id' => 'orvya-teste', 'private_key_id' => 'abc', 'private_key' => $pem, 'client_email' => 'conversoes@orvya-teste.iam.gserviceaccount.com', 'token_uri' => 'https://oauth2.googleapis.com/token']),
                'public' => (string) openssl_pkey_get_details($key)['key'],
            ];
        }

        return self::$serviceAccount;
    }

    /** Liga o Google Ads pela Data Manager API (configuração salva como o Super Admin salva). */
    private function googleApi(array $google = []): void
    {
        $sa = ConversionSettings::serviceAccount(self::serviceAccount()['json']);
        app(SettingsService::class)->set(ConversionSettings::KEY, ['policyPublishedAt' => '2026-11-18', 'google' => $google + [
            'enabled' => true, 'mode' => 'API', 'customerId' => self::CUSTOMER, 'authType' => 'SERVICE_ACCOUNT',
            'serviceAccountEnc' => Crypto::encrypt((string) json_encode(['type' => 'service_account'] + $sa)), 'serviceAccountEmail' => $sa['client_email'],
            'actions' => array_map(static fn ($a) => ConversionSettings::actionId($a), self::ACTIONS), 'userData' => true,
        ]]);
        app(SettingsService::class)->invalidate(ConversionSettings::KEY);
    }

    /**
     * Google de mentira: token, ingestão e consulta do processamento. `$ingest` e `$status` devolvem a resposta de cada
     * chamada (padrão: aceita e processada sem erro).
     */
    private function fakeGoogle(?callable $ingest = null, ?callable $status = null): void
    {
        $this->sent = [];
        Http::fake(function (ClientRequest $r) use ($ingest, $status) {
            $this->sent[] = $r;
            if (str_starts_with($r->url(), 'https://oauth2.googleapis.com/token')) {
                return Http::response(['access_token' => 'ya29.token-de-teste', 'expires_in' => 3599, 'token_type' => 'Bearer']);
            }
            if (str_starts_with($r->url(), 'https://datamanager.googleapis.com/v1/events:ingest')) {
                return $ingest ? $ingest($r) : Http::response(['requestId' => 'req-'.self::uid()]);
            }
            if (str_starts_with($r->url(), 'https://datamanager.googleapis.com/v1/requestStatus:retrieve')) {
                return $status ? $status($r) : Http::response(['requestStatusPerDestination' => [['requestStatus' => 'SUCCESS', 'eventsIngestionStatus' => ['recordCount' => '1']]]]);
            }

            return Http::response([], 404);
        });
    }

    /** @return list<array<string, mixed>> corpos das chamadas de ingestão */
    private function ingested(): array
    {
        return array_values(array_map(static fn (ClientRequest $r) => json_decode($r->body(), true), array_filter($this->sent, static fn (ClientRequest $r) => str_contains($r->url(), '/v1/events:ingest'))));
    }

    /**
     * Corpos enviados para as conversões do Google de um escritório (o banco de testes guarda linhas de outras rodadas,
     * que o cron também envia).
     *
     * @return list<array<string, mixed>>
     */
    private function ingestedFor(string $tenantId): array
    {
        $ids = MarketingConversion::admin()->where('tenantId', $tenantId)->where('destination', 'GOOGLE_ADS')->pluck('id')->all();

        return array_values(array_filter($this->ingested(), static fn ($b) => in_array($b['events'][0]['transactionId'] ?? null, $ids, true)));
    }

    /** Escritório com a origem do cadastro e o celular da conta. @return array{tenantId: string, userId: string, email: string} */
    private function escritorio(array $origin, string $phone = '45999991234'): array
    {
        $t = $this->createTenantWithOwner();
        User::admin()->where('id', $t['user']->id)->update(['phone' => $phone]);
        TenantAttribution::admin()->create(['id' => Cuid::generate(), 'tenantId' => $t['tenant']->id, 'userId' => $t['user']->id, 'signupAt' => Carbon::now()] + $origin);

        return ['tenantId' => $t['tenant']->id, 'userId' => $t['user']->id, 'email' => $t['email']];
    }

    private function google(string $tenantId, string $event): MarketingConversion
    {
        return MarketingConversion::admin()->where('tenantId', $tenantId)->where('event', $event)->where('destination', 'GOOGLE_ADS')->firstOrFail();
    }

    public function test_padroniza_e_faz_o_hash_do_email_e_do_celular_como_o_google_pede(): void
    {
        // Exemplos da documentação da Data Manager API (formatação e hash).
        $this->assertSame('john.smith@example.com', GoogleAdsConversions::normalizeEmail(' john.smith@EXAMPLE.COM '));
        $this->assertSame('8e621e3d0368631d263d07a351fa8d34fba0d17c15fbcdec11a5f58008d022a0', GoogleAdsConversions::sha256('john.smith@example.com'));
        $this->assertSame('+18005550199', GoogleAdsConversions::normalizePhone('+1 (800) 555-0199'));
        $this->assertSame('78724165620b8a76386cab242569ebc85dd2346f3f5ae88dc13bb57e31020b90', GoogleAdsConversions::sha256('+18005550199'));
        // Gmail: sem pontos e sem "+sufixo"; outros domínios ficam como estão.
        $this->assertSame('janedoe@googlemail.com', GoogleAdsConversions::normalizeEmail('Jane.Doe+Shopping@GoogleMail.com'));
        $this->assertSame('cloudysanfrancisco@gmail.com', GoogleAdsConversions::normalizeEmail('cloudy.sanfrancisco+shopping@gmail.com'));
        $this->assertSame('user.name+nyc@example.com', GoogleAdsConversions::normalizeEmail('user.name+NYC@Example.com'));
        $this->assertNull(GoogleAdsConversions::normalizeEmail('sem-arroba'));
        // Celular brasileiro (11 dígitos guardados) em E.164.
        $this->assertSame('+5545999999999', GoogleAdsConversions::normalizePhone('45999999999'));
        $this->assertSame('+5545999991234', GoogleAdsConversions::normalizePhone('(45) 99999-1234'));
        $this->assertSame('+5545999991234', GoogleAdsConversions::normalizePhone('+55 45 99999-1234'));
        $this->assertNull(GoogleAdsConversions::normalizePhone(''));
        $this->assertMatchesRegularExpression('/^[0-9a-f]{64}$/', GoogleAdsConversions::sha256('+5545999999999'));
    }

    public function test_data_e_hora_da_conversao_com_o_fuso_de_brasilia(): void
    {
        $this->assertSame('2026-11-23T18:24:44-03:00', GoogleAdsConversions::timestamp(Carbon::parse('2026-11-23T21:24:44Z')));
        $this->assertSame('2026-11-30T23:59:59-03:00', GoogleAdsConversions::timestamp(Carbon::parse('2026-12-01T02:59:59Z')));
    }

    public function test_monta_o_evento_com_clique_valor_order_id_e_email_e_celular_com_hash(): void
    {
        // E-mail e celular só vão com clique recente: sem fixar o dia, o teste venceria sozinho.
        Carbon::setTestNow('2026-11-25T12:00:00Z');
        $this->googleApi();
        $o = $this->escritorio(['gclid' => 'GCLID-'.self::uid(), 'utmSource' => 'google', 'utmMedium' => 'cpc', 'arrivedAt' => Carbon::parse('2026-11-23T12:00:00Z')]);
        [$row] = app(ConversionsService::class)->record($o['tenantId'], 'pagamento_1', 'fatura-'.self::uid(), 21900, Carbon::parse('2026-11-24T15:30:00Z'));
        $body = app(GoogleAdsConversions::class)->request($row, app(ConversionSettings::class)->googleApi());
        $this->assertSame([[
            'operatingAccount' => ['accountType' => 'GOOGLE_ADS', 'accountId' => self::CUSTOMER],
            'loginAccount' => ['accountType' => 'GOOGLE_ADS', 'accountId' => self::CUSTOMER],
            'productDestinationId' => '555555555',
        ]], $body['destinations']);
        $this->assertSame(['HEX', false], [$body['encoding'], $body['validateOnly']]);
        $this->assertArrayNotHasKey('consent', $body);
        $event = $body['events'][0];
        $this->assertSame(['gclid' => $row->clickId], $event['adIdentifiers']);
        $this->assertSame('2026-11-24T12:30:00-03:00', $event['eventTimestamp']);
        $this->assertSame([$row->id, 'WEB', 219.0, 'BRL'], [$event['transactionId'], $event['eventSource'], $event['conversionValue'], $event['currency']]);
        $this->assertSame([
            ['emailAddress' => hash('sha256', strtolower($o['email']))],
            ['phoneNumber' => hash('sha256', '+5545999991234')],
        ], $event['userData']['userIdentifiers']);
        $this->assertStringNotContainsString($o['email'], (string) json_encode($body));
        // Sem valor, o evento não leva valor nem moeda.
        [$signup] = app(ConversionsService::class)->record($o['tenantId'], 'cadastro', $o['tenantId'], null, Carbon::parse('2026-11-23T12:10:00Z'));
        $this->assertArrayNotHasKey('conversionValue', app(GoogleAdsConversions::class)->event($signup, app(ConversionSettings::class)->googleApi()));
    }

    public function test_no_iphone_usa_wbraid_ou_gbraid_sozinhos_e_sem_email_e_celular(): void
    {
        $this->googleApi();
        $cfg = app(ConversionSettings::class)->googleApi();
        $both = $this->escritorio(['gbraid' => 'GBRAID-'.self::uid(), 'wbraid' => 'WBRAID-'.self::uid(), 'arrivedAt' => Carbon::now()->subDay()]);
        [$row] = app(ConversionsService::class)->record($both['tenantId'], 'cadastro', $both['tenantId'], null, Carbon::now());
        $event = app(GoogleAdsConversions::class)->event($row, $cfg);
        $this->assertSame(['wbraid' => TenantAttribution::admin()->where('tenantId', $both['tenantId'])->value('wbraid')], $event['adIdentifiers']);
        $this->assertArrayNotHasKey('userData', $event);
        $app = $this->escritorio(['gbraid' => 'GBRAID-'.self::uid(), 'arrivedAt' => Carbon::now()->subDay()]);
        [$row] = app(ConversionsService::class)->record($app['tenantId'], 'cadastro', $app['tenantId'], null, Carbon::now());
        $this->assertSame(['gbraid'], array_keys(app(GoogleAdsConversions::class)->event($row, $cfg)['adIdentifiers']));
    }

    public function test_mapeamento_aceita_o_id_ou_o_recurso_da_acao_e_recusa_acao_de_outra_conta(): void
    {
        $this->assertSame('987654321', ConversionSettings::actionId('customers/4043173603/conversionActions/987654321'));
        $this->assertSame('987654321', ConversionSettings::actionId(' 987654321 '));
        $this->assertSame('1', ConversionSettings::actionId('customers/404-317-3603/conversionActions/1'));
        $this->assertNull(ConversionSettings::actionId('Orvya - Cadastro'));
        $sa = $this->createSuperAdmin();
        $put = fn (array $google) => $sa['client']->put('/superadmin/integrations/ads-conversions', ['policyPublishedAt' => '2026-11-18', 'google' => $google]);
        $outra = $put(['enabled' => true, 'mode' => 'API', 'serviceAccountJson' => self::serviceAccount()['json'], 'actions' => ['cadastro' => 'customers/1111111111/conversionActions/1']]);
        $this->assertSame(422, $outra->status(), $outra->getContent());
        $this->assertSame('google.actions.cadastro', $outra->json('error.details.fieldErrors.0.path'));
        $semCredencial = $put(['enabled' => true, 'mode' => 'API', 'actions' => ['cadastro' => '111111111']]);
        $this->assertSame(422, $semCredencial->status(), $semCredencial->getContent());
        $chaveErrada = $put(['enabled' => true, 'mode' => 'API', 'serviceAccountJson' => '{"type":"authorized_user"}', 'actions' => ['cadastro' => '111111111']]);
        $this->assertSame('google.serviceAccountJson', $chaveErrada->json('error.details.fieldErrors.0.path'));
        $ok = $put(['enabled' => true, 'mode' => 'API', 'customerId' => '404-317-3603', 'serviceAccountJson' => self::serviceAccount()['json'], 'actions' => self::ACTIONS])->assertOk();
        $this->assertSame(['API', self::CUSTOMER, true, true], [$ok->json('google.mode'), $ok->json('google.customerId'), $ok->json('google.hasServiceAccount'), $ok->json('google.apiReady')]);
        // E-mail e celular com hash nascem desligados (só valem com as conversões otimizadas para leads ligadas na conta).
        $this->assertFalse($ok->json('google.userData'));
        app(SettingsService::class)->invalidate(ConversionSettings::KEY);
        $this->assertFalse(app(ConversionSettings::class)->googleApi()['userData']);
        $this->assertSame('conversoes@orvya-teste.iam.gserviceaccount.com', $ok->json('google.serviceAccountEmail'));
        $this->assertSame('customers/4043173603/conversionActions/222222222', $ok->json('google.actions.teste_iniciado'));
        $this->assertStringNotContainsString('PRIVATE KEY', (string) $ok->getContent());
        // Os nomes das ações de conversão, exatamente os da conta de anúncios.
        $this->assertSame(['Orvya - Cadastro', 'Orvya - Início do teste', 'Orvya - Importação de processos', 'Orvya - Primeira publicação tratada', 'Orvya - Primeiro pagamento', 'Orvya - Renovação'], array_values($ok->json('google.names')));
        // Salvar sem a chave mantém a guardada.
        $again = $put(['enabled' => true, 'mode' => 'API', 'actions' => self::ACTIONS])->assertOk();
        $this->assertTrue($again->json('google.hasServiceAccount'));
    }

    public function test_espera_6_horas_do_clique_e_envia_com_o_token_da_conta_de_servico(): void
    {
        $this->googleApi();
        $this->fakeGoogle();
        $clickAt = Carbon::parse('2026-11-23T20:00:00Z');
        Carbon::setTestNow($clickAt->copy()->addMinutes(20));
        $o = $this->escritorio(['gclid' => 'GCLID-'.self::uid(), 'arrivedAt' => $clickAt]);
        MarketingEvents::signup($o['tenantId'], true);
        $row = $this->google($o['tenantId'], 'cadastro');
        $this->assertSame('PENDING', $row->status);
        $this->assertTrue($row->clickAt->equalTo($clickAt));
        $this->assertTrue($row->nextAttemptAt->equalTo($clickAt->copy()->addMinutes(GoogleAdsConversions::WAIT_AFTER_CLICK_MINUTES)));

        app(GoogleAdsConversions::class)->run(Carbon::now(), 1000);
        $this->assertSame([], $this->ingestedFor($o['tenantId']), 'antes de 6 horas do clique, nada sai');

        Carbon::setTestNow($clickAt->copy()->addHours(6)->addMinutes(11));
        $before = count($this->sent);
        app(GoogleAdsConversions::class)->run(Carbon::now(), 1000);
        $bodies = $this->ingestedFor($o['tenantId']);
        $ids = array_map(static fn ($b) => $b['destinations'][0]['productDestinationId'], $bodies);
        sort($ids);
        $this->assertSame(['111111111', '222222222'], $ids);
        $this->assertSame('SENT', $this->google($o['tenantId'], 'teste_iniciado')->status);
        $ingest = collect($this->sent)->first(fn (ClientRequest $r) => str_contains($r->url(), 'events:ingest'));
        $this->assertSame('Bearer ya29.token-de-teste', $ingest->header('Authorization')[0]);
        // Na rodada, o token foi pedido uma vez (fica em cache por quase 1 hora), com o JWT assinado pela chave da conta
        // de serviço.
        $tokens = array_values(array_filter(array_slice($this->sent, $before), static fn (ClientRequest $r) => str_contains($r->url(), 'oauth2.googleapis.com/token')));
        $this->assertCount(1, $tokens);
        $this->assertSame('urn:ietf:params:oauth:grant-type:jwt-bearer', $tokens[0]['grant_type']);
        [$h, $c, $s] = explode('.', (string) $tokens[0]['assertion']);
        $decode = static fn (string $p) => base64_decode(strtr($p, '-_', '+/'));
        $this->assertSame(1, openssl_verify("$h.$c", $decode($s), self::serviceAccount()['public'], OPENSSL_ALGO_SHA256));
        $claims = json_decode($decode($c), true);
        $this->assertSame(['conversoes@orvya-teste.iam.gserviceaccount.com', 'https://www.googleapis.com/auth/datamanager', 'https://oauth2.googleapis.com/token'], [$claims['iss'], $claims['scope'], $claims['aud']]);
        $row = $this->google($o['tenantId'], 'cadastro');
        $this->assertSame(['SENT', 1], [$row->status, $row->attempts]);
        $this->assertNotNull($row->requestId);
        $this->assertTrue($row->nextAttemptAt->equalTo(Carbon::now()->addMinutes(30)), 'o processamento é consultado 30 minutos depois');
    }

    public function test_tenta_de_novo_com_espera_crescente_e_para_no_erro_que_precisa_de_correcao(): void
    {
        $this->googleApi();
        $calls = 0;
        $this->fakeGoogle(static function () use (&$calls) {
            $calls++;

            return $calls <= 2
                ? Http::response(['error' => ['code' => 503, 'status' => 'UNAVAILABLE', 'message' => 'The service is currently unavailable.']], 503)
                : Http::response(['error' => ['code' => 400, 'status' => 'INVALID_ARGUMENT', 'message' => 'There was a problem with the request.', 'details' => [
                    ['@type' => 'type.googleapis.com/google.rpc.BadRequest', 'fieldViolations' => [['field' => 'events.events[0].ad_identifiers', 'reason' => 'INVALID_FORMAT', 'description' => 'Invalid gclid.']]],
                ]]], 400);
        });
        $o = $this->escritorio(['gclid' => 'GCLID-'.self::uid(), 'arrivedAt' => Carbon::now()->subDays(2)]);
        [$row] = app(ConversionsService::class)->record($o['tenantId'], 'cadastro', $o['tenantId'], null, Carbon::now()->subDays(2)->addMinutes(5));
        $cfg = app(ConversionSettings::class)->googleApi();
        $now = Carbon::now();
        $this->assertSame('RETRY', app(GoogleAdsConversions::class)->deliver($row->fresh(), $cfg, $now));
        $row = $row->fresh();
        $this->assertSame(['PENDING', 1], [$row->status, $row->attempts]);
        $this->assertEqualsWithDelta(15 * 60, $now->diffInSeconds($row->nextAttemptAt), 60);
        $this->assertStringContainsString('UNAVAILABLE', (string) $row->lastResponse);
        $this->assertSame('RETRY', app(GoogleAdsConversions::class)->deliver($row, $cfg, $now));
        $this->assertEqualsWithDelta(30 * 60, $now->diffInSeconds($row->fresh()->nextAttemptAt), 60);
        $this->assertSame('FAILED', app(GoogleAdsConversions::class)->deliver($row->fresh(), $cfg, $now));
        $row = $row->fresh();
        $this->assertSame(['FAILED', 3], [$row->status, $row->attempts]);
        $this->assertStringContainsString('INVALID_ARGUMENT', (string) $row->lastResponse);
        $this->assertStringContainsString('Invalid gclid.', (string) $row->lastResponse);
        // Corrigida a configuração, as falhas voltam para a fila com o mesmo order_id.
        $this->assertGreaterThanOrEqual(1, app(GoogleAdsConversions::class)->retryFailed($now));
        $this->assertSame(['PENDING', 0, $row->id], [$row->fresh()->status, $row->fresh()->attempts, $row->fresh()->id]);
    }

    public function test_consulta_o_processamento_confirma_reagenda_clique_recente_e_marca_o_que_nao_tem_conserto(): void
    {
        $this->googleApi();
        $reasons = ['req-ok' => null, 'req-recente' => 'PROCESSING_ERROR_REASON_TOO_RECENT_CLICK', 'req-dup' => 'PROCESSING_ERROR_REASON_DUPLICATE_TRANSACTION_ID', 'req-velho' => 'PROCESSING_ERROR_REASON_EXPIRED_CLICK', 'req-sem-clique' => 'PROCESSING_ERROR_REASON_CLICK_NOT_FOUND', 'req-andamento' => 'PROCESSING'];
        $this->fakeGoogle(null, static function (ClientRequest $r) use ($reasons) {
            parse_str((string) parse_url($r->url(), PHP_URL_QUERY), $q);
            $reason = $reasons[$q['requestId']] ?? null;
            if ($reason === 'PROCESSING') {
                return Http::response(['requestStatusPerDestination' => [['requestStatus' => 'PROCESSING']]]);
            }

            return Http::response(['requestStatusPerDestination' => [$reason === null
                ? ['requestStatus' => 'SUCCESS', 'eventsIngestionStatus' => ['recordCount' => '1']]
                : ['requestStatus' => 'FAILED', 'eventsIngestionStatus' => ['recordCount' => '1'], 'errorInfo' => ['errorCounts' => [['recordCount' => '1', 'reason' => $reason, 'recordIndices' => [0]]]]]]]);
        });
        $now = Carbon::now()->startOfSecond();
        $o = $this->escritorio(['gclid' => 'GCLID-'.self::uid(), 'arrivedAt' => $now->copy()->subDays(3)]);
        $rows = [];
        foreach (array_keys($reasons) as $i => $requestId) {
            [$rows[$requestId]] = app(ConversionsService::class)->record($o['tenantId'], 'renovacao', "fatura-$i-".self::uid(), 21900, $now->copy()->subDays(2));
            MarketingConversion::admin()->where('id', $rows[$requestId]->id)->update(['status' => 'SENT', 'requestId' => $requestId, 'sentAt' => $now->copy()->subHour(), 'nextAttemptAt' => $now->copy()->subMinute(), 'attempts' => 1]);
        }
        $cfg = app(ConversionSettings::class)->googleApi();
        $states = [];
        foreach ($rows as $requestId => $row) {
            $states[$requestId] = app(GoogleAdsConversions::class)->check($row->fresh(), $cfg, $now);
        }
        $this->assertSame(['req-ok' => 'CONFIRMED', 'req-recente' => 'RETRY', 'req-dup' => 'CONFIRMED', 'req-velho' => 'EXPIRED', 'req-sem-clique' => 'FAILED', 'req-andamento' => 'PROCESSING'], $states);
        $this->assertNotNull($rows['req-ok']->fresh()->confirmedAt);
        $recente = $rows['req-recente']->fresh();
        $this->assertSame(['PENDING', null], [$recente->status, $recente->requestId]);
        $this->assertTrue($recente->nextAttemptAt->equalTo($now->copy()->addHours(6)));
        $this->assertStringContainsString('não foi contada de novo', (string) $rows['req-dup']->fresh()->lastResponse);
        $this->assertStringContainsString('CLICK_NOT_FOUND', (string) $rows['req-sem-clique']->fresh()->lastResponse);
        $this->assertTrue($rows['req-andamento']->fresh()->nextAttemptAt->gt($now));
    }

    public function test_janela_de_90_dias_do_clique_e_oposicao_feita_antes_do_envio(): void
    {
        $this->googleApi();
        $this->fakeGoogle();
        $cfg = app(ConversionSettings::class)->googleApi();
        $velho = $this->escritorio(['gclid' => 'GCLID-'.self::uid(), 'arrivedAt' => Carbon::now()->subDays(91)]);
        [$row] = app(ConversionsService::class)->record($velho['tenantId'], 'renovacao', 'fatura-'.self::uid(), 21900, Carbon::now());
        $this->assertSame('EXPIRED', app(GoogleAdsConversions::class)->deliver($row, $cfg));
        $opositor = $this->escritorio(['gclid' => 'GCLID-'.self::uid(), 'arrivedAt' => Carbon::now()->subDays(2)]);
        [$row] = app(ConversionsService::class)->record($opositor['tenantId'], 'cadastro', $opositor['tenantId'], null, Carbon::now()->subDays(2));
        User::admin()->where('id', $opositor['userId'])->update(['adMeasurementOptOutAt' => Carbon::now()]);
        $this->assertSame('EXCLUDED', app(GoogleAdsConversions::class)->deliver($row->fresh(), $cfg));
        $this->assertStringContainsString('se opôs', (string) $row->fresh()->lastResponse);
        $this->assertSame([], $this->ingested());
        // Depois da oposição, nem grava.
        $this->assertSame([], app(ConversionsService::class)->record($opositor['tenantId'], 'publicacao_tratada', $opositor['tenantId'], null, Carbon::now()));
    }

    public function test_o_mesmo_evento_nao_duplica_e_o_reenvio_usa_o_mesmo_order_id(): void
    {
        $this->googleApi();
        $this->fakeGoogle();
        $o = $this->escritorio(['gclid' => 'GCLID-'.self::uid(), 'arrivedAt' => Carbon::now()->subDays(1)]);
        $first = app(ConversionsService::class)->record($o['tenantId'], 'pagamento_1', 'fatura-x', 11900, Carbon::now()->subHours(12));
        $again = app(ConversionsService::class)->record($o['tenantId'], 'pagamento_1', 'fatura-x', 11900, Carbon::now()->subHours(12));
        $this->assertSame([], array_column($again, 'id'));
        $cfg = app(ConversionSettings::class)->googleApi();
        app(GoogleAdsConversions::class)->deliver($first[0], $cfg);
        MarketingConversion::admin()->where('id', $first[0]->id)->update(['status' => 'PENDING', 'requestId' => null, 'nextAttemptAt' => Carbon::now()->subMinute()]);
        app(GoogleAdsConversions::class)->deliver($first[0]->fresh(), $cfg);
        $this->assertSame([$first[0]->id, $first[0]->id], array_map(static fn ($b) => $b['events'][0]['transactionId'], $this->ingested()));
    }

    public function test_teste_com_validate_only_nao_grava_nada_no_google_nem_muda_a_fila(): void
    {
        $this->googleApi();
        $this->fakeGoogle();
        $before = MarketingConversion::admin()->count();
        $sa = $this->createSuperAdmin();
        $result = $sa['client']->post('/superadmin/integrations/ads-conversions/google/test', [])->assertSuccessful();
        $this->assertTrue($result->json('ok'));
        $this->assertCount(6, $result->json('results'));
        $bodies = $this->ingested();
        $this->assertCount(6, $bodies);
        $this->assertTrue(collect($bodies)->every(static fn ($b) => $b['validateOnly'] === true && $b['events'][0]['adIdentifiers'] === ['gclid' => 'TESTE_ORVYA_VALIDACAO'] && ! isset($b['events'][0]['userData'])));
        $this->assertSame($before, MarketingConversion::admin()->count());
        $this->assertTrue(app(ConversionSettings::class)->view()['google']['lastTest']['ok']);
    }

    public function test_arquivo_traz_o_order_id_amostra_nao_mexe_na_fila_e_some_no_modo_api(): void
    {
        app(RateLimitService::class)->resetPrefix('conversions-file:');
        $file = ['enabled' => true, 'mode' => 'FILE', 'fileUser' => 'google', 'filePasswordHash' => password_hash('senha-do-arquivo-123', PASSWORD_DEFAULT)];
        app(SettingsService::class)->set(ConversionSettings::KEY, ['policyPublishedAt' => '2026-11-18', 'google' => $file]);
        $o = $this->escritorio(['gclid' => 'GCLID-'.self::uid(), 'arrivedAt' => Carbon::now()->subHours(2)]);
        [$row] = app(ConversionsService::class)->record($o['tenantId'], 'cadastro', $o['tenantId'], null, Carbon::now()->subHour());
        $auth = ['Authorization' => 'Basic '.base64_encode('google:senha-do-arquivo-123')];
        $amostra = (string) AcessoAgent::guest($this)->get('/marketing/conversions/google-ads.csv?amostra=1', $auth)->assertOk()->getContent();
        $this->assertStringStartsWith("Parameters:TimeZone=America/Sao_Paulo\r\nGoogle Click ID,Conversion Name,Conversion Time,Conversion Value,Conversion Currency,Order ID\r\nTESTE_ORVYA_123,Orvya - Cadastro,", $amostra);
        $this->assertStringContainsString(',BRL,AMOSTRA-ORVYA-1', $amostra);
        $this->assertSame('PENDING', $row->fresh()->status, 'a amostra não marca a fila');
        $csv = (string) AcessoAgent::guest($this)->get('/marketing/conversions/google-ads.csv', $auth)->assertOk()->getContent();
        $this->assertStringContainsString("{$row->clickId},Orvya - Cadastro,", $csv);
        $this->assertStringContainsString(",BRL,{$row->id}\r\n", $csv);
        $this->assertSame('SENT', $row->fresh()->status);
        // Pela Data Manager API, o arquivo do Google não existe (a mesma conversão não sai por dois caminhos).
        app(SettingsService::class)->set(ConversionSettings::KEY, ['policyPublishedAt' => '2026-11-18', 'google' => ['mode' => 'API'] + $file]);
        AcessoAgent::guest($this)->get('/marketing/conversions/google-ads.csv', $auth)->assertStatus(404);
    }

    public function test_arquivo_por_evento_para_a_central_de_dados_traz_so_a_acao_e_marca_so_as_dela(): void
    {
        app(RateLimitService::class)->resetPrefix('conversions-file:');
        $file = ['enabled' => true, 'mode' => 'FILE', 'fileUser' => 'google', 'filePasswordHash' => password_hash('senha-do-arquivo-123', PASSWORD_DEFAULT)];
        app(SettingsService::class)->set(ConversionSettings::KEY, ['policyPublishedAt' => '2026-11-18', 'google' => $file]);
        $o = $this->escritorio(['gclid' => 'GCLID-'.self::uid(), 'arrivedAt' => Carbon::now()->subHours(3)]);
        [$cadastro] = app(ConversionsService::class)->record($o['tenantId'], 'cadastro', $o['tenantId'], null, Carbon::now()->subHours(2));
        [$teste] = app(ConversionsService::class)->record($o['tenantId'], 'teste_iniciado', $o['tenantId'], null, Carbon::now()->subHour());
        $auth = ['Authorization' => 'Basic '.base64_encode('google:senha-do-arquivo-123')];
        $guest = AcessoAgent::guest($this);

        $amostra = (string) $guest->get('/marketing/conversions/google-ads.csv?evento=cadastro&amostra=1', $auth)->assertOk()->getContent();
        $this->assertMatchesRegularExpression('/^'.preg_quote(ConversionsService::GOOGLE_EVENT_FILE_HEADER, '/')."\r\nTESTE_ORVYA_123,\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}-03:00,,BRL,AMOSTRA-ORVYA-1\r\n$/", $amostra);
        $this->assertSame('PENDING', $cadastro->fresh()->status, 'a amostra não marca a fila');

        $csv = explode("\r\n", trim((string) $guest->get('/marketing/conversions/google-ads.csv?evento=cadastro', $auth)->assertOk()->getContent()));
        $this->assertSame(ConversionsService::GOOGLE_EVENT_FILE_HEADER, $csv[0], 'cabeçalho na primeira linha, sem a linha de parâmetros');
        // O banco de teste guarda as conversões das outras rodadas: confere a linha deste cadastro e a ausência da outra ação.
        $linhas = array_values(array_filter($csv, fn (string $l) => str_ends_with($l, ",BRL,{$cadastro->id}")));
        $this->assertCount(1, $linhas);
        $this->assertStringStartsWith("{$cadastro->clickId},", $linhas[0]);
        $this->assertStringNotContainsString($teste->id, implode("\r\n", $csv));
        $this->assertSame('SENT', $cadastro->fresh()->status);
        $this->assertSame('PENDING', $teste->fresh()->status, 'o arquivo de uma ação não marca as das outras');

        $guest->get('/marketing/conversions/google-ads.csv?evento=inexistente', $auth)->assertStatus(404);
        $guest->get('/marketing/conversions/google-ads.csv?evento=cadastro', ['Authorization' => 'Basic '.base64_encode('google:errada')])->assertStatus(401);
    }

    public function test_cadastro_vindo_de_anuncio_grava_a_origem_e_o_evento_cadastro_sai_com_o_payload_correto(): void
    {
        foreach (['signup:ip:', 'signup:resend:', 'signup:verify:'] as $prefix) {
            app(RateLimitService::class)->resetPrefix($prefix);
        }
        $this->googleApi();
        $this->fakeGoogle();
        $arrived = Carbon::now()->subMinutes(5)->startOfSecond();
        // O que o site leva no link "Comece grátis" e o app manda no corpo do cadastro (origem saneada no servidor).
        $origin = ['gclid' => 'TESTE_ORVYA_123', 'utm_source' => 'google', 'utm_medium' => 'cpc', 'lp' => '/', 'src' => 'google.com', 'ts' => $arrived->copy()->utc()->format('Y-m-d\TH:i:s\Z')];
        $email = 'Advogada.Teste-'.self::uid().'@Teste.Local';
        $agent = AcessoAgent::guest($this);
        $start = $agent->post('/auth/signup', ['name' => 'Advogada Teste', 'officeName' => 'Escritório '.self::uid(), 'email' => $email, 'phone' => '(45) 99999-1234', 'password' => 'Senha-Bem-Segura-2026!', 'origin' => $origin]);
        $start->assertStatus(201);
        $agent->post('/auth/signup/verify', ['token' => (string) $start->json('token'), 'code' => $this->codigoEnviado(strtolower($email), 'signup-verification')])->assertOk();
        $user = User::admin()->where('email', strtolower($email))->firstOrFail();
        $a = TenantAttribution::admin()->where('userId', $user->id)->firstOrFail();
        $this->assertSame(['TESTE_ORVYA_123', 'google', 'cpc', '/', 'google.com'], [$a->gclid, $a->utmSource, $a->utmMedium, $a->landingPage, $a->referrerDomain]);
        $this->assertTrue($a->arrivedAt->equalTo($arrived));
        $row = $this->google($a->tenantId, 'cadastro');
        $this->assertSame(['PENDING', 'gclid', 'TESTE_ORVYA_123'], [$row->status, $row->clickKind, $row->clickId]);
        $this->assertTrue($row->nextAttemptAt->equalTo($arrived->copy()->addMinutes(GoogleAdsConversions::WAIT_AFTER_CLICK_MINUTES)));

        Carbon::setTestNow($arrived->copy()->addHours(6)->addMinutes(15));
        app(GoogleAdsConversions::class)->run(Carbon::now(), 1000);
        $body = collect($this->ingestedFor($a->tenantId))->first(static fn ($b) => $b['events'][0]['transactionId'] === $row->id);
        $this->assertNotNull($body, 'o evento Cadastro saiu');
        $this->assertSame('111111111', $body['destinations'][0]['productDestinationId']);
        $this->assertSame(self::CUSTOMER, $body['destinations'][0]['operatingAccount']['accountId']);
        $event = $body['events'][0];
        $this->assertSame(['gclid' => 'TESTE_ORVYA_123'], $event['adIdentifiers']);
        $this->assertSame(GoogleAdsConversions::timestamp($row->occurredAt), $event['eventTimestamp']);
        $this->assertStringEndsWith('-03:00', $event['eventTimestamp']);
        $this->assertSame([['emailAddress' => hash('sha256', strtolower($email))], ['phoneNumber' => hash('sha256', '+5545999991234')]], $event['userData']['userIdentifiers']);
        $this->assertArrayNotHasKey('conversionValue', $event);
        $this->assertSame('SENT', $row->fresh()->status);
        // Um segundo envio da rodada não repete o que já saiu.
        app(GoogleAdsConversions::class)->run(Carbon::now(), 1000);
        $this->assertCount(1, collect($this->ingestedFor($a->tenantId))->filter(static fn ($b) => $b['events'][0]['transactionId'] === $row->id));
    }

    /**
     * Caminho sem API, de ponta a ponta: a chegada por /signup?gclid=TESTE_ORVYA_123&utm_source=google&utm_medium=cpc,
     * o cadastro com o código do e-mail, os campos gravados com a conta e as linhas "Orvya - Cadastro" e
     * "Orvya - Início do teste" no arquivo da importação programada, com o horário de Brasília e o Order ID.
     */
    public function test_cadastro_vindo_de_anuncio_entra_no_arquivo_do_google_com_o_nome_exato_da_acao(): void
    {
        foreach (['signup:ip:', 'signup:resend:', 'signup:verify:', 'conversions-file:'] as $prefix) {
            app(RateLimitService::class)->resetPrefix($prefix);
        }
        $settings = app(SettingsService::class);
        $trial = $settings->get('signup.trialEnabled');
        $settings->set('signup.trialEnabled', true);
        $settings->set(ConversionSettings::KEY, ['policyPublishedAt' => '2026-11-18', 'google' => [
            'enabled' => true, 'mode' => 'FILE', 'fileUser' => 'orvya-google-ads', 'filePasswordHash' => password_hash('senha-do-arquivo-de-teste-123', PASSWORD_DEFAULT),
        ]]);
        try {
            $arrived = Carbon::now()->subMinutes(3)->startOfSecond();
            $origin = ['gclid' => 'TESTE_ORVYA_123', 'utm_source' => 'google', 'utm_medium' => 'cpc', 'lp' => '/signup', 'ts' => $arrived->copy()->utc()->format('Y-m-d\TH:i:s\Z')];
            $email = 'arquivo-'.self::uid().'@teste.local';
            $agent = AcessoAgent::guest($this);
            $start = $agent->post('/auth/signup', ['name' => 'Advogado Teste', 'officeName' => 'Escritório '.self::uid(), 'email' => $email, 'phone' => '(45) 99999-1234', 'password' => 'Senha-Bem-Segura-2026!', 'origin' => $origin]);
            $start->assertStatus(201);
            $agent->post('/auth/signup/verify', ['token' => (string) $start->json('token'), 'code' => $this->codigoEnviado($email, 'signup-verification')])->assertOk();

            $user = User::admin()->where('email', $email)->firstOrFail();
            $a = TenantAttribution::admin()->where('userId', $user->id)->firstOrFail();
            $this->assertSame(['TESTE_ORVYA_123', null, null, 'google', 'cpc', '/signup'], [$a->gclid, $a->gbraid, $a->wbraid, $a->utmSource, $a->utmMedium, $a->landingPage]);
            $this->assertTrue($a->arrivedAt->equalTo($arrived));
            $signup = $this->google($a->tenantId, 'cadastro');
            $started = $this->google($a->tenantId, 'teste_iniciado');
            $this->assertSame(['PENDING', 'gclid', 'TESTE_ORVYA_123', null], [$signup->status, $signup->clickKind, $signup->clickId, $signup->valueCents]);
            // No modo arquivo, nada espera as 6 horas da API: a linha já pode sair na próxima leitura do Google.
            $this->assertNull($signup->nextAttemptAt);

            $auth = ['Authorization' => 'Basic '.base64_encode('orvya-google-ads:senha-do-arquivo-de-teste-123')];
            $csv = (string) AcessoAgent::guest($this)->get('/marketing/conversions/google-ads.csv', $auth)->assertOk()->getContent();
            $lines = explode("\r\n", $csv);
            $this->assertSame(['Parameters:TimeZone=America/Sao_Paulo', ConversionsService::GOOGLE_FILE_HEADER], array_slice($lines, 0, 2));
            $at = static fn (MarketingConversion $r) => $r->occurredAt->copy()->setTimezone('America/Sao_Paulo')->format('Y-m-d H:i:s');
            $this->assertContains("TESTE_ORVYA_123,Orvya - Cadastro,{$at($signup)},,BRL,{$signup->id}", $lines);
            $this->assertContains("TESTE_ORVYA_123,Orvya - Início do teste,{$at($started)},,BRL,{$started->id}", $lines);
            $this->assertStringNotContainsString($email, $csv, 'o arquivo não leva dado pessoal');
            $this->assertSame(['SENT', 'SENT'], [$signup->fresh()->status, $started->fresh()->status]);
            // A leitura seguinte repete a linha com o mesmo Order ID (se a importação anterior falhou); o Google descarta a repetida.
            $again = explode("\r\n", (string) AcessoAgent::guest($this)->get('/marketing/conversions/google-ads.csv', $auth)->assertOk()->getContent());
            $this->assertCount(1, array_filter($again, static fn (string $l) => str_ends_with($l, ",{$signup->id}")));
        } finally {
            $trial === null ? $settings->remove('signup.trialEnabled') : $settings->set('signup.trialEnabled', $trial);
        }
    }

    public function test_arquivo_deixa_de_fora_contas_internas_acesso_como_outra_pessoa_e_quem_se_opos(): void
    {
        app(RateLimitService::class)->resetPrefix('conversions-file:');
        app(SettingsService::class)->set(ConversionSettings::KEY, ['policyPublishedAt' => '2026-11-18', 'google' => [
            'enabled' => true, 'mode' => 'FILE', 'fileUser' => 'google', 'filePasswordHash' => password_hash('senha-do-arquivo-123', PASSWORD_DEFAULT),
        ]]);
        $record = static fn (string $tenantId) => app(ConversionsService::class)->record($tenantId, 'cadastro', $tenantId, null, Carbon::now());
        // Demonstração e desenvolvimento (escritórios "dev-") e equipe da plataforma: nem entram na fila.
        $demo = $this->escritorio(['gclid' => 'GCLID-DEMO-'.self::uid(), 'arrivedAt' => Carbon::now()->subHour()]);
        Tenant::admin()->where('id', $demo['tenantId'])->update(['slug' => 'dev-'.self::uid()]);
        $this->assertSame([], $record($demo['tenantId']));
        $equipe = $this->escritorio(['gclid' => 'GCLID-EQUIPE-'.self::uid(), 'arrivedAt' => Carbon::now()->subHour()]);
        User::admin()->where('id', $equipe['userId'])->update(['platformRole' => 'SUPER_ADMIN']);
        $this->assertSame([], $record($equipe['tenantId']));
        // O suporte acessando como outra pessoa não gera conversão.
        $suporte = $this->escritorio(['gclid' => 'GCLID-SUPORTE-'.self::uid(), 'arrivedAt' => Carbon::now()->subHour()]);
        $this->assertSame([], Ctx::runAsTenant($suporte['tenantId'], static fn () => $record($suporte['tenantId']), ['userId' => $suporte['userId'], 'impersonatedBy' => 'suporte']));
        // Oposição feita depois do evento e antes da leitura: a linha vira EXCLUDED e não vai no arquivo.
        $opositor = $this->escritorio(['gclid' => 'GCLID-OPOSICAO-'.self::uid(), 'arrivedAt' => Carbon::now()->subHour()]);
        [$row] = $record($opositor['tenantId']);
        User::admin()->where('id', $opositor['userId'])->update(['adMeasurementOptOutAt' => Carbon::now()]);
        $csv = (string) AcessoAgent::guest($this)->get('/marketing/conversions/google-ads.csv', ['Authorization' => 'Basic '.base64_encode('google:senha-do-arquivo-123')])->assertOk()->getContent();
        foreach ([$demo, $equipe, $suporte, $opositor] as $o) {
            $this->assertStringNotContainsString((string) TenantAttribution::admin()->where('tenantId', $o['tenantId'])->value('gclid'), $csv);
        }
        $this->assertSame('EXCLUDED', $row->fresh()->status);
        $this->assertStringContainsString('se opôs', (string) $row->fresh()->lastResponse);
    }
}
