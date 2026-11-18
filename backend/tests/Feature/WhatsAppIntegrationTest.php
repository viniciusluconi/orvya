<?php

namespace Tests\Feature;

use App\Core\Support\Crypto;
use App\Core\Support\Phone;
use App\Models\AuditLog;
use App\Models\GlobalSetting;
use App\Models\SupportMessage;
use App\Models\WhatsAppTemplate;
use App\Modules\Support\SupportConversationsService;
use App\Modules\Support\SupportRecorder;
use App\Modules\WhatsApp\MetaApiException;
use App\Modules\WhatsApp\MetaClient;
use App\Modules\WhatsApp\TemplateBuilder;
use App\Modules\WhatsApp\TemplateSchema;
use App\Modules\WhatsApp\WhatsAppIntegrationService;
use App\Modules\WhatsApp\WhatsAppSettings;
use App\Modules\WhatsApp\WhatsAppTemplatesService;
use Illuminate\Support\Facades\DB as Database;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

/**
 * WhatsApp da plataforma (Cloud API da Meta): celular e cifra, cliente da Graph API, credenciais em Super Admin ›
 * Integrações › WhatsApp, teste de conexão e retrato, Visão geral, webhook (verificação, assinatura, reentrega, status
 * e eventos de modelo) e modelos. A Meta é simulada (WhatsAppMetaFake); a configuração global fica numa transação
 * desfeita no fim de cada teste.
 */
class WhatsAppIntegrationTest extends TestCase
{
    private WhatsAppMetaFake $meta;

    protected function setUp(): void
    {
        parent::setUp();
        Database::connection('admin')->beginTransaction();
        foreach (WhatsAppSettings::FIELDS as [$key]) {
            config(["orvya.whatsapp.$key" => null]);
        }
        $this->meta = (new WhatsAppMetaFake)->install();
    }

    protected function tearDown(): void
    {
        Database::connection('admin')->rollBack();
        parent::tearDown();
    }

    /** POST do webhook com o corpo bruto assinado (ou sem assinatura, com $secret null). */
    private function webhook(array $payload, ?string $secret = WhatsAppMetaFake::APP_SECRET, ?string $raw = null): TestResponse
    {
        $raw ??= json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);

