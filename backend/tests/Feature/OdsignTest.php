<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Core\Errors\AppError;
use App\Core\Http\UploadFile;
use App\Core\Jobs\HandlerJob;
use App\Core\Jobs\JobsService;
use App\Core\Support\Crypto;
use App\Models\Alert;
use App\Models\AuditLog;
use App\Models\Contact;
use App\Models\Document;
use App\Models\GlobalSetting;
use App\Models\Matter;
use App\Models\Membership;
use App\Models\OdsignConnection;
use App\Models\OdsignEnvelope;
use App\Models\OdsignOauthAttempt;
use App\Models\Tenant;
use App\Models\User;
use App\Models\WebhookEvent;
use App\Modules\Odsign\OdsignCatalog;
use App\Modules\Odsign\OdsignConnectionService;
use App\Modules\Odsign\OdsignEnvelopesService;
use App\Modules\Odsign\OdsignPlatform;
use App\Modules\Odsign\OdsignWebhooksService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Queue;
use Illuminate\Testing\TestResponse;
use ReflectionMethod;
use Tests\ApiClient;
use Tests\TestCase;

/**
 * Integração com o ODSign (docs/modulos/odsign.md): "Conectar com ODSign" (OAuth 2.0 com PKCE, retorno conferido e
 * renovação do token), envelopes criados pelo Orvya com todas as formas de autenticação, papel, rubrica e documentos
 * pedidos, ações (enviar, reenviar, anular), trilha, downloads, vínculos com contato e processo, arquivamento do PDF
 * assinado e eventos do aplicativo com o `X-Signature`. O ODSign é o `OdsignFake`, com as respostas das fixtures reais
 * do ODSign: nenhuma chamada sai para o ODSign.
 */
class OdsignTest extends TestCase
{
    private OdsignFake $fake;

    protected function setUp(): void
    {
        parent::setUp();
        $this->fake = new OdsignFake;
        $this->fake->install();
    }

    /** @return array{client: ApiClient, user: User, tenant: Tenant, email: string} */
    private function connected(): array
    {
        $o = $this->createTenantWithOwner();
        $this->connect($o)->assertRedirect(config('orvya.app_url').'/app/odsign/conexao?resultado=conectado&tentativa='.OdsignOauthAttempt::admin()->where('tenantId', $o['tenant']->id)->latest('createdAt')->value('id'));

        return $o;
    }

    /** "Conectar com ODSign" de ponta a ponta: início, a janela do ODSign (Permitir) e a volta ao Orvya. */
    private function connect(array $o, string $mode = 'connect', array $query = []): TestResponse
    {
        $start = $o['client']->post('/odsign/oauth/start', ['mode' => $mode])->assertOk();

        return $this->oauthReturn($o, $query + $this->fake->authorize($start->json('authorizeUrl')));
    }

    private function oauthReturn(array $o, array $query): TestResponse
    {
        return $o['client']->get('/odsign/oauth/callback?'.http_build_query($query));
    }

    /** Resultado da volta (`resultado` da página /app/odsign/conexao). */
    private static function outcome(TestResponse $res): ?string
    {
        parse_str((string) parse_url((string) $res->headers->get('Location'), PHP_URL_QUERY), $q);

        return $q['resultado'] ?? null;
    }

    /** O banco de testes guarda as configurações entre os testes: sem o aplicativo salvo no painel. */
    private function clearPlatformSetting(): void
    {
        GlobalSetting::admin()->whereIn('key', [OdsignPlatform::SETTING_KEY, OdsignPlatform::SETTING_KEY.'.lastTest'])->delete();
    }

    private function row(Tenant $tenant): OdsignConnection
    {
        return OdsignConnection::admin()->where('tenantId', $tenant->id)->firstOrFail();
    }

    private function contact(string $tenantId, string $name = 'Maria Souza'): Contact
    {
        return Contact::admin()->create(['tenantId' => $tenantId, 'kind' => 'PERSON', 'name' => $name.' '.self::uid(), 'createdById' => 'sistema', 'emails' => [['type' => 'PERSONAL', 'address' => 'maria@exemplo.com.br']]]);
    }

    private function envelopePayload(array $overrides = []): array
    {
        return array_replace([
            'subject' => 'Contrato '.self::uid().' - Prestação de serviços',
            'message' => 'Olá! Segue o contrato para assinatura.',
            'signingOrder' => false,
            'send' => true,
            'documents' => ['upload:0'],
            'recipients' => [
                ['name' => 'Maria Souza', 'email' => 'maria@exemplo.com.br', 'type' => 'signer', 'channel' => 'whatsapp', 'phone' => '11987654321', 'authMethods' => ['whatsapp'], 'requireTaxId' => true],
                ['name' => 'João Lima', 'email' => 'joao@exemplo.com.br', 'type' => 'cc', 'channel' => 'email'],
            ],
        ], $overrides);
    }

    private function create(ApiClient $client, array $payload, string $file = "%PDF-1.7\n%%EOF", string $name = 'contrato.pdf'): TestResponse
    {
        return $client->upload('/odsign/envelopes', 'files', $file, $name, ['payload' => json_encode($payload)]);
    }

    /**
     * Evento do aplicativo para a conexão do escritório (`$tenantId`), assinado como o ODSign assina (o segredo dos
     * eventos do aplicativo Orvya).
     */
    private function webhook(string $tenantId, array $body, ?string $secret = OdsignFake::EVENTS_SECRET, ?string $event = null): TestResponse
    {
        $connection = OdsignConnection::admin()->where('tenantId', $tenantId)->value('odsignConnectionId');
        $body['connection'] = ['id' => (int) $connection, 'account_id' => 1];
        $raw = json_encode($body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);

        return $this->call('POST', '/api/v1/webhooks/odsign', [], [], [], array_filter([
            'CONTENT_TYPE' => 'application/json', 'HTTP_ACCEPT' => 'application/json', 'HTTP_X_EVENT' => $event ?? ($body['event'] ?? ''), 'HTTP_X_DELIVERY' => '7',
            'HTTP_X_SIGNATURE' => $secret !== null ? hash_hmac('sha256', $raw, $secret) : null,
        ]), $raw);
    }

    /** Evento cru (fixture do ODSign), como chega. */
    private function rawEvent(array $event): TestResponse
    {
        $server = ['CONTENT_TYPE' => 'application/json', 'HTTP_ACCEPT' => 'application/json'];
        foreach ($event['headers'] as $k => $v) {
            $server['HTTP_'.strtoupper(str_replace('-', '_', $k))] = $v;
        }

        return $this->call('POST', '/api/v1/webhooks/odsign', [], [], [], $server, $event['raw']);
    }

    public function test_conectar_monta_o_pedido_com_pkce_e_so_administrador_conecta(): void
    {
        $o = $this->createTenantWithOwner();
        $member = $this->addMember($o['tenant']->id, 'AUTONOMOUS_LAWYER');
        $o['client']->get('/odsign/connection')->assertOk()->assertJsonPath('connected', false)->assertJsonPath('canManage', true)->assertJsonPath('oauthAvailable', true);
        $member['client']->post('/odsign/oauth/start', ['mode' => 'connect'])->assertStatus(403);

        $start = $o['client']->post('/odsign/oauth/start', ['mode' => 'connect'])->assertOk();
        parse_str((string) parse_url($start->json('authorizeUrl'), PHP_URL_QUERY), $q);
        $this->assertStringStartsWith(OdsignFake::APP.'/oauth/authorize?', $start->json('authorizeUrl'));
        $this->assertSame(['code', OdsignFake::CLIENT_ID, OdsignPlatform::redirectUri(), 'account:read envelopes:read envelopes:write documents:read', 'S256', $o['email']],
            [$q['response_type'], $q['client_id'], $q['redirect_uri'], $q['scope'], $q['code_challenge_method'], $q['login_hint']]);
        $this->assertMatchesRegularExpression('/^[A-Za-z0-9_-]{43}$/', $q['code_challenge']);
        $this->assertGreaterThanOrEqual(43, strlen($q['state']));
        $attempt = OdsignOauthAttempt::admin()->findOrFail($start->json('attemptId'));
        $this->assertSame(['PENDING', 'CONNECT', hash('sha256', $q['state'])], [$attempt->status, $attempt->mode, $attempt->stateHash]);
        $this->assertStringNotContainsString($q['state'], json_encode($attempt->toArray()));
        // Criar conta abre direto o cadastro do ODSign; Trocar de conta pede o login de novo.
        parse_str((string) parse_url($o['client']->post('/odsign/oauth/start', ['mode' => 'signup'])->json('authorizeUrl'), PHP_URL_QUERY), $signup);
        parse_str((string) parse_url($o['client']->post('/odsign/oauth/start', ['mode' => 'switch'])->json('authorizeUrl'), PHP_URL_QUERY), $switch);
        $this->assertSame(['signup', 'login'], [$signup['screen_hint'] ?? null, $switch['prompt'] ?? null]);
        $this->assertArrayNotHasKey('login_hint', $signup);

        // Sem o aplicativo configurado no Super Admin, o botão fica indisponível.
        $this->clearPlatformSetting();
        config(['orvya.odsign.oauth.client_id' => null, 'orvya.odsign.oauth.client_secret' => null]);
        $o['client']->post('/odsign/oauth/start', ['mode' => 'connect'])->assertStatus(422)->assertJsonPath('error.code', 'ODSIGN_OAUTH_UNAVAILABLE');
        $o['client']->get('/odsign/connection')->assertOk()->assertJsonPath('oauthAvailable', false);
    }

    public function test_volta_conectada_grava_os_tokens_cifrados_o_plano_e_enfileira_a_importacao(): void
    {
        Queue::fake();
        $o = $this->createTenantWithOwner();
        $member = $this->addMember($o['tenant']->id, 'AUTONOMOUS_LAWYER');
        $res = $this->connect($o);
        $res->assertRedirect();
        $this->assertSame('conectado', self::outcome($res));
        // A página de retorno fala com quem abriu a janela: sem COOP, sem cache e sem Referer.
        $this->assertSame(['unsafe-none', 'no-referrer'], [$res->headers->get('Cross-Origin-Opener-Policy'), $res->headers->get('Referrer-Policy')]);
        $this->assertStringContainsString('no-store', (string) $res->headers->get('Cache-Control'));

        $row = $this->row($o['tenant']);
        $live = $this->fake->liveToken();
        $this->assertSame([$live, 'ACTIVE', ['account:read', 'envelopes:read', 'envelopes:write', 'documents:read']], [Crypto::decrypt($row->accessTokenEnc), $row->status, $row->scopes]);
        $this->assertStringStartsWith('odrt_', Crypto::decrypt($row->refreshTokenEnc));
        $this->assertTrue($row->accessTokenExpiresAt->greaterThan(Carbon::now()->addMinutes(55)));
        $this->assertSame(['Frutuoso e Luconi Advogados', 'Corporate', $o['user']->id], [$row->odsignAccountName, $row->plan['plan']['name'], $row->connectedById]);
        $this->assertNotNull($row->odsignConnectionId);
        $attempt = OdsignOauthAttempt::admin()->where('tenantId', $o['tenant']->id)->firstOrFail();
        $this->assertSame(['CONNECTED', 'Frutuoso e Luconi Advogados', 'Corporate'], [$attempt->status, $attempt->result['accountName'], $attempt->result['planName']]);
        $o['client']->get('/odsign/oauth/attempts/'.$attempt->id)->assertOk()->assertJsonPath('status', 'CONNECTED')->assertJsonPath('result.planName', 'Corporate');
        $member['client']->get('/odsign/oauth/attempts/'.$attempt->id)->assertStatus(404);
        // A importação completa dos envelopes da conta entrou na fila.
        Queue::assertPushed(HandlerJob::class, fn (HandlerJob $job) => $job->jobName === 'odsign.sync' && ($job->data['full'] ?? false) === true);
        $audit = AuditLog::admin()->where('action', 'odsign.connection.connect')->where('tenantId', $o['tenant']->id)->firstOrFail();
        foreach ([Crypto::decrypt($row->accessTokenEnc), Crypto::decrypt($row->refreshTokenEnc)] as $secret) {
            $this->assertStringNotContainsString($secret, json_encode($audit->toArray()));
        }

        // Situação: o plano para todos; quem conectou e como, só para administradores. Nenhum token sai.
        $status = $o['client']->get('/odsign/connection')->assertOk()->assertJsonPath('connected', true)->assertJsonPath('status', 'ACTIVE')
            ->assertJsonPath('account.name', 'Frutuoso e Luconi Advogados')->assertJsonPath('connectedAs.roleLabel', 'Administrador')
            ->assertJsonPath('connectedBy.id', $o['user']->id)->assertJsonPath('plan.plan.name', 'Corporate');
        $this->assertStringNotContainsString($live, $status->getContent());
        $member['client']->get('/odsign/connection')->assertOk()->assertJsonPath('connected', true)->assertJsonPath('plan.plan.name', 'Corporate')->assertJsonMissingPath('connectedAs');
        $this->assertSame('Bearer '.$live, $this->fake->last('GET', '/account')['auth']);
    }

    public function test_volta_recusada_por_state_validade_uso_sessao_escritorio_permissao_e_iss(): void
    {
        $o = $this->createTenantWithOwner();
        $start = fn (array $who = []) => $this->fake->authorize(($who['client'] ?? $o['client'])->post('/odsign/oauth/start', ['mode' => 'connect'])->assertOk()->json('authorizeUrl'));
        $this->assertSame('expirado', self::outcome($this->oauthReturn($o, ['state' => 'outro-state'] + $start())));
        $this->assertSame('emissor', self::outcome($this->oauthReturn($o, ['iss' => 'https://atacante.test'] + $start())));
        $this->assertSame('emissor', self::outcome($this->oauthReturn($o, array_diff_key($start(), ['iss' => 1]))));
        $this->assertSame('cancelado', self::outcome($this->oauthReturn($o, ['error' => 'access_denied', 'state' => $start()['state'], 'iss' => OdsignFake::APP])));
        $this->assertSame('recusado', self::outcome($this->oauthReturn($o, ['error' => 'invalid_scope', 'state' => $start()['state'], 'iss' => OdsignFake::APP])));

        // Repetida: a primeira volta vale, a segunda não.
        $q = $start();
        $this->assertSame('conectado', self::outcome($this->oauthReturn($o, $q)));
        $this->assertSame('expirado', self::outcome($this->oauthReturn($o, $q)));

        // Vencida (mais de 10 min).
        $q = $start();
        $this->travel(11)->minutes();
        $this->assertSame('expirado', self::outcome($this->oauthReturn($o, $q)));
        $this->travelBack();

        // Outra sessão do mesmo usuário e outra pessoa: recusadas.
        $q = $start();
        $this->assertSame('sessao', self::outcome($this->oauthReturn(['client' => $this->clientFor($o['user']->id, $o['tenant']->id)], $q)));
        $q = $start();
        $other = $this->createTenantWithOwner();
        $this->assertSame('sessao', self::outcome($this->oauthReturn($other, $q)));

        // Deixou de ser administrador entre o início e a volta.
        $q = $start();
        Membership::admin()->where('tenantId', $o['tenant']->id)->where('userId', $o['user']->id)->update(['isAdmin' => false]);
        $this->assertSame('sem-permissao', self::outcome($this->oauthReturn($o, $q)));
        Membership::admin()->where('tenantId', $o['tenant']->id)->where('userId', $o['user']->id)->update(['isAdmin' => true]);

        // Código recusado na troca (vencido no ODSign).
        $q = $start();
        $this->fake->codes = [];
        $this->assertSame('expirado', self::outcome($this->oauthReturn($o, $q)));
        $this->assertSame(['CANCELED', 'FAILED'], OdsignOauthAttempt::admin()->where('tenantId', $o['tenant']->id)->whereIn('errorCode', ['cancelado', 'recusado'])->orderBy('status')->pluck('status')->all());
    }

    public function test_renova_o_token_vencendo_repete_depois_do_401_e_pede_reconexao_no_invalid_grant(): void
    {
        $o = $this->connected();
        $row = $this->row($o['tenant']);
        $first = Crypto::decrypt($row->accessTokenEnc);

        // Faltando menos de 5 min: renova antes de chamar.
        OdsignConnection::admin()->where('id', $row->id)->update(['accessTokenExpiresAt' => Carbon::now()->addMinutes(2)]);
        $o['client']->post('/odsign/sync')->assertOk();
        $second = Crypto::decrypt($this->row($o['tenant'])->accessTokenEnc);
        $this->assertNotSame($first, $second);
        $this->assertSame(1, $this->fake->refreshes);
        $this->assertSame('Bearer '.$second, $this->fake->last('GET', '/envelopes')['auth']);

        // 401 do ODSign com o token ainda "válido" no Orvya: uma renovação forçada e a mesma chamada de novo.
        $this->fake->expireAccessTokens();
        $o['client']->post('/odsign/sync')->assertOk();
        $this->assertSame(2, $this->fake->refreshes);
        $this->assertSame('ACTIVE', $this->row($o['tenant'])->status);

        // Duas renovações ao mesmo tempo: quem chega depois da trava encontra o token já trocado e não renova de novo.
        OdsignConnection::admin()->where('tenantId', $o['tenant']->id)->update(['accessTokenExpiresAt' => Carbon::now()->subMinute()]);
        $stale = $this->row($o['tenant']);
        $staleCopy = $this->row($o['tenant']);
        $service = app(OdsignConnectionService::class);
        $a = Ctx::runAsTenant($o['tenant']->id, fn () => $service->accessToken($stale));
        $b = Ctx::runAsTenant($o['tenant']->id, fn () => $service->accessToken($staleCopy));
        $this->assertSame($a, $b);
        $this->assertSame(3, $this->fake->refreshes);

        // invalid_grant (refresh token recusado): reconexão necessária, tokens apagados, aviso aos administradores.
        OdsignConnection::admin()->where('id', $stale->id)->update(['accessTokenExpiresAt' => Carbon::now()->subMinute()]);
        $this->fake->refreshTokens = [];
        $o['client']->post('/odsign/sync')->assertStatus(409)->assertJsonPath('error.code', 'ODSIGN_RECONNECT_REQUIRED');
        $row = $this->row($o['tenant']);
        $this->assertSame(['RECONNECT_REQUIRED', null, null], [$row->status, $row->accessTokenEnc, $row->refreshTokenEnc]);
        $alert = Alert::admin()->where('tenantId', $o['tenant']->id)->where('userId', $o['user']->id)->where('title', 'Reconecte o ODSign')->firstOrFail();
        $this->assertSame('/app/odsign/settings', $alert->link);
        $o['client']->get('/odsign/connection')->assertOk()->assertJsonPath('connected', false)->assertJsonPath('status', 'RECONNECT_REQUIRED')->assertJsonPath('statusLabel', 'Reconexão necessária');
        // Reconectar volta a ACTIVE, com o espelho de antes.
        $this->assertSame('conectado', self::outcome($this->connect($o)));
        $this->assertSame('ACTIVE', $this->row($o['tenant'])->status);
    }

    public function test_conta_parada_no_odsign_vira_account_inactive_e_volta_sozinha(): void
    {
        $o = $this->connected();
        $id = $this->create($o['client'], $this->envelopePayload())->assertCreated()->json('id');
        $this->fake->accountStopped = true;
        $res = $o['client']->post("/odsign/envelopes/$id/resend")->assertStatus(403)->assertJsonPath('error.code', 'ODSIGN_ACCOUNT_INACTIVE');
        $this->assertStringContainsString('está suspenso no momento', (string) $res->json('error.message'));
        $row = $this->row($o['tenant']);
        $this->assertSame('ACCOUNT_INACTIVE', $row->status);
        $this->assertNotNull($row->refreshTokenEnc, 'os tokens ficam');
        $o['client']->get('/odsign/connection')->assertOk()->assertJsonPath('connected', true)->assertJsonPath('statusLabel', 'Conta parada no ODSign');
        // A conferência periódica olha também a conta parada, para perceber a volta.
        $this->fake->accountStopped = false;
        app(OdsignEnvelopesService::class)->syncAll();
        $this->assertSame('ACTIVE', $this->row($o['tenant'])->status);
    }