        return $this->call('POST', '/api/v1/webhooks/whatsapp', [], [], [], array_filter([
            'CONTENT_TYPE' => 'application/json', 'HTTP_ACCEPT' => 'application/json',
            'HTTP_X_HUB_SIGNATURE_256' => $secret !== null ? 'sha256='.hash_hmac('sha256', $raw, $secret) : null,
        ]), $raw);
    }

    /** @param  list<array<string, mixed>>  $changes */
    private static function payload(array $changes, string $waba = WhatsAppMetaFake::WABA): array
    {
        return ['object' => 'whatsapp_business_account', 'entry' => [['id' => $waba, 'changes' => $changes]]];
    }

    // ---------------------------------------------------------------- celular, cifra e cliente

    public function test_celular_em_e164_no_formato_da_cloud_api_e_as_duas_formas_do_cadastro(): void
    {
        $this->assertSame('5545999991234', Phone::e164('(45) 99999-1234'));
        $this->assertSame('5545999991234', Phone::e164('045 99999-1234'));
        $this->assertSame('14155550100', Phone::e164('+1 415 555 0100'));
        $this->assertSame('14155550100', Phone::e164('001 415 555 0100'));
        $this->assertNull(Phone::e164('123'));
        $this->assertNull(Phone::e164('14155550100'), 'sem "+", o número precisava ser brasileiro');
        $this->assertSame('554133330000', Phone::e164('(41) 3333-0000'), 'fixo brasileiro');
        $this->assertSame('554599991234', Phone::whatsapp('5545999991234'), 'celular brasileiro sem o 9 na Cloud API');
        $this->assertSame('14155550100', Phone::whatsapp('14155550100'));
        $this->assertSame('5545999991234', Phone::fromWaId('554599991234'), 'o wa_id antigo ganha o 9');
        $this->assertSame('554533330000', Phone::fromWaId('554533330000'), 'fixo continua como veio');
        $this->assertSame(['45999991234', '4599991234'], Phone::variants('554599991234'));
        $this->assertSame(['45999991234', '4599991234'], Phone::variants('45999991234'));
        $this->assertSame([], Phone::variants('+14155550100'));
        $this->assertSame('+55 45 99999-1234', Phone::formatE164('5545999991234'));
        $this->assertSame('+55 45 •••••-1234', Phone::maskE164('5545999991234'));
        $this->assertSame('45999991234', Phone::digits('+55 (45) 99999-1234'), 'User.phone continua com 11 dígitos');
    }

    public function test_decrypt_buffer_le_com_a_chave_atual_e_com_a_anterior(): void
    {
        $bytes = random_bytes(64)."\x00conteúdo";
        $this->assertSame($bytes, Crypto::decryptBuffer(Crypto::encryptBuffer($bytes)));
        $old = config('orvya.encryption_key');
        $encrypted = Crypto::encryptBuffer($bytes);
        config(['orvya.encryption_key' => rtrim(strtr(base64_encode(random_bytes(32)), '+/', '-_'), '='), 'orvya.encryption_key_previous' => $old]);
        $this->assertSame($bytes, Crypto::decryptBuffer($encrypted), 'arquivo cifrado antes da troca da chave');
        config(['orvya.encryption_key_previous' => null]);
        $this->expectException(\RuntimeException::class);
        Crypto::decryptBuffer($encrypted);
    }

    public function test_cliente_envia_com_mais_sem_o_nove_com_appsecret_proof_e_nunca_vaza_o_token(): void
    {
        $client = new MetaClient(WhatsAppMetaFake::TOKEN, WhatsAppMetaFake::WABA, WhatsAppMetaFake::PHONE_ID, 'v27.0', WhatsAppMetaFake::APP_ID, WhatsAppMetaFake::APP_SECRET);
        $res = $client->sendText('5545999991234', 'Olá');
        $this->assertSame('wamid.OUT1', $res['messages'][0]['id']);
        $call = $this->meta->calls('POST', '/messages')[0];
        $this->assertSame('/v27.0/'.WhatsAppMetaFake::PHONE_ID.'/messages', $call['path']);
        $this->assertSame('+554599991234', $call['data']['to'], 'com "+" e sem o 9 inicial');
        $this->assertSame(hash_hmac('sha256', WhatsAppMetaFake::TOKEN, WhatsAppMetaFake::APP_SECRET), $call['query']['appsecret_proof']);
        $this->assertSame(['Orvya'], $call['headers']['User-Agent']);

        // Quem só tem BSUID recebe pelo campo `recipient`.
        $client->sendText('BR.13491208655302741918', 'Olá');
        $bsuid = $this->meta->calls('POST', '/messages')[1]['data'];
        $this->assertSame('BR.13491208655302741918', $bsuid['recipient']);
        $this->assertArrayNotHasKey('to', $bsuid);

        // Erro da Meta em português, sem token nem segredo.
        $this->meta->failNext['POST /v27.0/'.WhatsAppMetaFake::PHONE_ID.'/messages'][] = ['status' => 400, 'body' => ['error' => ['message' => 'Re-engagement message '.WhatsAppMetaFake::TOKEN, 'code' => 131047, 'error_data' => ['details' => 'segredo '.WhatsAppMetaFake::APP_SECRET]]]];
        try {
            $client->sendText('5545999991234', 'Olá');
            $this->fail('sem erro');
        } catch (MetaApiException $e) {
            $this->assertSame(131047, $e->metaCode);
            $this->assertStringContainsString('mais de 24 h desde a última mensagem', $e->getMessage());
            $this->assertStringNotContainsString(WhatsAppMetaFake::TOKEN, $e->getMessage());
            $this->assertStringNotContainsString(WhatsAppMetaFake::APP_SECRET, $e->getMessage());
            $this->assertFalse($e->transient());
        }
    }

    public function test_erro_100_repete_so_com_os_campos_essenciais_e_exclusao_de_modelo_vai_na_query(): void
    {
        $this->meta->unknownField = true;
        $client = new MetaClient(WhatsAppMetaFake::TOKEN, WhatsAppMetaFake::WABA, WhatsAppMetaFake::PHONE_ID);
        $this->assertSame('Orvya Digital', $client->account()['name']);
        $reads = $this->meta->calls('GET', '/'.WhatsAppMetaFake::WABA);
        $this->assertCount(2, $reads);
        $this->assertSame(MetaClient::ACCOUNT_FIELDS_BASIC, $reads[1]['query']['fields']);
        $this->assertSame('/v27.0/'.WhatsAppMetaFake::WABA, $reads[0]['path'], 'versão padrão v27.0');

        $client->deleteTemplate('orvya_teste', '9001');
        $delete = $this->meta->calls('DELETE', '/message_templates')[0];
        $this->assertSame(['name' => 'orvya_teste', 'hsm_id' => '9001'], array_intersect_key($delete['query'], ['name' => 1, 'hsm_id' => 1]));
        $this->assertTrue(MetaClient::validSignature('{"a":1}', 'sha256='.hash_hmac('sha256', '{"a":1}', 'x'), 'x'));
        $this->assertFalse(MetaClient::validSignature('{"a":2}', 'sha256='.hash_hmac('sha256', '{"a":1}', 'x'), 'x'));
        $this->assertFalse(MetaClient::validSignature('{"a":1}', null, 'x'));
    }

    // ---------------------------------------------------------------- credenciais, teste e permissões

    public function test_credenciais_cifradas_mascaradas_auditadas_e_o_servidor_vale_mais(): void
    {
        $sa = $this->createSuperAdmin();
        $sa['client']->put('/superadmin/integrations/whatsapp', ['wabaId' => 'abc'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'wabaId');
        $sa['client']->put('/superadmin/integrations/whatsapp', ['apiVersion' => '27'])->assertStatus(422);
        $res = $sa['client']->put('/superadmin/integrations/whatsapp', ['token' => ' '.WhatsAppMetaFake::TOKEN.' ', 'wabaId' => WhatsAppMetaFake::WABA, 'phoneNumberId' => WhatsAppMetaFake::PHONE_ID, 'appId' => WhatsAppMetaFake::APP_ID, 'appSecret' => WhatsAppMetaFake::APP_SECRET])->assertOk();
        $this->assertSame([true, true, 'v27.0'], [$res->json('configured'), $res->json('enabled'), $res->json('apiVersion')]);
        $this->assertSame('••••'.substr(WhatsAppMetaFake::TOKEN, -4), $res->json('fields.token.masked'));
        $this->assertSame('••••'.substr(WhatsAppMetaFake::APP_SECRET, -4), $res->json('fields.appSecret.masked'));
        $this->assertSame(WhatsAppMetaFake::WABA, $res->json('fields.wabaId.value'));
        $this->assertNotNull($res->json('fields.verifyToken.masked'), 'o token de verificação é gerado pelo Orvya');
        $this->assertStringEndsWith('/api/v1/webhooks/whatsapp', $res->json('webhookUrl'));
        $this->assertStringNotContainsString(WhatsAppMetaFake::TOKEN, $res->getContent());
        $this->assertStringNotContainsString(WhatsAppMetaFake::APP_SECRET, $res->getContent());
        $stored = GlobalSetting::admin()->findOrFail(WhatsAppSettings::SETTING)->value;
        $this->assertStringStartsWith('v1:', $stored['tokenEnc']);
        $this->assertSame(WhatsAppMetaFake::TOKEN, Crypto::decrypt($stored['tokenEnc']), 'o token chega sem os espaços');
        $verify = Crypto::decrypt($stored['verifyTokenEnc']);
        $this->assertStringNotContainsString($verify, $res->getContent(), 'o token de verificação não aparece na tela');
        $audit = AuditLog::admin()->where('action', 'integration.update')->where('entityId', WhatsAppSettings::SETTING)->orderByDesc('createdAt')->firstOrFail();
        $this->assertSame('[REDACTED]', $audit->after['token']);
        $this->assertStringNotContainsString(WhatsAppMetaFake::TOKEN, json_encode([$audit->before, $audit->after]));
        $this->assertStringNotContainsString(WhatsAppMetaFake::APP_SECRET, json_encode([$audit->before, $audit->after]));

        // Copiar o token de verificação (configuração manual): sai só nesta chamada, com auditoria.
        $this->assertSame($verify, $sa['client']->post('/superadmin/integrations/whatsapp/verify-token')->assertOk()->json('verifyToken'));
        $this->assertTrue(AuditLog::admin()->where('action', 'integration.secret.copy')->where('actorId', $sa['user']->id)->exists());

        // Variável do servidor vale mais e não pode ser salva por cima.
        config(['orvya.whatsapp.token' => 'EAAG-do-servidor-9999']);
        $view = $sa['client']->get('/superadmin/integrations/whatsapp')->assertOk();
        $this->assertSame(['env', 'Definido no servidor'], [$view->json('fields.token.source'), $view->json('fields.token.masked')]);
        $sa['client']->put('/superadmin/integrations/whatsapp', ['token' => 'EAAG-outro'])->assertStatus(409)->assertJsonPath('error.code', 'SETTING_FROM_ENV');
        $this->assertSame('EAAG-do-servidor-9999', app(WhatsAppSettings::class)->credentials()['token']);

        // Desligar não apaga nada.
        $sa['client']->put('/superadmin/integrations/whatsapp/enabled', ['enabled' => false])->assertOk()->assertJsonPath('enabled', false)->assertJsonPath('configured', true);
        $this->assertFalse(app(WhatsAppSettings::class)->ready());
        $sa['client']->del('/superadmin/integrations/whatsapp')->assertOk()->assertJsonPath('fields.appSecret.masked', null);
    }

    public function test_so_a_area_plataforma_le_e_so_quem_escreve_altera(): void
    {
        WhatsAppMetaFake::configure();
        $support = $this->createSuperAdmin('SUPPORT', ['PLATFORM', 'CLIENTS']);
        $support['client']->get('/superadmin/integrations/whatsapp')->assertOk();
        $support['client']->put('/superadmin/integrations/whatsapp', ['wabaId' => '1'])->assertForbidden();
        $support['client']->post('/superadmin/integrations/whatsapp/test')->assertForbidden();
        $support['client']->post('/superadmin/integrations/whatsapp/verify-token')->assertForbidden();
        $clients = $this->createSuperAdmin('SUPER_ADMIN', ['CLIENTS']);
        $clients['client']->get('/superadmin/integrations/whatsapp/overview')->assertForbidden();
        ['client' => $member] = $this->createTenantWithOwner();
        $member->get('/superadmin/integrations/whatsapp')->assertNotFound();
    }

    public function test_testar_conexao_le_conta_numeros_token_e_modelos_e_guarda_o_retrato(): void
    {
        $sa = $this->createSuperAdmin();
        $sa['client']->post('/superadmin/integrations/whatsapp/test')->assertOk()->assertJsonPath('ok', false);
        WhatsAppMetaFake::configure();
        $this->meta->approvedTemplate();
        $test = $sa['client']->post('/superadmin/integrations/whatsapp/test')->assertOk();
        $this->assertTrue($test->json('ok'), (string) $test->getContent());
        $this->assertSame('Conectado: Orvya Digital · Orvya +55 45 3333-0000.', $test->json('detail'));
        $this->assertSame(1, WhatsAppTemplate::admin()->where('name', 'orvya_retomar_atendimento')->count(), 'traz os modelos na primeira vez');
        $this->assertTrue(GlobalSetting::admin()->findOrFail(WhatsAppSettings::LAST_TEST)->value['ok']);
        $debug = $this->meta->calls('GET', '/debug_token')[0];
        $this->assertSame(WhatsAppMetaFake::APP_ID.'|'.WhatsAppMetaFake::APP_SECRET, $debug['query']['access_token']);

        $overview = $sa['client']->get('/superadmin/integrations/whatsapp/overview')->assertOk();
        $this->assertSame('Orvya Digital', $overview->json('account.name'));
        $this->assertTrue($overview->json('verificationPending'), 'verificação da empresa pendente: limite de 250 pessoas por dia');
        $this->assertSame([true, false], array_column($overview->json('numbers'), 'inUse'));
        $this->assertSame([], $overview->json('token.scopesMissing'));
        $this->assertTrue($overview->json('steps.tested'));

        // Integrações › visão geral: o item WhatsApp na área Plataforma.
        $item = collect($sa['client']->get('/superadmin/integrations/overview')->assertOk()->json('items'))->firstWhere('key', 'whatsapp');
        $this->assertSame(['WhatsApp', 'active', 'Orvya +55 45 3333-0000', true], [$item['name'], $item['state'], $item['detail'], $item['toggle']['enabled']]);

        // Número que não é da conta, token sem as permissões e retrato com o erro.
        WhatsAppMetaFake::configure(['phoneNumberId' => '123']);
        $this->assertStringContainsString('não pertence a esta conta', (string) $sa['client']->post('/superadmin/integrations/whatsapp/test')->json('error'));
        WhatsAppMetaFake::configure();
        $this->meta->debug['scopes'] = ['business_management'];
        $this->assertStringContainsString('whatsapp_business_management e whatsapp_business_messaging', (string) $sa['client']->post('/superadmin/integrations/whatsapp/test')->json('error'));
        $this->meta->failNext['GET /v27.0/'.WhatsAppMetaFake::WABA][] = ['status' => 401, 'body' => ['error' => ['message' => 'Invalid OAuth access token '.WhatsAppMetaFake::TOKEN, 'code' => 190]]];
        $failed = $sa['client']->post('/superadmin/integrations/whatsapp/test')->assertOk();
        $this->assertStringContainsString('token de acesso inválido ou expirado', (string) $failed->json('error'));
        $this->assertStringNotContainsString(WhatsAppMetaFake::TOKEN, $failed->getContent());
    }

    public function test_webhook_automatico_numero_que_envia_e_registro(): void
    {
        WhatsAppMetaFake::configure();
        $sa = $this->createSuperAdmin();
        $sa['client']->post('/superadmin/integrations/whatsapp/refresh')->assertOk();
        $sa['client']->post('/superadmin/integrations/whatsapp/webhook', ['mode' => 'waba'])->assertOk();
        $override = $this->meta->calls('POST', '/'.WhatsAppMetaFake::WABA.'/subscribed_apps');
        $this->assertSame([], $override[0]['data'], 'inscreve o app na conta');
        $this->assertSame(['override_callback_uri', 'verify_token'], array_keys($override[1]['data']));
        $this->assertStringEndsWith('/api/v1/webhooks/whatsapp', $override[1]['data']['override_callback_uri']);
        $this->assertSame(WhatsAppMetaFake::VERIFY_TOKEN, $override[1]['data']['verify_token']);
        $this->assertSame([], $this->meta->calls('POST', '/subscriptions'), 'o endereço do app (compartilhado) não muda');

        $sa['client']->post('/superadmin/integrations/whatsapp/webhook', ['mode' => 'phone'])->assertOk();
        $phone = collect($this->meta->calls('POST', '/'.WhatsAppMetaFake::PHONE_ID))->last();
        $this->assertSame(WhatsAppMetaFake::VERIFY_TOKEN, $phone['data']['webhook_configuration']['verify_token']);
        $sa['client']->post('/superadmin/integrations/whatsapp/webhook', ['mode' => 'app'])->assertOk();
        $app = $this->meta->calls('POST', '/'.WhatsAppMetaFake::APP_ID.'/subscriptions')[0];
        $this->assertSame(implode(',', MetaClient::WEBHOOK_FIELDS), $app['data']['fields']);

        $sa['client']->post('/superadmin/integrations/whatsapp/numbers/000/use')->assertNotFound();
        $sa['client']->post('/superadmin/integrations/whatsapp/numbers/999000111/use')->assertOk()->assertJsonPath('numbers.1.inUse', true);
        $this->assertSame('999000111', app(WhatsAppSettings::class)->value('phoneNumberId'));
        $sa['client']->post('/superadmin/integrations/whatsapp/numbers/999000111/register', ['pin' => '12'])->assertStatus(422);
        $sa['client']->post('/superadmin/integrations/whatsapp/numbers/999000111/register', ['pin' => '123456'])->assertOk();
        $this->assertSame(['messaging_product' => 'whatsapp', 'pin' => '123456'], $this->meta->calls('POST', '/999000111/register')[0]['data']);
    }

    public function test_numero_que_envia_verificado_sem_registro_na_cloud_api_fica_pendente_ate_registrar_com_o_pin(): void
    {
        WhatsAppMetaFake::configure();
        // Verificado por SMS, mas sem o POST /register: a Meta mostra PENDING e platform_type NOT_APPLICABLE.
        $this->meta->numbers[0] = ['status' => 'PENDING', 'platform_type' => 'NOT_APPLICABLE'] + $this->meta->numbers[0];
        $sa = $this->createSuperAdmin();
        $test = $sa['client']->post('/superadmin/integrations/whatsapp/test')->assertOk();
        $this->assertTrue($test->json('ok'), 'as credenciais valem; o que falta é o registro');
        $this->assertSame('Conectado: Orvya Digital · Orvya +55 45 3333-0000. Falta registrar o número na Cloud API (Visão geral › Registrar): sem isso, as mensagens não chegam ao Atendimento.', $test->json('detail'));
        $overview = $sa['client']->get('/superadmin/integrations/whatsapp/overview')->assertOk();
        $this->assertSame([true, true], array_column($overview->json('numbers'), 'needsRegistration'));
        $this->assertFalse($overview->json('steps.connected'));
        $item = collect($sa['client']->get('/superadmin/integrations/overview')->assertOk()->json('items'))->firstWhere('key', 'whatsapp');
        $this->assertSame(['partial', 'Falta registrar o número'], [$item['state'], $item['stateLabel']]);

        // PIN errado: a explicação vai no campo do PIN e nada muda.
        $this->meta->failNext['POST /v27.0/'.WhatsAppMetaFake::PHONE_ID.'/register'][] = ['status' => 400, 'body' => ['error' => ['message' => 'Two step verification PIN Mismatch', 'code' => 133005]]];
        $wrong = $sa['client']->post('/superadmin/integrations/whatsapp/numbers/'.WhatsAppMetaFake::PHONE_ID.'/register', ['pin' => '000000'])->assertStatus(422);
        $this->assertSame('pin', $wrong->json('error.details.fieldErrors.0.path'));
        $this->assertStringContainsString('PIN incorreto', (string) $wrong->json('error.details.fieldErrors.0.message'));
        $this->assertSame(0, AuditLog::admin()->where('action', 'whatsapp.number.register')->where('actorId', $sa['user']->id)->count());

        $registered = $sa['client']->post('/superadmin/integrations/whatsapp/numbers/'.WhatsAppMetaFake::PHONE_ID.'/register', ['pin' => '123456'])->assertOk();
        $this->assertSame([false, true], array_column($registered->json('numbers'), 'needsRegistration'), 'lê o número de novo na Meta');
        $this->assertTrue($registered->json('steps.connected'));
        $this->assertSame(1, AuditLog::admin()->where('action', 'whatsapp.number.register')->where('actorId', $sa['user']->id)->count());
        $item = collect($sa['client']->get('/superadmin/integrations/overview')->assertOk()->json('items'))->firstWhere('key', 'whatsapp');
        $this->assertSame('active', $item['state']);

        // Banido não se resolve registrando.
        $this->assertFalse(WhatsAppIntegrationService::needsRegistration(['status' => 'BANNED', 'platform_type' => 'NOT_APPLICABLE']));
    }

    // ---------------------------------------------------------------- webhook

    public function test_verificacao_do_webhook_exige_subscribe_e_o_token_certo(): void
    {
        $this->get('/api/v1/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=x&hub.challenge=123')->assertForbidden();
        WhatsAppMetaFake::configure();
        $ok = $this->get('/api/v1/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token='.WhatsAppMetaFake::VERIFY_TOKEN.'&hub.challenge=987654');
        $this->assertSame(200, $ok->getStatusCode(), (string) $ok->getContent());
        $this->assertSame('987654', $ok->getContent());
        $this->assertStringStartsWith('text/plain', (string) $ok->headers->get('Content-Type'));
        // No servidor, o PHP troca "." por "_": hub.mode chega como hub_mode.
        $this->assertSame('55', $this->get('/api/v1/webhooks/whatsapp?hub_mode=subscribe&hub_verify_token='.WhatsAppMetaFake::VERIFY_TOKEN.'&hub_challenge=55')->assertOk()->getContent());
        $this->get('/api/v1/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=errado&hub.challenge=1')->assertForbidden();
        $this->get('/api/v1/webhooks/whatsapp?hub.mode=unsubscribe&hub.verify_token='.WhatsAppMetaFake::VERIFY_TOKEN.'&hub.challenge=1')->assertForbidden();
    }

    public function test_sem_segredo_tudo_e_recusado_corpo_adulterado_tambem_e_a_reentrega_nao_duplica(): void
    {
        $message = ['field' => 'messages', 'value' => ['metadata' => ['phone_number_id' => WhatsAppMetaFake::PHONE_ID], 'contacts' => [['wa_id' => '554599991234', 'profile' => ['name' => 'Maria']]], 'messages' => [['id' => 'wamid.IN-'.self::uid(), 'from' => '554599991234', 'timestamp' => '1800000000', 'type' => 'text', 'text' => ['body' => 'Oi']]]]];
        $this->webhook(self::payload([$message]))->assertStatus(401)->assertJsonPath('error.code', 'WEBHOOK_SECRET_MISSING');
        WhatsAppMetaFake::configure();
        $this->webhook(self::payload([$message]), null)->assertStatus(401);
        $raw = json_encode(self::payload([$message]));
        $this->call('POST', '/api/v1/webhooks/whatsapp', [], [], [], ['CONTENT_TYPE' => 'application/json', 'HTTP_X_HUB_SIGNATURE_256' => 'sha256='.hash_hmac('sha256', $raw, WhatsAppMetaFake::APP_SECRET)], str_replace('Oi', 'Oi!', $raw))->assertStatus(401);
        $this->webhook([], WhatsAppMetaFake::APP_SECRET, 'não é json')->assertStatus(400);

        $this->webhook(self::payload([$message]))->assertOk()->assertJsonPath('received', true);
        $this->webhook(self::payload([$message]))->assertOk();
        $this->assertSame(1, SupportMessage::admin()->where('wamid', $message['value']['messages'][0]['id'])->count(), 'reentrega idempotente pelo wamid');
        $this->assertNotNull(app(WhatsAppSettings::class)->webhookState()['lastAt']);

        // Evento de outra conta do mesmo app: não é do Orvya.
        $other = $message;
        $other['value']['messages'][0]['id'] = 'wamid.OUTRA-'.self::uid();
        $this->webhook(self::payload([$other], '999999'))->assertOk();
        $this->assertSame(0, SupportMessage::admin()->where('wamid', $other['value']['messages'][0]['id'])->count());
    }

    public function test_status_so_avancam_lida_preenche_entregue_e_guarda_o_preco(): void
    {
        WhatsAppMetaFake::configure();
        $c = app(SupportConversationsService::class)->start('(45) 99999-1234');
        $m = app(SupportRecorder::class)->outgoing($c, ['author' => 'TEAM', 'action' => 'chat_reply', 'type' => 'text', 'body' => 'Olá', 'status' => 'accepted', 'wamid' => 'wamid.S-'.self::uid()]);
        $status = static fn (string $s, int $t, array $extra = []) => ['field' => 'messages', 'value' => ['metadata' => ['phone_number_id' => WhatsAppMetaFake::PHONE_ID], 'statuses' => [['id' => $m->wamid, 'status' => $s, 'timestamp' => (string) $t, 'recipient_id' => '554599991234'] + $extra]]];
        $this->webhook(self::payload([$status('read', 1800000100, ['pricing' => ['billable' => true, 'pricing_model' => 'PMP', 'category' => 'utility', 'type' => 'regular']])]))->assertOk();
        $m->refresh();
        $this->assertSame(['read', 'utility', 'regular', true], [$m->status, $m->pricingCategory, $m->pricingType, $m->billable]);
        $this->assertNotNull($m->readAt);
        $this->assertNotNull($m->deliveredAt, '"lida" preenche "entregue"');
        $this->webhook(self::payload([$status('delivered', 1800000050), $status('sent', 1800000040)]))->assertOk();
        $this->assertSame('read', $m->refresh()->status, 'lida não volta a entregue');
        $this->assertNotNull($m->sentAt);
        $this->webhook(self::payload([$status('read', 1800000200, ['pricing' => ['type' => 'free_customer_service', 'category' => 'service']])]))->assertOk();
        $this->assertFalse($m->refresh()->billable, 'type diferente de regular não é cobrado');
    }

    public function test_status_em_formato_inesperado_nao_derruba_o_resto_do_lote(): void
    {
        WhatsAppMetaFake::configure();
        $c = app(SupportConversationsService::class)->start('(45) 99999-1234');
        $a = app(SupportRecorder::class)->outgoing($c, ['author' => 'TEAM', 'action' => 'chat_reply', 'type' => 'text', 'body' => 'A', 'status' => 'accepted', 'wamid' => 'wamid.A-'.self::uid()]);
        $b = app(SupportRecorder::class)->outgoing($c, ['author' => 'TEAM', 'action' => 'chat_reply', 'type' => 'text', 'body' => 'B', 'status' => 'accepted', 'wamid' => 'wamid.B-'.self::uid()]);
        $this->webhook(self::payload([['field' => 'messages', 'value' => ['statuses' => [
            ['id' => $a->wamid, 'status' => 'failed', 'timestamp' => '1800000000', 'errors' => [['code' => 131026, 'title' => ['inesperado'], 'error_data' => ['details' => ['x']]]], 'pricing' => ['category' => ['x']]],
            'não é um status',
            ['id' => $b->wamid, 'status' => 'delivered', 'timestamp' => '1800000000'],
        ]]]]))->assertOk();
        $a->refresh();
        $this->assertSame(['failed', '131026'], [$a->status, $a->errorCode]);
        $this->assertStringContainsString('o número não tem WhatsApp', (string) $a->error);
        $this->assertNull($a->pricingCategory);
        $this->assertSame('delivered', $b->refresh()->status);
    }

    public function test_evento_de_modelo_casa_pt_br_pelo_nome_e_idioma_sem_o_id_e_reclassificacao_vira_observacao(): void
    {
        WhatsAppMetaFake::configure();
        $t = WhatsAppTemplate::admin()->create(['metaId' => null, 'name' => 'orvya_teste_'.self::uid(), 'language' => 'pt_BR', 'category' => 'UTILITY', 'status' => 'PENDING', 'components' => [['type' => 'BODY', 'text' => 'Olá']]]);
        $this->webhook(self::payload([['field' => 'message_template_status_update', 'value' => ['event' => 'REJECTED', 'message_template_name' => $t->name, 'message_template_language' => 'pt-BR', 'reason' => 'INVALID_FORMAT']]]))->assertOk();
        $t->refresh();
        $this->assertSame(['REJECTED', 'INVALID_FORMAT'], [$t->status, $t->rejectedReason]);
        $this->webhook(self::payload([['field' => 'template_category_update', 'value' => ['message_template_name' => $t->name, 'message_template_language' => 'pt-BR', 'correct_category' => 'MARKETING', 'new_category' => 'UTILITY', 'category_update_timestamp' => 1800000000]]]))->assertOk();
        $this->assertStringStartsWith('A Meta vai reclassificar este modelo para Marketing em ', (string) $t->refresh()->statusDetail);
        $this->assertSame('UTILITY', $t->category);
        $this->webhook(self::payload([['field' => 'message_template_quality_update', 'value' => ['message_template_name' => $t->name, 'message_template_language' => 'pt-BR', 'new_quality_score' => 'RED']]]))->assertOk();
        $this->assertSame('RED', $t->refresh()->quality);
        $this->webhook(self::payload([['field' => 'phone_number_quality_update', 'value' => ['display_phone_number' => '554533330000', 'event' => 'FLAGGED', 'current_limit' => 'TIER_250']]]))->assertOk();
        $snapshot = app(WhatsAppSettings::class)->snapshot();
        $this->assertTrue($snapshot['stale'], 'há mudanças na Meta até a próxima leitura');
        $this->assertArrayHasKey('phone_number_quality_update', $snapshot['events']);
    }

    // ---------------------------------------------------------------- modelos

    public function test_editor_troca_variaveis_por_numeros_e_confere_as_regras_da_meta(): void
    {
        $built = TemplateBuilder::build(['name' => 'orvya_x', 'language' => 'pt_BR', 'category' => 'UTILITY', 'header' => 'Suporte {{escritorio}}', 'body' => 'Olá, {{nome}}! Seu plano {{plano}} está ativo no Orvya.', 'footer' => 'Orvya', 'buttons' => [['type' => 'reply', 'text' => 'Falar com a equipe'], ['type' => 'url', 'text' => 'Abrir o Orvya', 'url' => 'https://app.orvyadigital.com.br/app']]]);
        $this->assertSame(['header.1' => 'escritorio', 'body.1' => 'nome', 'body.2' => 'plano'], $built['variables']);
        $body = collect($built['payload']['components'])->firstWhere('type', 'BODY');
        $this->assertSame('Olá, {{1}}! Seu plano {{2}} está ativo no Orvya.', $body['text']);
        $this->assertSame([['Maria', 'Profissional']], $body['example']['body_text']);
        $buttons = collect($built['payload']['components'])->firstWhere('type', 'BUTTONS')['buttons'];
        $this->assertSame(['URL', 'QUICK_REPLY'], array_column($buttons, 'type'), 'links antes das respostas rápidas');

        $problems = static fn (array $d) => TemplateBuilder::problems(['category' => 'UTILITY'] + $d);
        $this->assertArrayHasKey('body', $problems(['body' => '{{nome}}, seu plano venceu.']), 'variável no começo');
        $this->assertArrayHasKey('body', $problems(['body' => 'Olá {{nome}} {{plano}} tudo bem com você?']), 'duas variáveis seguidas');
        $this->assertArrayHasKey('body', $problems(['body' => 'Oi {{xyz}}, tudo certo por aí?']), 'variável desconhecida');
        $this->assertArrayHasKey('buttons', $problems(['body' => 'Olá, tudo certo por aí?', 'buttons' => [['type' => 'url', 'text' => 'Abrir', 'url' => 'http://inseguro']]]));
        $this->assertArrayHasKey('footer', $problems(['body' => 'Olá, tudo certo por aí?', 'footer' => 'Oi {{nome}}']));
        $this->assertSame([], $problems(['body' => 'Olá, {{nome}}! Tudo certo por aí com o Orvya?']));

        $t = new WhatsAppTemplate(['name' => 'orvya_x', 'language' => 'pt_BR', 'category' => 'UTILITY', 'status' => 'APPROVED', 'components' => $built['payload']['components'], 'variables' => $built['variables']]);
        $values = ['header.1' => 'Silva Advogados', 'body.1' => "Maria\n Souza", 'body.2' => 'Profissional'];
        $this->assertSame("*Suporte Silva Advogados*\n\nOlá, Maria Souza! Seu plano Profissional está ativo no Orvya.", TemplateSchema::render($t, $values));
        $components = TemplateSchema::components($t, $values);
        $this->assertSame([['type' => 'header', 'parameters' => [['type' => 'text', 'text' => 'Silva Advogados']]], ['type' => 'body', 'parameters' => [['type' => 'text', 'text' => 'Maria Souza'], ['type' => 'text', 'text' => 'Profissional']]]], $components, 'sem quebras de linha nos parâmetros');
        $this->assertSame('Suporte Silva Advogados', TemplateSchema::preview($t)['header']);
        $this->assertSame('Olá, {{nome}}! Seu plano {{plano}} está ativo no Orvya.', TemplateBuilder::form($t)['body']);
    }

    public function test_cria_edita_sincroniza_exclui_e_cria_os_recomendados(): void
    {
        WhatsAppMetaFake::configure();
        $sa = $this->createSuperAdmin();
        $name = 'orvya_teste_'.self::uid();
        // Marketing sem o botão para parar não passa.
        $sa['client']->post('/superadmin/integrations/whatsapp/templates', ['name' => $name, 'language' => 'pt_BR', 'category' => 'MARKETING', 'body' => 'Olá, tudo bem por aí?'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'buttons');
        $sa['client']->post('/superadmin/integrations/whatsapp/templates', ['name' => $name, 'language' => 'pt_BR', 'category' => 'UTILITY', 'body' => '{{nome}}, oi'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'body');
        $created = $sa['client']->post('/superadmin/integrations/whatsapp/templates', ['name' => $name, 'language' => 'pt_BR', 'category' => 'UTILITY', 'body' => 'Olá, {{nome}}! Retomamos o seu atendimento no Orvya.'])->assertCreated();
        $this->assertSame(['PENDING', 'Em análise'], [$created->json('status'), $created->json('statusLabel')]);
        $t = WhatsAppTemplate::admin()->findOrFail($created->json('id'));
        $this->assertSame(['body.1' => 'nome'], $t->variables);
        $this->assertSame('Olá, {{1}}! Retomamos o seu atendimento no Orvya.', $this->meta->calls('POST', '/message_templates')[0]['data']['components'][0]['text']);
        $sa['client']->post('/superadmin/integrations/whatsapp/templates', ['name' => $name, 'language' => 'pt_BR', 'category' => 'UTILITY', 'body' => 'Olá, tudo certo por aí?'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'name');

        // Edição só de aprovado, recusado ou pausado; o modelo volta para análise.
        $sa['client']->put("/superadmin/integrations/whatsapp/templates/{$t->id}", ['body' => 'Olá, {{nome}}! Retomamos o atendimento.'])->assertStatus(422)->assertJsonPath('error.code', 'WHATSAPP_TEMPLATE_LOCKED');
        $t->update(['status' => 'APPROVED']);
        $sa['client']->put("/superadmin/integrations/whatsapp/templates/{$t->id}", ['body' => 'Olá, {{nome}}! Retomamos o seu atendimento por aqui.'])->assertOk();
        $this->assertSame('/v27.0/'.$t->metaId, collect($this->meta->calls('POST', '/'.$t->metaId))->last()['path']);

        // Sincronizar: o que sumiu da Meta fica como excluído.
        $this->meta->approvedTemplate('orvya_da_conta');
        $this->meta->templates = array_values(array_filter($this->meta->templates, static fn ($r) => $r['name'] !== $name));
        $sa['client']->post('/superadmin/integrations/whatsapp/templates/sync')->assertOk();
        $this->assertSame('DELETED', $t->refresh()->status);
        $synced = WhatsAppTemplate::admin()->where('name', 'orvya_da_conta')->firstOrFail();

        // Excluir: na Meta (nome e hsm_id), sem desfazer; desativado não exclui.
        $sa['client']->del("/superadmin/integrations/whatsapp/templates/{$synced->id}")->assertOk();
        $this->assertSame(['orvya_da_conta', $synced->metaId], [$this->meta->calls('DELETE', '/message_templates')[0]['query']['name'], $this->meta->calls('DELETE', '/message_templates')[0]['query']['hsm_id']]);
        $this->assertNull(WhatsAppTemplate::admin()->find($synced->id));
        $disabled = WhatsAppTemplate::admin()->create(['name' => 'orvya_off_'.self::uid(), 'language' => 'pt_BR', 'category' => 'UTILITY', 'status' => 'DISABLED', 'components' => []]);
        $sa['client']->del("/superadmin/integrations/whatsapp/templates/{$disabled->id}")->assertStatus(422);

        // Recomendados: os textos do atendimento e das mensagens automáticas vão para análise (e não são criados de novo).
        $recommended = $sa['client']->post('/superadmin/integrations/whatsapp/templates/recommended')->assertOk();
        $this->assertSame(array_keys(WhatsAppTemplatesService::RECOMMENDED), $recommended->json('created'));
        $this->assertSame([], $recommended->json('errors'));
        $this->assertSame([], $sa['client']->post('/superadmin/integrations/whatsapp/templates/recommended')->json('created'));
        $this->assertTrue(collect($recommended->json('recommended'))->every(static fn ($r) => $r['exists']));
        $this->assertTrue(AuditLog::admin()->where('action', 'whatsapp.template.delete')->where('entityId', $synced->id)->exists());
    }

    public function test_copiar_codigo_so_no_marketing_e_leva_o_cupom_da_campanha(): void
    {
        $data = ['name' => 'orvya_cupom', 'language' => 'pt_BR', 'category' => 'MARKETING', 'header' => '{{campanha}}: cupom para você', 'body' => 'Olá, {{nome}}! Use o código *{{cupom}}* e garanta {{oferta}} até {{prazo}} no Orvya.', 'buttons' => [['type' => 'reply', 'text' => 'Parar promoções'], ['type' => 'copy_code', 'text' => 'qualquer texto']]];
        $this->assertSame([], TemplateBuilder::problems($data));
        $built = TemplateBuilder::build($data);
        $components = collect($built['payload']['components']);
        $this->assertSame([['type' => 'COPY_CODE', 'example' => 'BLACK10'], ['type' => 'QUICK_REPLY', 'text' => 'Parar promoções']], $components->firstWhere('type', 'BUTTONS')['buttons'], 'Copiar código antes das respostas rápidas, com o exemplo do cupom');
        $this->assertSame(['header.1' => 'campanha', 'body.1' => 'nome', 'body.2' => 'cupom', 'body.3' => 'oferta', 'body.4' => 'prazo', 'button.0' => 'cupom'], $built['variables']);
        $this->assertSame(['Black November'], $components->firstWhere('type', 'HEADER')['example']['header_text']);
        $this->assertArrayHasKey('buttons', TemplateBuilder::problems(['category' => 'UTILITY'] + $data), 'Copiar código só no Marketing');
        $this->assertArrayHasKey('buttons', TemplateBuilder::problems(['buttons' => [...$data['buttons'], ['type' => 'copy_code', 'text' => 'Copiar código']]] + $data), 'um só por modelo');

        // Como a Meta devolve (o texto do botão em inglês e sem a correspondência das variáveis): a tela mostra
        // "Copiar código", o botão pede o cupom e o histórico não mascara o cupom (só o código de verificação).
        $remote = $components->map(static fn ($c) => $c['type'] === 'BUTTONS' ? ['type' => 'BUTTONS', 'buttons' => [['type' => 'COPY_CODE', 'text' => 'Copy offer code', 'example' => ['BLACK10']], $c['buttons'][1]]] : $c)->all();
        $t = new WhatsAppTemplate(['name' => 'orvya_cupom', 'language' => 'pt_BR', 'category' => 'MARKETING', 'status' => 'APPROVED', 'components' => $remote]);
        $this->assertSame('cupom', TemplateSchema::guess($t)['button.0']);
        $this->assertSame(['copy_code', 'Botão "Copiar código"'], [TemplateSchema::parameters($t)[5]['kind'], TemplateSchema::parameters($t)[5]['label']]);
        $this->assertSame(['COPY_CODE', 'Copiar código'], [TemplateSchema::preview($t)['buttons'][0]['type'], TemplateSchema::preview($t)['buttons'][0]['text']]);
        $values = ['header.1' => 'Black November', 'body.1' => 'Maria', 'body.2' => 'BLACK10', 'body.3' => '10% OFF', 'body.4' => '30/11', 'button.0' => 'BLACK10'.str_repeat('X', 30)];
        $copy = collect(TemplateSchema::components($t, $values))->firstWhere('sub_type', 'copy_code');
        $this->assertSame(['0', [['type' => 'coupon_code', 'coupon_code' => 'BLACK10'.str_repeat('X', 13)]]], [$copy['index'], $copy['parameters']], 'até 20 caracteres');
        $this->assertStringContainsString('código *BLACK10*', TemplateSchema::render($t, $values));
        $this->assertSame([['type' => 'copy_code', 'text' => 'Copiar código', 'url' => ''], ['type' => 'reply', 'text' => 'Parar promoções', 'url' => '']], TemplateBuilder::form($t)['buttons'], 'dá para duplicar e editar pelo painel');
    }

    public function test_links_do_site_nos_recomendados_vem_da_configuracao(): void
    {
        config(['orvya.app_url' => 'https://app.exemplo.test', 'brand.links.site' => 'https://site.exemplo.test']);
        $tips = WhatsAppTemplatesService::recommendedButtons(WhatsAppTemplatesService::RECOMMENDED['orvya_dicas_primeiros_passos']['buttons']);
        $this->assertSame('https://site.exemplo.test/ajuda', $tips[0]['url'], 'a central de ajuda fica no site, não no app');
        $opening = WhatsAppTemplatesService::recommendedButtons(WhatsAppTemplatesService::RECOMMENDED['orvya_campanha_abertura']['buttons']);
        $this->assertSame('https://site.exemplo.test/planos', $opening[0]['url']);
        $plan = WhatsAppTemplatesService::recommendedButtons(WhatsAppTemplatesService::RECOMMENDED['orvya_campanha_cupom']['buttons']);
        $this->assertSame('https://app.exemplo.test/app/plan', $plan[1]['url']);
    }

    public function test_recomendados_de_campanha_com_o_nome_da_campanha_no_cabecalho(): void
    {
        WhatsAppMetaFake::configure();
        config(['orvya.app_url' => 'https://app.orvyadigital.com.br']);
        $campaign = array_filter(WhatsAppTemplatesService::RECOMMENDED, static fn ($r) => $r['group'] === 'campaign');
        $this->assertCount(7, $campaign);
        foreach ($campaign as $name => $r) {
            $data = ['name' => $name, 'language' => 'pt_BR', 'category' => $r['category'], 'header' => $r['header'], 'body' => $r['body'], 'footer' => $r['footer'], 'buttons' => WhatsAppTemplatesService::recommendedButtons($r['buttons'])];
            $this->assertSame('MARKETING', $r['category'], 'oferta é Marketing pelas regras da Meta');
            $this->assertSame([], TemplateBuilder::problems($data), "o recomendado {$name} segue as regras da Meta");
            $this->assertStringContainsString('{{campanha}}', $r['header']);
            $this->assertCount(3, $data['buttons'], 'com o endereço https, os 3 botões ficam');
        }

        $sa = $this->createSuperAdmin();
        $catalog = $sa['client']->get('/superadmin/integrations/whatsapp/templates')->assertOk()->json();
        $cupom = collect($catalog['recommended'])->firstWhere('name', 'orvya_campanha_cupom');
        $this->assertSame(['campaign', 'Campanhas e ofertas (a equipe envia)', '{{campanha}}: cupom para você'], [$cupom['group'], $cupom['groupLabel'], $cupom['header']]);
        $this->assertSame(['copy_code', 'url', 'reply'], array_column($cupom['buttonList'], 'type'));
        $this->assertNull(collect($catalog['recommended'])->firstWhere('name', 'orvya_retomar_atendimento')['header']);
        $this->assertSame(['campanha', 'oferta', 'preco', 'prazo', 'cupom'], array_values(array_intersect(array_column($catalog['variables'], 'key'), ['campanha', 'oferta', 'preco', 'prazo', 'cupom'])));

        $sa['client']->post('/superadmin/integrations/whatsapp/templates/recommended', ['names' => ['orvya_campanha_cupom']])->assertOk()->assertJsonPath('created', ['orvya_campanha_cupom']);
        $sent = collect($this->meta->calls('POST', '/message_templates'))->last()['data'];
        $this->assertSame(['MARKETING', ['HEADER', 'BODY', 'FOOTER', 'BUTTONS']], [$sent['category'], array_column($sent['components'], 'type')]);
        $this->assertSame('{{1}}: cupom para você', $sent['components'][0]['text']);
        $this->assertSame(['COPY_CODE', 'URL', 'QUICK_REPLY'], array_column($sent['components'][3]['buttons'], 'type'));
        $this->assertSame('cupom', WhatsAppTemplate::admin()->where('name', 'orvya_campanha_cupom')->firstOrFail()->variables['button.0']);
    }
}