    public function test_desconectar_revoga_no_odsign_e_segue_mesmo_com_ele_fora_do_ar(): void
    {
        $o = $this->connected();
        $member = $this->addMember($o['tenant']->id, 'AUTONOMOUS_LAWYER');
        $id = $this->create($o['client'], $this->envelopePayload())->assertCreated()->json('id');
        $member['client']->del('/odsign/connection')->assertStatus(403);
        $refresh = Crypto::decrypt($this->row($o['tenant'])->refreshTokenEnc);
        $o['client']->del('/odsign/connection')->assertOk()->assertJsonPath('connected', false)->assertJsonPath('revokedOnOdsign', true);
        $this->assertContains($refresh, $this->fake->revokedTokens);
        $row = $this->row($o['tenant']);
        $this->assertSame(['DISCONNECTED', null, null, true], [$row->status, $row->accessTokenEnc, $row->refreshTokenEnc, $row->autoArchive]);
        $this->assertSame(1, OdsignEnvelope::admin()->where('tenantId', $o['tenant']->id)->count(), 'o espelho fica');
        $o['client']->get("/odsign/envelopes/$id")->assertOk()->assertJsonPath('stale', true);

        // Com o ODSign fora do ar, a desconexão segue no Orvya.
        $this->connect($o);
        $this->fake->oauthDown = true;
        $o['client']->del('/odsign/connection')->assertOk()->assertJsonPath('revokedOnOdsign', false)->assertJsonPath('connected', false);
        $this->fake->oauthDown = false;
    }

    public function test_conexao_antiga_por_token_pede_reconexao_e_avisa_quando_a_conta_e_outra(): void
    {
        // Como a migration deixa a conexão por token: sem credenciais, RECONNECT_REQUIRED e o espelho de antes.
        $o = $this->createTenantWithOwner();
        $old = $this->fake->seed(['subject' => 'Envelope da conta antiga']);
        OdsignConnection::admin()->create(['tenantId' => $o['tenant']->id, 'status' => 'RECONNECT_REQUIRED', 'autoArchive' => false, 'lastSyncAt' => Carbon::now()->subHour(), 'syncedUntil' => Carbon::now()->subHour(), 'createdById' => $o['user']->id,
            'lastError' => 'A conexão por token da API saiu do Orvya. Conecte de novo com o botão Conectar com ODSign: os envelopes e os vínculos continuam.']);
        OdsignEnvelope::admin()->create(['tenantId' => $o['tenant']->id, 'odsignId' => $old['id'], 'subject' => $old['subject'], 'status' => 'sent', 'origin' => 'ORVYA', 'recipientsText' => '', 'recipients' => []]);
        $o['client']->get('/odsign/connection')->assertOk()->assertJsonPath('connected', false)->assertJsonPath('status', 'RECONNECT_REQUIRED')
            ->assertJsonPath('reason', 'A conexão por token da API saiu do Orvya. Conecte de novo com o botão Conectar com ODSign: os envelopes e os vínculos continuam.');
        $o['client']->post('/odsign/sync')->assertStatus(409)->assertJsonPath('error.code', 'ODSIGN_RECONNECT_REQUIRED');
        $o['client']->get('/odsign/envelopes?period=all')->assertOk()->assertJsonPath('total', 1);

        // Mesma conta (o envelope do espelho abre nela): conecta direto e mantém as preferências.
        $this->assertSame('conectado', self::outcome($this->connect($o)));
        $this->assertSame(['ACTIVE', false], [$this->row($o['tenant'])->status, $this->row($o['tenant'])->autoArchive]);

        // Outra conta ODSign: antes de gravar, a confirmação; Cancelar revoga os tokens recebidos.
        $this->fake->accountOverrides = ['account' => ['id' => 999, 'name' => 'Outra Conta']];
        $res = $this->connect($o, 'switch');
        $this->assertSame('confirmar', self::outcome($res));
        parse_str((string) parse_url((string) $res->headers->get('Location'), PHP_URL_QUERY), $q);
        $o['client']->get('/odsign/oauth/attempts/'.$q['tentativa'])->assertOk()->assertJsonPath('status', 'CONFIRM')
            ->assertJsonPath('result.accountName', 'Outra Conta')->assertJsonPath('result.previousAccountName', 'Frutuoso e Luconi Advogados');
        $this->assertSame('Frutuoso e Luconi Advogados', $this->row($o['tenant'])->odsignAccountName, 'nada muda antes de confirmar');
        $revoked = count($this->fake->revokedTokens);
        $o['client']->post('/odsign/oauth/attempts/'.$q['tentativa'].'/cancel')->assertOk()->assertJsonPath('status', 'CANCELED');
        $this->assertCount($revoked + 1, $this->fake->revokedTokens);
        // De novo, confirmando: a conexão passa para a outra conta.
        $res = $this->connect($o, 'switch');
        parse_str((string) parse_url((string) $res->headers->get('Location'), PHP_URL_QUERY), $q);
        $o['client']->post('/odsign/oauth/attempts/'.$q['tentativa'].'/confirm')->assertOk()->assertJsonPath('status', 'CONNECTED');
        $this->assertSame(['999', 'Outra Conta'], [$this->row($o['tenant'])->odsignAccountId, $this->row($o['tenant'])->odsignAccountName]);
    }

    public function test_cria_e_envia_envelope_com_forma_de_envio_autenticacao_e_vinculos(): void
    {
        $o = $this->connected();
        $contact = $this->contact($o['tenant']->id);
        $payload = $this->envelopePayload(['contactId' => $contact->id, 'signingOrder' => true]);
        $payload['recipients'][0]['routingOrder'] = 1;
        $payload['recipients'][1]['routingOrder'] = 2;
        $res = $this->create($o['client'], $payload)->assertCreated()
            ->assertJsonPath('status', 'sent')->assertJsonPath('origin', 'ORVYA')->assertJsonPath('contact.id', $contact->id)
            ->assertJsonPath('signingOrder', true)->assertJsonPath('recipients.0.authMethod', 'whatsapp')
            ->assertJsonPath('recipients.0.authMethods', [])->assertJsonPath('actions.resend', true);
        $sent = $this->fake->last('POST', '/envelopes');
        $this->assertSame([
            'subject' => $payload['subject'], 'message' => 'Olá! Segue o contrato para assinatura.', 'signing_order' => '1',
            'recipients[0][name]' => 'Maria Souza', 'recipients[0][email]' => 'maria@exemplo.com.br', 'recipients[0][type]' => 'signer',
            'recipients[0][channel]' => 'whatsapp', 'recipients[0][phone]' => '11987654321', 'recipients[0][routing_order]' => '1',
            'recipients[0][auth_methods][]' => 'whatsapp', 'recipients[0][require_tax_id]' => '1',
            'recipients[1][name]' => 'João Lima', 'recipients[1][email]' => 'joao@exemplo.com.br', 'recipients[1][type]' => 'cc',
            'recipients[1][channel]' => 'email', 'recipients[1][routing_order]' => '2', 'send' => '1',
        ], $sent['fields']);
        $this->assertSame([['name' => 'files[]', 'filename' => 'contrato.pdf', 'size' => 14]], $sent['files']);
        $envelope = OdsignEnvelope::admin()->findOrFail($res->json('id'));
        $this->assertSame([$o['tenant']->id, 'ORVYA', $o['user']->id, $contact->id], [$envelope->tenantId, $envelope->origin, $envelope->createdById, $envelope->contactId]);
        $this->assertSame('Maria Souza, João Lima', $envelope->recipientsText);

        // Rascunho (sem envio): não sai para ninguém; o envio depois usa POST /envelopes/{id}/send.
        $draft = $this->create($o['client'], $this->envelopePayload(['send' => false]))->assertCreated()->assertJsonPath('status', 'created')->assertJsonPath('actions.send', true);
        $o['client']->post('/odsign/envelopes/'.$draft->json('id').'/send')->assertOk()->assertJsonPath('status', 'sent');
        $o['client']->post('/odsign/envelopes/'.$draft->json('id').'/send')->assertStatus(422)->assertJsonPath('error.code', 'ODSIGN_VALIDATION')
            ->assertJsonPath('error.message', 'Este envelope já foi enviado.');
    }

    public function test_valida_as_regras_de_cada_forma_de_autenticacao_antes_de_chamar_o_odsign(): void
    {
        $o = $this->connected();
        $cases = [
            ['recipients.0.phone', ['name' => 'Ana', 'email' => 'ana@x.com.br', 'channel' => 'email', 'authMethods' => ['sms']]],
            ['recipients.0.authMethods', ['name' => 'Ana', 'email' => 'ana@x.com.br', 'channel' => 'sms', 'phone' => '11987654321', 'authMethods' => ['email']]],
            ['recipients.0.authMethods', ['name' => 'Ana', 'email' => 'ana@x.com.br', 'channel' => 'email']],
            // O link pessoal vale sozinho e só há um código por pessoa (as regras do ODSign em `Recipient::normalizeAuth`).
            ['recipients.0.authMethods', ['name' => 'Ana', 'email' => 'ana@x.com.br', 'channel' => 'email', 'authMethods' => ['link', 'signature']]],
            ['recipients.0.authMethods', ['name' => 'Ana', 'email' => 'ana@x.com.br', 'channel' => 'email', 'phone' => '11987654321', 'authMethods' => ['email', 'sms']]],
            ['recipients.0.authMethods.0', ['name' => 'Ana', 'email' => 'ana@x.com.br', 'channel' => 'email', 'authMethods' => ['impressao-digital']]],
            ['recipients.0.phone', ['name' => 'Ana', 'email' => 'ana@x.com.br', 'channel' => 'whatsapp', 'authMethods' => ['link']]],
            ['recipients.0.phone', ['name' => 'Ana', 'email' => 'ana@x.com.br', 'channel' => 'sms', 'phone' => '123', 'authMethods' => ['link']]],
            ['recipients.0.email', ['name' => 'Ana', 'email' => 'ana', 'channel' => 'email', 'authMethods' => ['link']]],
            // O e-mail é obrigatório com envio por e-mail; com WhatsApp ou SMS é opcional, mas, se vier, precisa ser válido.
            ['recipients.0.email', ['name' => 'Ana', 'channel' => 'email', 'authMethods' => ['link']]],
            ['recipients.0.email', ['name' => 'Ana', 'email' => '  ', 'channel' => 'email', 'authMethods' => ['link']]],
            ['recipients.0.email', ['name' => 'Ana', 'email' => 'ana', 'channel' => 'whatsapp', 'phone' => '11987654321', 'authMethods' => ['link']]],
        ];
        $before = count($this->fake->requests);
        foreach ($cases as [$path, $recipient]) {
            $res = $this->create($o['client'], $this->envelopePayload(['recipients' => [$recipient]]))->assertStatus(422);
            $this->assertContains($path, array_column($res->json('error.details.fieldErrors'), 'path'), json_encode($recipient));
        }
        $this->assertCount($before, $this->fake->requests);

        // Todas as formas aceitas pela API, inclusive o documento pessoal e a selfie; cópia e visualização não levam forma.
        $methods = ['link', 'signature', 'email', 'sms', 'whatsapp', 'document', 'selfie'];
        $recipients = array_map(static fn ($m, $i) => ['name' => "Pessoa $i", 'email' => "p$i@x.com.br", 'channel' => 'email', 'phone' => in_array($m, ['sms', 'whatsapp'], true) ? '+351912345678' : null, 'authMethods' => [$m]], $methods, array_keys($methods));
        $recipients[] = ['name' => 'Visualizador', 'email' => 'v@x.com.br', 'type' => 'viewer', 'channel' => 'email', 'authMethods' => ['link']];
        $this->create($o['client'], $this->envelopePayload(['recipients' => $recipients]))->assertCreated();
        $fields = $this->fake->last('POST', '/envelopes')['fields'];
        foreach ($methods as $i => $m) {
            $this->assertSame($m, $fields["recipients[$i][auth_methods][]"]);
        }
        $this->assertSame('+351912345678', $fields['recipients[3][phone]']);

        // Várias formas na mesma pessoa: seguem na ordem das etapas do ODSign (desenhar, documento, selfie e o código
        // por último), e não na ordem em que foram escolhidas; o detalhe devolve a lista inteira.
        $res = $this->create($o['client'], $this->envelopePayload(['recipients' => [
            ['name' => 'Ana', 'email' => 'ana@x.com.br', 'channel' => 'email', 'authMethods' => ['email', 'selfie', 'signature']],
        ]]))->assertCreated();
        $multi = $this->fake->last('POST', '/envelopes')['fields'];
        $this->assertSame(['signature', 'selfie', 'email'], [
            $multi['recipients[0][auth_methods][]'], $multi['recipients[0][auth_methods][]#1'], $multi['recipients[0][auth_methods][]#2'],
        ]);
        $o['client']->get('/odsign/envelopes/'.$res->json('id'))->assertOk()
            ->assertJsonPath('recipients.0.authMethods', ['signature', 'selfie', 'email']);

        // Com o celular, o ODSign também manda o convite pelo WhatsApp: só segue quando a forma de envio ou de autenticação o usa.
        $this->create($o['client'], $this->envelopePayload(['recipients' => [['name' => 'Ana', 'email' => 'ana@x.com.br', 'channel' => 'email', 'phone' => '123', 'authMethods' => ['link']]]]))->assertCreated();
        $this->assertArrayNotHasKey('recipients[0][phone]', $this->fake->last('POST', '/envelopes')['fields']);
        $this->assertArrayNotHasKey('recipients[7][auth_methods][]', $fields);

        // Sem forma de autenticação, o signatário assina pelos campos posicionados (precisa de um campo de assinatura).
        $this->create($o['client'], $this->envelopePayload(['recipients' => [['name' => 'Ana', 'email' => 'ana@x.com.br', 'channel' => 'email']], 'fields' => [
            ['recipientIndex' => 0, 'type' => 'signature', 'page' => 1, 'x' => 72, 'y' => 740],
            ['recipientIndex' => 0, 'type' => 'date_signed', 'page' => 1, 'x' => 220, 'y' => 760, 'required' => false],
        ]]))->assertCreated();
        $fields = $this->fake->last('POST', '/envelopes')['fields'];
        $this->assertSame(['signature', '72', '740', '1', '0', '0'], [$fields['fields[0][type]'], $fields['fields[0][x]'], $fields['fields[0][y]'], $fields['fields[0][page]'], $fields['fields[0][document_index]'], $fields['fields[1][required]']]);
        $this->create($o['client'], $this->envelopePayload(['fields' => [['recipientIndex' => 0, 'documentIndex' => 3, 'type' => 'signature', 'page' => 1, 'x' => 1, 'y' => 1]]]))
            ->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'fields.0.documentIndex');
        $this->create($o['client'], $this->envelopePayload(), 'MZ', 'programa.exe')->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'documents.0');
    }

    public function test_whatsapp_e_sms_dispensam_o_email(): void
    {
        $o = $this->connected();
        $payload = $this->envelopePayload(['recipients' => [
            ['name' => 'Maria Souza', 'email' => ' ', 'type' => 'signer', 'channel' => 'whatsapp', 'phone' => '11987654321', 'authMethods' => ['whatsapp']],
            ['name' => 'João Lima', 'type' => 'cc', 'channel' => 'sms', 'phone' => '11912345678'],
        ]]);

        // O e-mail vazio ou ausente não segue para o ODSign.
        $this->create($o['client'], $payload)->assertCreated()->assertJsonPath('recipients.0.email', null)->assertJsonPath('recipients.1.email', null);
        $fields = $this->fake->last('POST', '/envelopes')['fields'];
        $this->assertArrayNotHasKey('recipients[0][email]', $fields);
        $this->assertArrayNotHasKey('recipients[1][email]', $fields);
        $this->assertSame(['whatsapp', '11987654321', 'sms', '11912345678'], [$fields['recipients[0][channel]'], $fields['recipients[0][phone]'], $fields['recipients[1][channel]'], $fields['recipients[1][phone]']]);
    }

    public function test_pendencia_no_envio_nao_deixa_rascunho(): void
    {
        $o = $this->connected();
        $before = OdsignEnvelope::admin()->where('tenantId', $o['tenant']->id)->count();
        // Conta sem plano em dia: só o envio para, e a conexão continua ativa, com a situação relida.
        $this->fake->pendingOnSend = 'Os envios da conta estão parados porque há uma cobrança vencida.';
        $this->fake->accountOverrides = ['plan' => ['status' => 'suspended', 'status_label' => 'Envios parados: cobrança vencida']];
        $this->create($o['client'], $this->envelopePayload())->assertStatus(422)->assertJsonPath('error.code', 'ODSIGN_VALIDATION')
            ->assertJsonPath('error.message', 'Os envios da conta estão parados porque há uma cobrança vencida.')
            ->assertJsonPath('error.details.fieldErrors.0.path', 'envelope')->assertJsonPath('error.details.draftId', null);
        $this->assertSame($before, OdsignEnvelope::admin()->where('tenantId', $o['tenant']->id)->count());
        // Nem procura um rascunho lá: o ODSign o descarta.
        $this->assertNotSame('created', $this->fake->last('GET', '/envelopes')['query']['status'] ?? null);
        $o['client']->get('/odsign/connection')->assertOk()->assertJsonPath('connected', true)->assertJsonPath('status', 'ACTIVE')->assertJsonPath('plan.plan.status', 'suspended');
        // Guardar como rascunho continua valendo.
        $this->create($o['client'], $this->envelopePayload(['send' => false]))->assertCreated()->assertJsonPath('status', 'created');
    }

    public function test_limite_do_envelope_inteiro_vale_antes_de_chamar_o_odsign(): void
    {
        $part = '%PDF-1.7'.str_repeat('0', 15 * 1024 * 1024);
        $uploads = [new UploadFile($part, 'a.pdf', 'application/pdf', strlen($part)), new UploadFile($part, 'b.pdf', 'application/pdf', strlen($part))];
        $collect = new ReflectionMethod(OdsignEnvelopesService::class, 'collectFiles');
        $service = app(OdsignEnvelopesService::class);
        $this->assertCount(1, $collect->invoke($service, [], [$uploads[0]]));
        try {
            $collect->invoke($service, [], $uploads);
            $this->fail('Passou do limite do envelope.');
        } catch (AppError $e) {
            $this->assertSame([['path' => 'documents', 'message' => OdsignCatalog::TOTAL_MAX_MESSAGE]], $e->details['fieldErrors']);
        }
    }

    public function test_formas_copiadas_de_outro_envelope(): void
    {
        $this->assertSame(['document'], OdsignCatalog::copiedAuth([], 'whatsapp_sign'));
        $this->assertSame(['document'], OdsignCatalog::copiedAuth([], null));
        $this->assertSame(['sms'], OdsignCatalog::copiedAuth([], 'sms'));
        $this->assertSame(['signature', 'email'], OdsignCatalog::copiedAuth(['email', 'signature'], 'signature'));
    }

    public function test_lista_espelhada_com_pastas_busca_periodo_e_contadores(): void
    {
        $o = $this->connected();
        $sign = $this->fake->seed(['subject' => 'Procuração '.self::uid(), 'recipients' => [['name' => 'Ana Prado', 'email' => 'ana@escritorio.com.br', 'status' => 'sent']]]);
        $done = $this->fake->seed(['subject' => 'Acordo '.self::uid()]);
        $this->fake->complete($done['id']);
        $old = $this->fake->seed(['subject' => 'Antigo '.self::uid(), 'status' => 'voided', 'status_label' => 'Anulado', 'updated_at' => gmdate('Y-m-d\TH:i:s+00:00', time() - 400 * 86400)]);
        $o['client']->post('/odsign/sync')->assertOk()->assertJsonPath('imported', 3);

        $o['client']->get('/odsign/envelopes')->assertOk()->assertJsonPath('total', 2);
        $o['client']->get('/odsign/envelopes?period=all')->assertOk()->assertJsonPath('total', 3);
        $o['client']->get('/odsign/envelopes?folder=action')->assertOk()->assertJsonPath('total', 1)->assertJsonPath('items.0.subject', $sign['subject'])->assertJsonPath('items.0.waitingFor', 'me');
        $o['client']->get('/odsign/envelopes?folder=completed')->assertOk()->assertJsonPath('total', 1)->assertJsonPath('items.0.progress', 100)->assertJsonPath('items.0.statusLabel', 'Concluído');
        $o['client']->get('/odsign/envelopes?period=all&folder=closed')->assertOk()->assertJsonPath('items.0.id', OdsignEnvelope::admin()->where('odsignId', $old['id'])->value('id'));
        $o['client']->get('/odsign/envelopes?q='.urlencode('acordo'))->assertOk()->assertJsonPath('total', 1);
        $o['client']->get('/odsign/envelopes?q='.$done['id'])->assertOk()->assertJsonPath('total', 1);
        $o['client']->get('/odsign/envelopes?status=completed,voided&period=all')->assertOk()->assertJsonPath('total', 2);
        $o['client']->get('/odsign/envelopes?sort=subject&dir=asc&period=all')->assertOk()->assertJsonPath('items.0.subject', $done['subject']);
        $o['client']->get('/odsign/envelopes?limit=1&period=all')->assertOk()->assertJsonPath('nextCursor', '1')->assertJsonCount(1, 'items');
        $o['client']->get('/odsign/envelopes/counts')->assertOk()->assertJson(['all' => 3, 'action' => 1, 'completed' => 1, 'closed' => 1, 'drafts' => 0]);

        // Conferência incremental: só o que mudou desde a última alteração vista (com sobreposição).
        $o['client']->post('/odsign/sync')->assertOk();
        $this->assertNotNull($this->fake->last('GET', '/envelopes')['query']['from_date'] ?? null);
    }

    public function test_detalhes_conferidos_no_odsign_e_ultima_versao_quando_fora_do_ar(): void
    {
        $o = $this->connected();
        $res = $this->create($o['client'], $this->envelopePayload())->assertCreated();
        $id = $res->json('id');
        $odsignId = $res->json('odsignId');
        $this->fake->envelopes[$odsignId]['recipients'][0]['status'] = 'delivered';
        $this->fake->envelopes[$odsignId]['status'] = 'delivered';
        $o['client']->get("/odsign/envelopes/$id")->assertOk()->assertJsonPath('stale', false)->assertJsonPath('status', 'delivered')
            ->assertJsonPath('recipients.0.current', true)->assertJsonPath('appUrl', 'https://app.odsign.com.br/envelopes/'.$odsignId);
        // Sem resposta do ODSign nas três tentativas: mostra a última versão sincronizada, com o aviso.
        $this->fake->failNext["GET /envelopes/$odsignId"] = ['status' => 503, 'times' => 3];
        $o['client']->get("/odsign/envelopes/$id")->assertOk()->assertJsonPath('stale', true)->assertJsonPath('status', 'delivered')
            ->assertJsonPath('staleReason', 'O ODSign não respondeu. Tente novamente em instantes.');

        // Conexão desfeita no ODSign (os tokens param de valer e a renovação é recusada): 409 de reconexão, nunca 401 (que
        // encerraria a sessão do Orvya), e o detalhe mostra a última versão.
        $this->fake->revokeConnection((int) $this->row($o['tenant'])->odsignConnectionId);
        $o['client']->post("/odsign/envelopes/$id/resend")->assertStatus(409)->assertJsonPath('error.code', 'ODSIGN_RECONNECT_REQUIRED');
        $this->assertSame('RECONNECT_REQUIRED', $this->row($o['tenant'])->status);
        $o['client']->get("/odsign/envelopes/$id")->assertOk()->assertJsonPath('stale', true);
    }

    public function test_reenviar_anular_trilha_e_downloads_pelo_orvya(): void
    {
        $o = $this->connected();
        $res = $this->create($o['client'], $this->envelopePayload())->assertCreated();
        $id = $res->json('id');
        $odsignId = $res->json('odsignId');
        $o['client']->post("/odsign/envelopes/$id/resend")->assertOk()->assertJsonPath('notice', 'Envelope reenviado aos destinatários.');
        $o['client']->get("/odsign/envelopes/$id/events")->assertOk()->assertJsonPath('items.1.actionLabel', 'Convite enviado')->assertJsonPath('items.1.source', 'api');
        $o['client']->get("/odsign/envelopes/$id/documents/signed")->assertStatus(404)->assertJsonPath('error.message', 'Documento ainda não concluído.');
        $o['client']->get("/odsign/envelopes/$id/documents/outro")->assertStatus(422);

        $this->fake->complete($odsignId);
        $file = $o['client']->get("/odsign/envelopes/$id/documents/signed")->assertOk()->assertHeader('Content-Type', 'application/pdf');
        $this->assertStringStartsWith('%PDF-1.7', $file->getContent());
        $this->assertStringContainsString(rawurlencode('-signed.pdf'), (string) $file->headers->get('Content-Disposition'));
        $zip = $o['client']->get("/odsign/envelopes/$id/documents/package")->assertOk()->assertHeader('Content-Type', 'application/zip');
        $this->assertSame("package-$odsignId", $zip->getContent());

        // Copiar um envelope concluído leva o documento original dele; antes da conclusão, o ODSign não libera o arquivo.
        $this->create($o['client'], $this->envelopePayload(['documents' => ["odsign:$id"]]))->assertCreated();
        $copied = $this->fake->last('POST', '/envelopes')['files'];
        $this->assertCount(1, $copied);
        $this->assertStringEndsWith('.pdf', $copied[0]['filename']);
        $pending = $this->create($o['client'], $this->envelopePayload())->assertCreated()->json('id');
        $this->create($o['client'], $this->envelopePayload(['documents' => ["odsign:$pending"]]))->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'documents.0');

        // Exportar CSV: a lista filtrada, com o assunto e o estado como no app.
        $csv = $o['client']->get('/odsign/envelopes/export?period=all&folder=completed')->assertOk()->assertHeader('Content-Type', 'text/csv; charset=utf-8');
        $this->assertStringContainsString('Assunto;Estado;Destinatários', $csv->getContent());
        $this->assertStringContainsString('Concluído', $csv->getContent());
        $this->assertStringNotContainsString('Em curso', $csv->getContent());
        $o['client']->post("/odsign/envelopes/$id/void", ['reason' => 'Valores revisados.'])->assertStatus(422)->assertJsonPath('error.message', 'Só é possível anular envelopes em curso.');

        $other = $this->create($o['client'], $this->envelopePayload())->assertCreated()->json('id');
        $o['client']->post("/odsign/envelopes/$other/void", ['reason' => ''])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'reason');
        $o['client']->post("/odsign/envelopes/$other/void", ['reason' => 'Valores revisados; um novo contrato será enviado.'])->assertOk()
            ->assertJsonPath('status', 'voided')->assertJsonPath('voidReason', 'Valores revisados; um novo contrato será enviado.')->assertJsonPath('actions.resend', false);

        // Excluir, só no Orvya (a API do ODSign não exclui): em curso, só anulando antes; o anulado sai das listas e dos
        // contadores, e a conferência com o ODSign não traz de volta. Os demais casos estão no teste da exclusão.
        $o['client']->del("/odsign/envelopes/$pending")->assertStatus(422)->assertJsonPath('error.code', 'ODSIGN_DELETE_IN_PROGRESS');
        $before = $o['client']->get('/odsign/envelopes/counts')->json('all');
        $o['client']->del("/odsign/envelopes/$other")->assertOk()->assertJsonPath('voided', false);
        $this->assertSame($before - 1, $o['client']->get('/odsign/envelopes/counts')->json('all'));
        $this->assertNotContains($other, array_column($o['client']->get('/odsign/envelopes?period=all')->json('items'), 'id'));
        $o['client']->post('/odsign/sync')->assertOk();
        $this->assertNotContains($other, array_column($o['client']->get('/odsign/envelopes?period=all')->json('items'), 'id'));
        $this->assertTrue(AuditLog::admin()->where('action', 'odsign.envelope.delete')->where('entityId', $other)->exists());
    }

    public function test_exclui_como_o_eliminar_do_odsign_anula_antes_o_envelope_em_curso_e_restaura_pela_pasta_excluidos(): void
    {
        $o = $this->connected();
        $tenantId = $o['tenant']->id;
        $ids = fn (string $query = 'period=all') => array_column($o['client']->get("/odsign/envelopes?$query")->assertOk()->json('items'), 'id');
        $url = $o['tenant']->id;
        $now = static fn (int $plus = 0) => gmdate('Y-m-d\TH:i:s+00:00', time() + $plus);

        // Na pasta Excluídos, o período é o da exclusão: o envelope antigo excluído agora entra nos últimos 6 meses.
        $old = $this->fake->seed(['subject' => 'Antigo '.self::uid(), 'status' => 'expired', 'status_label' => 'Expirado', 'updated_at' => $now(-400 * 86400)]);
        $o['client']->post('/odsign/sync')->assertOk()->assertJsonPath('imported', 1);
        $oldId = OdsignEnvelope::admin()->where('tenantId', $tenantId)->where('odsignId', $old['id'])->value('id');
        $this->assertNotContains($oldId, $ids('folder=all'));
        $o['client']->del("/odsign/envelopes/$oldId")->assertOk();
        $this->assertSame([$oldId], $ids('folder=deleted'));

        // Rascunho: sai direto, sem chamar o ODSign (lá ele continua em Rascunhos), e vai para a pasta Excluídos.
        $draft = $this->create($o['client'], $this->envelopePayload(['send' => false]))->assertCreated()->assertJsonPath('status', 'created')->assertJsonPath('actions.delete', true);
        $draftId = $draft->json('id');
        $calls = count($this->fake->requests);
        $o['client']->del("/odsign/envelopes/$draftId")->assertOk()->assertJson(['ok' => true, 'voided' => false, 'notice' => null]);
        $this->assertCount($calls, $this->fake->requests);
        $this->assertNotContains($draftId, $ids());
        $o['client']->get('/odsign/envelopes?folder=deleted')->assertOk()->assertJsonPath('total', 2)->assertJsonPath('items.0.id', $draftId)
            ->assertJsonPath('items.0.deletedBy.id', $o['user']->id)->assertJsonPath('items.0.deletedBy.name', $o['user']->name);
        $o['client']->get('/odsign/envelopes/counts')->assertOk()->assertJson(['all' => 0, 'drafts' => 0, 'deleted' => 2]);
        // Os detalhes, com Restaurar, continuam abertos; as ações que mudam o envelope, não.
        $detail = $o['client']->get("/odsign/envelopes/$draftId")->assertOk()->assertJsonPath('actions.restore', true)->assertJsonPath('actions.send', false)->assertJsonPath('actions.delete', false);
        $this->assertNotNull($detail->json('deletedAt'));
        $o['client']->post("/odsign/envelopes/$draftId/send")->assertNotFound();
        $o['client']->del("/odsign/envelopes/$draftId")->assertNotFound();
        // A conferência não traz de volta enquanto nada muda no ODSign.
        $o['client']->post('/odsign/sync')->assertOk();
        $this->assertNotContains($draftId, $ids());

        // Restaurar (também o Desfazer do aviso): volta para as pastas; repetir não muda nada.
        $o['client']->post("/odsign/envelopes/$draftId/restore")->assertOk()->assertJsonPath('deletedAt', null)->assertJsonPath('actions.send', true);
        $o['client']->post("/odsign/envelopes/$draftId/restore")->assertOk();
        $this->assertContains($draftId, $ids());
        $o['client']->get('/odsign/envelopes/counts')->assertOk()->assertJson(['drafts' => 1, 'deleted' => 1]);
        $this->assertSame(1, AuditLog::admin()->where('action', 'odsign.envelope.restore')->where('entityId', $draftId)->count());

        // Em curso: sem o motivo, recusa; "Anular e excluir" anula no ODSign antes de tirar do Orvya.
        $sent = $this->create($o['client'], $this->envelopePayload())->assertCreated();
        [$sentId, $sentOdsign] = [$sent->json('id'), $sent->json('odsignId')];
        $o['client']->del("/odsign/envelopes/$sentId")->assertStatus(422)->assertJsonPath('error.code', 'ODSIGN_DELETE_IN_PROGRESS');
        $o['client']->del("/odsign/envelopes/$sentId", ['reason' => '  '])->assertStatus(422)->assertJsonPath('error.code', 'ODSIGN_DELETE_IN_PROGRESS');
        $o['client']->del("/odsign/envelopes/$sentId", ['reason' => str_repeat('a', 201)])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'reason');
        $this->assertSame('sent', $this->fake->envelopes[$sentOdsign]['status']);
        $o['client']->del("/odsign/envelopes/$sentId", ['reason' => 'Valores revisados.'])->assertOk()->assertJson(['voided' => true, 'notice' => null]);
        $this->assertSame('voided', $this->fake->envelopes[$sentOdsign]['status']);
        $this->assertSame('Valores revisados.', $this->fake->last('POST', "/envelopes/$sentOdsign/void")['fields']['reason']);
        $this->assertContains($sentId, $ids('folder=deleted'));
        $this->assertSame('voided', OdsignEnvelope::admin()->findOrFail($sentId)->status);
        // O webhook da anulação chega depois: não avisa ninguém nem traz o envelope de volta.
        $this->webhook($url, ['event' => 'envelope.voided', 'sent_at' => $now(), 'envelope' => ['id' => $sentOdsign, 'status' => 'voided'], 'recipient' => null])->assertOk();
        $this->processLast($tenantId, 'envelope.voided');
        $this->assertNotNull(OdsignEnvelope::admin()->findOrFail($sentId)->deletedAt);
        $this->assertSame(0, Alert::admin()->where('tenantId', $tenantId)->where('link', "/app/odsign/envelopes/$sentId")->count());

        // Concluído, com aviso ainda não visto: sai do Orvya e os avisos dele contam como lidos para todos.
        $colleague = $this->addMember($tenantId, 'AUTONOMOUS_LAWYER');
        $done = $this->fake->seed(['subject' => 'Acordo '.self::uid()]);
        $o['client']->post('/odsign/sync')->assertOk();
        $doneId = OdsignEnvelope::admin()->where('tenantId', $tenantId)->where('odsignId', $done['id'])->value('id');
        $this->fake->complete($done['id']);
        $this->webhook($url, ['event' => 'envelope.completed', 'sent_at' => $now(), 'envelope' => ['id' => $done['id'], 'status' => 'completed'], 'recipient' => null])->assertOk();
        $this->processLast($tenantId, 'envelope.completed');
        $colleague['client']->get('/odsign/envelopes/counts')->assertOk()->assertJsonPath('unseen', 1);
        $colleague['client']->del("/odsign/envelopes/$doneId")->assertOk();
        $colleague['client']->get('/odsign/envelopes/counts')->assertOk()->assertJsonPath('unseen', 0);
        $o['client']->get('/odsign/envelopes/counts')->assertOk()->assertJsonPath('unseen', 0);
        $this->assertSame($colleague['user']->id, OdsignEnvelope::admin()->findOrFail($doneId)->deletedById);
        // Downloads e histórico do envelope excluído continuam, como os do envelope eliminado no ODSign.
        $o['client']->get("/odsign/envelopes/$doneId/documents/signed")->assertOk()->assertHeader('Content-Type', 'application/pdf');
        $o['client']->get("/odsign/envelopes/$doneId/events")->assertOk()->assertJsonCount(2, 'items');

        // Rascunho excluído e depois enviado pelo app do ODSign: volta para as pastas, porque alguém voltou a usá-lo.
        $o['client']->del("/odsign/envelopes/$draftId")->assertOk();
        $draftOdsign = $draft->json('odsignId');
        $this->fake->envelopes[$draftOdsign] = array_replace($this->fake->envelopes[$draftOdsign], ['status' => 'sent', 'status_label' => 'Em curso', 'sent_at' => $now(60), 'updated_at' => $now(60)]);
        $o['client']->post('/odsign/sync')->assertOk();
        $this->assertContains($draftId, $ids());
        $this->assertSame('sent', OdsignEnvelope::admin()->findOrFail($draftId)->status);

        // Fora da conta conectada (eliminado no ODSign ou de outra conta): os detalhes avisam e a cópia sai só do Orvya.
        $gone = $this->create($o['client'], $this->envelopePayload())->assertCreated();
        unset($this->fake->envelopes[$gone->json('odsignId')]);
        $o['client']->get('/odsign/envelopes/'.$gone->json('id'))->assertOk()->assertJsonPath('stale', true)->assertJsonPath('missing', true);
        $o['client']->del('/odsign/envelopes/'.$gone->json('id'), ['reason' => 'Envelope de outra conta.'])->assertOk()->assertJsonPath('voided', false)
            ->assertJsonPath('notice', 'O envelope não foi encontrado na conta ODSign conectada e saiu só do Orvya, sem ser anulado.');
        $this->assertContains($gone->json('id'), $ids('folder=deleted'));
    }

    public function test_vincula_contato_e_processo_e_arquiva_o_pdf_assinado_nos_documentos(): void
    {
        $o = $this->connected();
        $contact = $this->contact($o['tenant']->id);
        $matterId = Matter::admin()->create(['tenantId' => $o['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'Ação de cobrança '.self::uid(), 'responsibleId' => $o['user']->id, 'createdById' => $o['user']->id])->id;
        $res = $this->create($o['client'], $this->envelopePayload())->assertCreated();
        $id = $res->json('id');
        $o['client']->patch("/odsign/envelopes/$id", ['contactId' => 'inexistente'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'contactId');
        $o['client']->patch("/odsign/envelopes/$id", ['contactId' => $contact->id, 'matterId' => $matterId])->assertOk()
            ->assertJsonPath('contact.id', $contact->id)->assertJsonPath('matter.id', $matterId);
        $o['client']->get('/odsign/envelopes?contactId='.$contact->id)->assertOk()->assertJsonPath('total', 1);
        $o['client']->get('/odsign/envelopes?matterId='.$matterId)->assertOk()->assertJsonPath('total', 1);
        $this->assertNull(OdsignEnvelope::admin()->findOrFail($id)->signedDocumentId);

        // Concluído: o PDF assinado vai sozinho para os documentos, sem opção de desligar nem de salvar à mão.
        $this->fake->complete($res->json('odsignId'));
        $o['client']->get("/odsign/envelopes/$id")->assertOk()->assertJsonPath('status', 'completed');
        $doc = Document::admin()->findOrFail(OdsignEnvelope::admin()->findOrFail($id)->signedDocumentId);
        $this->assertSame([$contact->id, $matterId, 'FILE', 'application/pdf'], [$doc->contactId, $doc->matterId, $doc->kind, $doc->mimeType]);
        $this->assertStringStartsWith('Assinado: Contrato', $doc->description);
        $o['client']->get('/documents/'.$doc->id)->assertOk();
        // Abrir de novo não grava outra cópia.
        $o['client']->get("/odsign/envelopes/$id")->assertOk();
        $this->assertSame($doc->id, OdsignEnvelope::admin()->findOrFail($id)->signedDocumentId);
        $this->assertSame(1, Document::admin()->where('tenantId', $o['tenant']->id)->where('description', $doc->description)->count());
        $o['client']->patch("/odsign/envelopes/$id", ['contactId' => null])->assertOk()->assertJsonPath('contact', null);
    }

    public function test_documento_do_orvya_vai_como_arquivo_do_envelope(): void
    {
        $o = $this->connected();
        $docId = $o['client']->upload('/documents', 'files', "%PDF-1.7\nprocuracao\n%%EOF", 'procuracao.pdf', ['description' => 'Procuração'])->assertCreated()->json('0.id');
        $payload = $this->envelopePayload(['documents' => ['document:'.$docId]]);
        $o['client']->post('/odsign/envelopes', [])->assertStatus(422);
        $res = $o['client']->upload('/odsign/envelopes', 'other', 'x', 'x.pdf', ['payload' => json_encode($payload)]);
        $res->assertStatus(400);
        $this->create($o['client'], ['documents' => ['document:'.$docId, 'upload:0']] + $payload)->assertCreated();
        $files = $this->fake->last('POST', '/envelopes')['files'];
        $this->assertSame(['procuracao.pdf', 'contrato.pdf'], array_column($files, 'filename'));
        $intruder = $this->createTenantWithOwner();
        $this->connect($intruder);
        $this->create($intruder['client'], ['documents' => ['document:'.$docId]] + $payload)->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'documents.0');
    }

    public function test_documento_do_orvya_diz_se_ja_tem_assinatura_digital(): void
    {
        $o = $this->connected();
        $document = static fn (string $body, string $name) => $o['client']->upload('/documents', 'files', $body, $name, ['description' => $name])->assertCreated()->json('0.id');
        $signed = $document("%PDF-1.7\n<< /Type /Sig /ByteRange [0 840 960 240] >>\n%%EOF", 'assinado.pdf');
        // O campo ainda por assinar não conta.
        $blank = $document("%PDF-1.7\n<< /FT /Sig /T (Assinatura) >>\n%%EOF", 'em-branco.pdf');
        $o['client']->get("/odsign/documents/$signed/signature")->assertOk()->assertExactJson(['digitallySigned' => true]);
        $o['client']->get("/odsign/documents/$blank/signature")->assertOk()->assertExactJson(['digitallySigned' => false]);
        $this->createTenantWithOwner()['client']->get("/odsign/documents/$signed/signature")->assertStatus(404);
        // É só um aviso: o envelope segue com o arquivo como veio.
        $this->create($o['client'], $this->envelopePayload(['documents' => ["document:$signed"]]))->assertCreated();
        $this->assertSame(['assinado.pdf'], array_column($this->fake->last('POST', '/envelopes')['files'], 'filename'));
    }

    public function test_webhook_confere_token_e_assinatura_e_processa_o_evento(): void
    {
        $o = $this->connected();
        $contact = $this->contact($o['tenant']->id);
        $res = $this->create($o['client'], $this->envelopePayload(['contactId' => $contact->id]))->assertCreated();
        $id = $res->json('id');
        $odsignId = $res->json('odsignId');
        $url = $o['tenant']->id;
        $sample = ['event' => 'recipient.delivered', 'sent_at' => gmdate('Y-m-d\TH:i:s+00:00'), 'envelope' => ['id' => $odsignId, 'status' => 'delivered'], 'recipient' => null];

        // Assinatura com o segredo dos eventos do aplicativo (não há mais token na URL).
        $this->webhook($url, $sample, 'whsec_outroSegredo')->assertStatus(401)->assertJsonPath('error.code', 'WEBHOOK_SIGNATURE_INVALID');
        $this->webhook($url, $sample, null)->assertStatus(401)->assertJsonPath('error.code', 'WEBHOOK_SIGNATURE_INVALID');
        $this->webhook($url, $sample)->assertOk()->assertJsonPath('received', true);
        $this->assertSame('recipient.delivered', OdsignConnection::admin()->where('tenantId', $o['tenant']->id)->value('lastWebhookEvent'));
        // A fixture real do ODSign, de uma conexão que este Orvya não conhece: 2xx com ignored, para o ODSign não repetir.
        $this->rawEvent(OdsignFake::event('event-envelope-completed'))->assertOk()->assertJsonPath('ignored', true);

        $this->fake->complete($odsignId);
        $event = ['event' => 'envelope.completed', 'sent_at' => gmdate('Y-m-d\TH:i:s+00:00'), 'envelope' => [
            'id' => $odsignId, 'subject' => 'Contrato de prestação', 'status' => 'completed', 'sent_at' => gmdate('Y-m-d\TH:i:s+00:00'),
            'completed_at' => gmdate('Y-m-d\TH:i:s+00:00'), 'final_sha256' => $this->fake->envelopes[$odsignId]['final_sha256'],
        ], 'recipient' => null];
        $this->webhook($url, $event)->assertOk()->assertJsonPath('received', true);
        $this->webhook($url, $event)->assertOk()->assertJsonPath('duplicate', true);
        // A recepção grava o estado em curso; o final fica para o processamento em fila, que avisa e arquiva junto.
        $this->assertSame('delivered', OdsignEnvelope::admin()->findOrFail($id)->status);
        $evt = WebhookEvent::admin()->where('provider', 'ODSIGN')->where('tenantId', $o['tenant']->id)->where('eventType', 'envelope.completed')->firstOrFail();
        $this->assertSame('PROCESSED', app(OdsignWebhooksService::class)->process($evt->id));
        $this->assertSame('PROCESSED', WebhookEvent::admin()->findOrFail($evt->id)->status);
        $this->assertSame('SKIPPED', app(OdsignWebhooksService::class)->process($evt->id));

        // Concluído com contato vinculado: o PDF assinado vai para os documentos do contato e quem criou é avisado.
        $envelope = OdsignEnvelope::admin()->findOrFail($id);
        $this->assertNotNull($envelope->signedDocumentId);
        $this->assertSame($contact->id, Document::admin()->findOrFail($envelope->signedDocumentId)->contactId);
        $alert = Alert::admin()->where('tenantId', $o['tenant']->id)->where('userId', $o['user']->id)->where('link', "/app/odsign/envelopes/$id")->firstOrFail();
        $this->assertStringStartsWith('Envelope concluído:', $alert->title);
        $this->assertStringContainsString('documentos do Orvya', (string) $alert->body);

        // Envelope criado direto no ODSign chega pelo webhook e entra no espelho.
        $outside = $this->fake->seed(['subject' => 'Criado no app do ODSign']);
        $this->webhook($url, ['event' => 'recipient.sent', 'sent_at' => gmdate('Y-m-d\TH:i:s+00:00'), 'envelope' => ['id' => $outside['id'], 'status' => 'sent'], 'recipient' => ['id' => 1, 'name' => 'Maria', 'status' => 'sent', 'routing_order' => 1]])->assertOk();
        $evt = WebhookEvent::admin()->where('provider', 'ODSIGN')->where('tenantId', $o['tenant']->id)->where('eventType', 'recipient.sent')->firstOrFail();
        app(OdsignWebhooksService::class)->process($evt->id);
        $this->assertSame('ODSIGN', OdsignEnvelope::admin()->where('tenantId', $o['tenant']->id)->where('odsignId', $outside['id'])->value('origin'));
    }

    /** Processa o último webhook recebido com o evento, como o job da fila faria. */
    private function processLast(string $tenantId, string $event): void
    {
        $evt = WebhookEvent::admin()->where('provider', 'ODSIGN')->where('tenantId', $tenantId)->where('eventType', $event)->orderByDesc('receivedAt')->firstOrFail();
        $this->assertSame('PROCESSED', app(OdsignWebhooksService::class)->process($evt->id));
    }

    public function test_avisa_todo_o_escritorio_uma_vez_e_conta_os_nao_vistos_ate_abrir_o_envelope(): void
    {
        $o = $this->connected();
        $tenantId = $o['tenant']->id;
        $colleague = $this->addMember($tenantId, 'AUTONOMOUS_LAWYER');
        $optedOut = $this->addMember($tenantId, 'COLLABORATOR');
        $optedOut['client']->put('/me/preferences', ['notificationPrefs' => ['inApp' => ['odsign' => false]]])->assertOk();
        $url = $o['tenant']->id;
        $now = static fn () => gmdate('Y-m-d\TH:i:s+00:00');
        $users = fn (string $id) => Alert::admin()->where('tenantId', $tenantId)->where('link', "/app/odsign/envelopes/$id")->orderBy('userId')->pluck('userId')->all();
        $everyone = collect([$o['user']->id, $colleague['user']->id])->sort()->values()->all();

        // Criado direto no app do ODSign (sem autor no Orvya): a importação não avisa.
        $outside = $this->fake->seed(['subject' => 'Criado no app '.self::uid()]);
        $o['client']->post('/odsign/sync')->assertOk()->assertJsonPath('imported', 1);
        $id = OdsignEnvelope::admin()->where('tenantId', $tenantId)->where('odsignId', $outside['id'])->value('id');
        $this->assertSame([], $users($id));

        // Concluído: todos os usuários ativos são avisados (menos quem desligou), uma vez, mesmo com a conferência repetindo.
        $this->fake->complete($outside['id']);
        $this->webhook($url, ['event' => 'envelope.completed', 'sent_at' => $now(), 'envelope' => ['id' => $outside['id'], 'status' => 'completed', 'completed_at' => $now()], 'recipient' => null])->assertOk();
        $this->processLast($tenantId, 'envelope.completed');
        $o['client']->post('/odsign/sync')->assertOk();
        $this->assertSame($everyone, $users($id));
        $this->assertStringStartsWith('Envelope concluído: Criado no app', Alert::admin()->where('userId', $colleague['user']->id)->where('link', "/app/odsign/envelopes/$id")->value('title'));

        // Contador do menu: não vistos de cada pessoa, até ela abrir o envelope.
        $colleague['client']->get('/odsign/envelopes/counts')->assertOk()->assertJsonPath('unseen', 1);
        $colleague['client']->get("/odsign/envelopes/$id")->assertOk();
        $colleague['client']->get('/odsign/envelopes/counts')->assertOk()->assertJsonPath('unseen', 0);
        $o['client']->get('/odsign/envelopes/counts')->assertOk()->assertJsonPath('unseen', 1);

        // Anulado pelo webhook, com o motivo no aviso.
        $created = $this->create($o['client'], $this->envelopePayload())->assertCreated();
        $voided = $created->json('id');
        $this->fake->envelopes[$created->json('odsignId')] = array_replace($this->fake->envelopes[$created->json('odsignId')], ['status' => 'voided', 'status_label' => 'Anulado', 'void_reason' => 'Documento errado', 'voided_at' => $now(), 'updated_at' => $now()]);
        $this->webhook($url, ['event' => 'envelope.voided', 'sent_at' => $now(), 'envelope' => ['id' => $created->json('odsignId'), 'status' => 'voided'], 'recipient' => null])->assertOk();
        $this->processLast($tenantId, 'envelope.voided');
        $this->assertSame($everyone, $users($voided));
        $this->assertSame('Motivo da anulação: Documento errado', Alert::admin()->where('userId', $colleague['user']->id)->where('link', "/app/odsign/envelopes/$voided")->value('body'));

        // Expirado sem webhook: a conferência periódica vê a mudança e avisa.
        $expiring = $this->fake->seed(['subject' => 'Prazo '.self::uid()]);
        $o['client']->post('/odsign/sync')->assertOk();
        $expired = OdsignEnvelope::admin()->where('tenantId', $tenantId)->where('odsignId', $expiring['id'])->value('id');
        $this->fake->envelopes[$expiring['id']] = array_replace($this->fake->envelopes[$expiring['id']], ['status' => 'expired', 'status_label' => 'Expirado', 'updated_at' => $now()]);
        $o['client']->post('/odsign/sync')->assertOk();
        $this->assertSame($everyone, $users($expired));
        $colleague['client']->get('/odsign/envelopes/counts')->assertOk()->assertJsonPath('unseen', 2);
        $this->assertSame(0, Alert::admin()->where('userId', $optedOut['user']->id)->count());
    }

    public function test_eventos_da_conexao_revogada_mudanca_de_plano_e_segredo_ausente(): void
    {
        $o = $this->connected();
        $row = $this->row($o['tenant']);
        // account.plan_changed: relê a conta (o plano novo aparece na situação).
        $this->fake->account = 'account-starter';
        Queue::fake();
        $this->webhook($o['tenant']->id, OdsignFake::fixture('event-account-plan-changed')['body'])->assertOk()->assertJsonPath('received', true);
        $job = null;
        Queue::assertPushed(HandlerJob::class, function (HandlerJob $j) use (&$job) {
            return $j->jobName === 'odsign.account.refresh' && ($job = $j);
        });
        app(JobsService::class)->execute($job->jobId, $job->jobName, $job->data, 0, 3, []);
        $this->assertSame('Starter', $this->row($o['tenant'])->plan['plan']['name']);

        // connection.revoked: desconectada pelo ODSign, tokens apagados e aviso aos administradores.
        $event = OdsignFake::event('event-connection-revoked', ['connection' => ['id' => (int) $row->odsignConnectionId]]);
        $this->rawEvent($event)->assertOk()->assertJsonPath('received', true);
        $row = $this->row($o['tenant']);
        $this->assertSame(['REVOKED', null, null], [$row->status, $row->refreshTokenEnc, $row->odsignConnectionId]);
        $this->assertTrue(Alert::admin()->where('tenantId', $o['tenant']->id)->where('title', 'A conexão com o ODSign foi desfeita no ODSign')->exists());
        $o['client']->get('/odsign/connection')->assertOk()->assertJsonPath('connected', false)->assertJsonPath('statusLabel', 'Desconectada pelo ODSign');
        // O mesmo evento de novo (ou de qualquer conexão desconhecida): ignorado.
        $this->rawEvent($event)->assertOk()->assertJsonPath('ignored', true);

        // Sem o segredo dos eventos configurado, nada é aceito.
        $this->clearPlatformSetting();
        config(['orvya.odsign.oauth.events_secret' => null, 'orvya.odsign.oauth.client_id' => null, 'orvya.odsign.oauth.client_secret' => null]);
        $this->rawEvent($event)->assertStatus(503)->assertJsonPath('error.code', 'WEBHOOK_SECRET_MISSING');
    }

    public function test_isolamento_entre_escritorios_permissoes_e_funcionalidade_desligada(): void
    {
        $o = $this->connected();
        $id = $this->create($o['client'], $this->envelopePayload())->assertCreated()->json('id');
        $other = $this->connected();
        $other['client']->get("/odsign/envelopes/$id")->assertStatus(404);
        $other['client']->post("/odsign/envelopes/$id/resend")->assertStatus(404);
        $other['client']->del("/odsign/envelopes/$id", ['reason' => 'Outro escritório.'])->assertStatus(404);
        $other['client']->post("/odsign/envelopes/$id/restore")->assertStatus(404);
        $other['client']->get('/odsign/envelopes')->assertOk()->assertJsonPath('total', 0);

        // Colaborador usa o módulo (envia e acompanha), mas não mexe na conexão.
        $collaborator = $this->addMember($o['tenant']->id, 'COLLABORATOR');
        $collaborator['client']->get("/odsign/envelopes/$id")->assertOk();
        $this->create($collaborator['client'], $this->envelopePayload())->assertCreated();
        $collaborator['client']->post('/odsign/connection/test')->assertStatus(403);
        $collaborator['client']->get('/odsign/envelopes?sender=mine')->assertOk()->assertJsonPath('total', 1);

        $this->setPlanFunctions($o['tenant']->id, ['odsign' => false]);
        $o['client']->get('/odsign/envelopes')->assertStatus(403)->assertJsonPath('error.code', 'FEATURE_DISABLED');
        $o['client']->get('/auth/me')->assertOk()->assertJsonPath('features.odsign', false);
        $other['client']->get('/auth/me')->assertOk()->assertJsonPath('features.odsign', true);
    }

    public function test_sem_conexao_responde_409_e_detalhe_fica_disponivel_da_ultima_sincronizacao(): void
    {
        $o = $this->createTenantWithOwner();
        $this->create($o['client'], $this->envelopePayload())->assertStatus(409)->assertJsonPath('error.code', 'ODSIGN_NOT_CONNECTED');
        $this->connect($o);
        $id = $this->create($o['client'], $this->envelopePayload())->assertCreated()->json('id');
        $o['client']->del('/odsign/connection')->assertOk();
        $o['client']->get("/odsign/envelopes/$id")->assertOk()->assertJsonPath('stale', true)->assertJsonPath('actions.resend', false)->assertJsonPath('actions.delete', false);
        $o['client']->post("/odsign/envelopes/$id/resend")->assertStatus(409);
        // Em curso, excluir anula antes no ODSign: sem a conta, não sai do Orvya.
        $o['client']->del("/odsign/envelopes/$id", ['reason' => 'Valores revisados.'])->assertStatus(409);
        $this->assertNull(OdsignEnvelope::admin()->findOrFail($id)->deletedAt);
    }

    public function test_papel_rubrica_e_documentos_pedidos_seguem_para_o_odsign_e_voltam_no_detalhe(): void
    {
        $o = $this->connected();
        $signer = ['type' => 'signer', 'channel' => 'email', 'authMethods' => ['link']];
        $payload = $this->envelopePayload(['recipients' => [
            ['name' => 'Maria Souza', 'email' => 'maria@exemplo.com.br', 'signAs' => ['contractor', 'surety'], 'initials' => true, 'attachmentRequests' => [
                ['name' => 'RG ou CNH', 'help' => 'Frente e verso', 'required' => true], ['name' => 'Comprovante de residência', 'required' => false],
            ]] + $signer,
            ['name' => 'Pedro Lima', 'email' => 'pedro@exemplo.com.br', 'signAs' => ['witness']] + $signer,
            ['name' => 'Ana Prado', 'email' => 'ana@exemplo.com.br', 'signAs' => ['other'], 'signAsLabel' => 'Inventariante'] + $signer,
        ]]);
        $res = $this->create($o['client'], $payload)->assertCreated();
        $f = $this->fake->last('POST', '/envelopes')['fields'];
        $this->assertSame(['contractor', 'surety', '1'], [$f['recipients[0][sign_as][]'], $f['recipients[0][sign_as][]#1'], $f['recipients[0][initials]']]);
        $this->assertSame(['RG ou CNH', 'Frente e verso', '1', 'Comprovante de residência', '0'], [
            $f['recipients[0][attachment_requests][0][name]'], $f['recipients[0][attachment_requests][0][help]'], $f['recipients[0][attachment_requests][0][required]'],
            $f['recipients[0][attachment_requests][1][name]'], $f['recipients[0][attachment_requests][1][required]'],
        ]);
        // Testemunha sempre informa o CPF; "Outro" leva o nome do papel.
        $this->assertSame(['witness', '1'], [$f['recipients[1][sign_as][]'], $f['recipients[1][require_tax_id]']]);
        $this->assertSame(['other', 'Inventariante'], [$f['recipients[2][sign_as][]'], $f['recipients[2][sign_as_label]']]);
        $this->assertArrayNotHasKey('recipients[1][initials]', $f);
        $o['client']->get('/odsign/envelopes/'.$res->json('id'))->assertOk()
            ->assertJsonPath('recipients.0.signAs', ['contractor', 'surety'])->assertJsonPath('recipients.0.initials', true)
            ->assertJsonPath('recipients.0.attachmentRequests.1.name', 'Comprovante de residência')->assertJsonPath('recipients.0.attachmentRequests.1.required', false)
            ->assertJsonPath('recipients.2.signAsLabel', 'Inventariante');

        // As regras da tela Preparar do ODSign, conferidas antes de chamar.
        $before = count($this->fake->requests);
        foreach ([
            ['recipients.0.signAs', ['signAs' => ['party', 'surety', 'seller', 'buyer']]],
            ['recipients.0.signAs', ['signAs' => ['approve', 'party']]],
            ['recipients.0.signAsLabel', ['signAs' => ['other']]],
            ['recipients.0.attachmentRequests', ['attachmentRequests' => [['name' => 'RG'], ['name' => 'rg']]]],
            ['recipients.0.attachmentRequests', ['attachmentRequests' => array_fill(0, 11, ['name' => 'Documento'])]],
            ['recipients.0.attachmentRequests.0.name', ['attachmentRequests' => [['name' => ' ']]]],
        ] as [$path, $extra]) {
            $res = $this->create($o['client'], $this->envelopePayload(['recipients' => [['name' => 'Maria', 'email' => 'maria@exemplo.com.br'] + $extra + $signer]]))->assertStatus(422);
            $this->assertContains($path, array_column($res->json('error.details.fieldErrors'), 'path'), json_encode($extra));
        }
        $this->assertCount($before, $this->fake->requests, 'nada chega ao ODSign');
    }

    public function test_super_admin_configura_o_aplicativo_do_odsign_sem_expor_segredos(): void
    {
        $this->clearPlatformSetting();
        config(['orvya.odsign.oauth.client_id' => null, 'orvya.odsign.oauth.client_secret' => null, 'orvya.odsign.oauth.events_secret' => null]);
        $sa = $this->createSuperAdmin();
        $o = $this->createTenantWithOwner();
        $o['client']->get('/odsign/connection')->assertOk()->assertJsonPath('oauthAvailable', false);
        $sa['client']->put('/superadmin/integrations/odsign', ['enabled' => true, 'clientId' => OdsignFake::CLIENT_ID, 'clientSecret' => 'odcs_SegredoErrado0000000000000000000000'])->assertStatus(422)
            ->assertJsonPath('error.details.fieldErrors.0.path', 'clientSecret');
        $view = $sa['client']->put('/superadmin/integrations/odsign', ['enabled' => true, 'clientId' => OdsignFake::CLIENT_ID, 'clientSecret' => OdsignFake::CLIENT_SECRET, 'eventsSecret' => OdsignFake::EVENTS_SECRET])->assertOk()
            ->assertJsonPath('source', 'db')->assertJsonPath('active', true)->assertJsonPath('redirectUri', OdsignPlatform::redirectUri())->assertJsonPath('eventsUrl', OdsignPlatform::eventsUrl());
        $this->assertStringNotContainsString(OdsignFake::CLIENT_SECRET, $view->getContent());
        $this->assertStringNotContainsString(OdsignFake::EVENTS_SECRET, $view->getContent());
        $sa['client']->post('/superadmin/integrations/odsign/test')->assertOk()->assertJsonPath('ok', true);
        $o['client']->get('/odsign/connection')->assertOk()->assertJsonPath('oauthAvailable', true);
        $this->assertSame('conectado', self::outcome($this->connect($o)));
        $item = collect($sa['client']->get('/superadmin/integrations/overview')->assertOk()->json('items'))->firstWhere('key', 'odsign');
        $this->assertSame('Painel', $item['sourceLabel']);
        $this->assertMatchesRegularExpression('/^\d+ escritórios? conectados?/u', (string) $item['detail']);
        // A variável do servidor vale mais que o painel.
        config(['orvya.odsign.oauth.client_id' => OdsignFake::CLIENT_ID, 'orvya.odsign.oauth.client_secret' => OdsignFake::CLIENT_SECRET]);
        $sa['client']->put('/superadmin/integrations/odsign', ['enabled' => false, 'clientId' => OdsignFake::CLIENT_ID])->assertStatus(409)->assertJsonPath('error.code', 'SETTING_FROM_ENV');
        $this->clearPlatformSetting();
    }
}
