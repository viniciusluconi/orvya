<?php

namespace Tests\Feature;

use App\Core\Jobs\JobsService;
use App\Core\Services\InstallationStateService;
use App\Core\Services\MailService;
use App\Core\Services\RateLimitService;
use App\Core\Support\Crypto;
use App\Models\AuditLog;
use App\Models\GlobalSetting;
use App\Models\InstallationState;
use App\Models\Membership;
use App\Models\Session;
use App\Models\Subscription;
use App\Models\Tenant;
use App\Models\User;
use App\Models\UserPreference;
use App\Modules\Asaas\AsaasClient;
use App\Modules\Install\InstallService;
use Illuminate\Database\Events\QueryExecuted;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Http\Client\Factory;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Mockery;
use RuntimeException;
use Tests\TestCase;

/**
 * O assistente altera o estado global da instalação: tudo roda em uma transação da conexão administrativa,
 * revertida ao final, para não afetar outras execuções sobre o mesmo banco de testes.
 */
class InstallTest extends TestCase
{
    use DatabaseTransactions;

    protected $connectionsToTransact = ['admin'];

    private const TOKEN = 'token-de-instalacao-sintetico';

    protected function setUp(): void
    {
        parent::setUp();
        InstallationState::upsertOne(['id' => 1], [], [], 'admin');
        InstallationState::admin()->where('id', 1)->update(['completedAt' => null, 'firstSuperAdminId' => null, 'firstTenantId' => null, 'installTokenHash' => Crypto::sha256(self::TOKEN)]);
        app(RateLimitService::class)->reset('install:verify:127.0.0.1');
    }

    private function guest(): AcessoAgent
    {
        return AcessoAgent::guest($this);
    }

    private function liberado(): AcessoAgent
    {
        $guest = $this->guest();
        $guest->post('/install/verify-token', ['token' => self::TOKEN])->assertOk()->assertExactJson(['ok' => true]);

        return $guest;
    }

    /** @return array<string, mixed> */
    private function dados(array $overrides = []): array
    {
        $email = 'super-'.self::uid().'@teste.local';

        return $overrides + [
            'admin' => ['name' => 'Super Admin', 'email' => $email, 'password' => 'Senha-Instalacao-2026!', 'passwordConfirm' => 'Senha-Instalacao-2026!'],
            'tenant' => ['name' => 'Escritório da Instalação', 'document' => '11.222.333/0001-81', 'planCode' => 'INTERNO', 'cycle' => 'YEARLY', 'complimentary' => true],
            'membership' => ['canAccessFinancial' => true, 'canAccessHonoraries' => false],
            'settings' => ['appUrl' => 'https://orvya.exemplo.com.br', 'smtp' => ['skip' => true], 'asaas' => ['environment' => 'NONE']],
        ];
    }

    public function test_status_e_guarda_de_instalacao_pendente(): void
    {
        $this->guest()->get('/install/status')->assertOk()->assertExactJson(['completed' => false]);
        $this->guest()->get('/contacts')->assertStatus(503)->assertJsonPath('error.code', 'INSTALL_REQUIRED');
        // A tela /install precisa do token CSRF antes de a instalação existir.
        $this->guest()->get('/auth/csrf')->assertOk();
        $this->guest()->post('/auth/login', ['email' => 'a@b.co', 'password' => 'x'])->assertStatus(503);
    }

    public function test_cookie_vale_com_o_token_vigente_e_cai_quando_o_token_gira(): void
    {
        $g = $this->liberado();
        $cookie = $g->cookies[InstallService::INSTALL_COOKIE];
        $response = $g->get('/install/context');
        $response->assertOk();
        $this->assertEqualsCanonicalizing(['plans', 'appUrl', 'smtpFromEnv', 'asaasFromEnv'], array_keys($response->json()));
        $this->assertSame('http://localhost:5173', $response->json('appUrl'));
        $this->assertNotEmpty($response->json('plans'));

        InstallationState::admin()->where('id', 1)->update(['installTokenHash' => Crypto::sha256('outro-token')]);
        $g->get('/install/context')->assertStatus(401)->assertJsonPath('error.code', 'INSTALL_TOKEN_REQUIRED');
        $this->assertNotEmpty($cookie);
    }

    public function test_recusa_cookie_adulterado_e_prazo_vencido(): void
    {
        $g = $this->liberado();
        [, $signature] = explode('.', $g->cookies[InstallService::INSTALL_COOKIE]);
        $g->cookies[InstallService::INSTALL_COOKIE] = "9999999999999.$signature";
        $g->get('/install/context')->assertStatus(401);
        unset($g->cookies[InstallService::INSTALL_COOKIE]);
        $g->get('/install/context')->assertStatus(401);
        $past = (string) (time() - 10).'000';
        $sig = Crypto::hmac((string) config('orvya.session_secret'), $past.'.'.Crypto::sha256(self::TOKEN));
        $g->cookies[InstallService::INSTALL_COOKIE] = "$past.$sig";
        $g->get('/install/context')->assertStatus(401);
    }

    public function test_verificacao_do_token_atributos_do_cookie_e_limite(): void
    {
        $guest = $this->guest();
        $bad = $guest->post('/install/verify-token', ['token' => 'errado']);
        $bad->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'token');
        $this->assertStringContainsString('Token inválido', $bad->json('error.details.fieldErrors.0.message'));
        $guest->post('/install/verify-token', ['token' => ''])->assertStatus(422);
        $ok = $guest->post('/install/verify-token', ['token' => '  '.self::TOKEN.'  ']);
        $ok->assertOk();
        $cookie = collect($ok->headers->getCookies())->first(fn ($c) => $c->getName() === InstallService::INSTALL_COOKIE);
        $this->assertSame('/api/v1/install', $cookie->getPath());
        $this->assertTrue($cookie->isHttpOnly());
        $this->assertSame('strict', $cookie->getSameSite());
        for ($i = 0; $i < 3; $i++) {
            $guest->post('/install/verify-token', ['token' => 'errado-'.$i])->assertStatus(422);
        }
        $guest->post('/install/verify-token', ['token' => 'errado'])->assertStatus(429);
    }

    public function test_validacao_por_etapas(): void
    {
        $g = $this->liberado();
        $g->post('/install/validate', ['step' => 9, 'data' => []])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'step');
        $g->post('/install/validate', ['step' => 'x', 'data' => []])->assertStatus(422);
        $bad = $g->post('/install/validate', ['step' => 1, 'data' => ['name' => 'A', 'email' => 'x', 'password' => '123', 'passwordConfirm' => '456']]);
        $bad->assertStatus(422);
        $this->assertEqualsCanonicalizing(['name', 'email', 'password', 'passwordConfirm'], array_column($bad->json('error.details.fieldErrors'), 'path'));
        $existing = User::admin()->create(['email' => 'ja-'.self::uid().'@teste.local', 'name' => 'Existente', 'passwordHash' => 'x']);
        $g->post('/install/validate', ['step' => 1, 'data' => ['name' => 'Ana', 'email' => $existing->email, 'password' => 'Senha-2026!', 'passwordConfirm' => 'Senha-2026!']])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.message', 'E-mail já cadastrado.');
        $g->post('/install/validate', ['step' => 1, 'data' => ['name' => 'Ana', 'email' => 'nova-'.self::uid().'@teste.local', 'password' => 'Senha-2026!', 'passwordConfirm' => 'Senha-2026!']])->assertOk()->assertExactJson(['ok' => true]);
        // O gênero do usuário foi removido: o que a tela antiga ainda envie é descartado, mesmo com valor inválido.
        $g->post('/install/validate', ['step' => 1, 'data' => ['gender' => 'OUTRO', 'name' => 'Ana', 'email' => 'nova-'.self::uid().'@teste.local', 'password' => 'Senha-2026!', 'passwordConfirm' => 'Senha-2026!']])->assertOk()->assertExactJson(['ok' => true]);
        $g->post('/install/validate', ['step' => 2, 'data' => ['name' => 'Escritório', 'document' => '123', 'planCode' => 'INTERNO']])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'document');
        $g->post('/install/validate', ['step' => 2, 'data' => ['name' => 'Escritório', 'planCode' => 'NAO_EXISTE']])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'planCode');
        $g->post('/install/validate', ['step' => 2, 'data' => ['name' => 'Escritório', 'document' => '11.222.333/0001-81', 'planCode' => 'INTERNO']])->assertOk();
        $g->post('/install/validate', ['step' => 3, 'data' => []])->assertOk();
        $g->post('/install/validate', ['step' => 4, 'data' => ['appUrl' => 'http://exemplo.com', 'smtp' => ['skip' => true], 'asaas' => ['environment' => 'NONE']]])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.message', 'Use https (exceto localhost).');
        $g->post('/install/validate', ['step' => 4, 'data' => ['appUrl' => 'http://localhost:8088', 'smtp' => ['skip' => true], 'asaas' => ['environment' => 'NONE']]])->assertOk();
        $asaas = $g->post('/install/validate', ['step' => 4, 'data' => ['appUrl' => 'https://exemplo.com', 'smtp' => ['skip' => true], 'asaas' => ['environment' => 'SANDBOX']]]);
        $asaas->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'asaas.apiKey');
    }

    public function test_rotacao_apos_validar_o_cookie_impede_a_conclusao(): void
    {
        $g = $this->liberado();
        $body = $this->dados();
        $rotated = false;
        DB::connection('admin')->listen(static function (QueryExecuted $query) use (&$rotated, $body) {
            if (! $rotated && in_array($body['admin']['email'], $query->bindings, true)) {
                $rotated = true;
                InstallationState::admin()->whereKey(1)->update(['installTokenHash' => Crypto::sha256('novo-token')]);
            }
        });
        $g->post('/install/complete', $body)->assertStatus(401)->assertJsonPath('error.code', 'INSTALL_TOKEN_REQUIRED');
        $this->assertTrue($rotated);
        $this->assertNull(InstallationState::admin()->findOrFail(1)->completedAt);
        $this->assertFalse(User::admin()->where('email', $body['admin']['email'])->exists());
    }

    public function test_conclusao_cria_super_admin_escritorio_e_sessao(): void
    {
        $g = $this->liberado();
        $body = $this->dados();
        // A tela antiga ainda envia o gênero do usuário, que foi removido: a chave é descartada.
        $body['admin']['gender'] = 'FEMALE';
        $r = $g->post('/install/complete', $body);
        $r->assertStatus(201)->assertExactJson(['redirectTo' => '/superadmin']);
        $state = InstallationState::admin()->find(1);
        $this->assertNotNull($state->completedAt);
        $this->assertNull($state->installTokenHash);
        $user = User::admin()->where('email', $body['admin']['email'])->firstOrFail();
        $this->assertSame([$user->id, 'SUPER_ADMIN'], [$state->firstSuperAdminId, $user->platformRole]);
        $this->assertArrayNotHasKey('gender', $user->getAttributes());
        $this->assertSame(['CLIENTS', 'BILLING', 'PLATFORM', 'OPERATIONS'], $user->platformAreas);
        $this->assertNotNull($user->platformRoleGrantedAt);
        $this->assertStringStartsWith('$argon2id$', $user->passwordHash);
        $this->assertNotNull(UserPreference::admin()->find($user->id));
        $tenant = Tenant::admin()->findOrFail($state->firstTenantId);
        $this->assertSame(['Escritório da Instalação', '11222333000181', 'ACTIVE'], [$tenant->name, $tenant->document, $tenant->status]);
        $sub = Subscription::admin()->where('tenantId', $tenant->id)->firstOrFail();
        $this->assertSame(['YEARLY', 'ACTIVE', true], [$sub->cycle, $sub->status, $sub->isComplimentary]);
        $membership = Membership::admin()->where('tenantId', $tenant->id)->where('userId', $user->id)->firstOrFail();
        $this->assertFalse($membership->canAccessHonoraries);
        $this->assertSame('https://orvya.exemplo.com.br', GlobalSetting::admin()->find('app.url')->value);
        $this->assertArrayNotHasKey(InstallService::INSTALL_COOKIE, $g->cookies);
        $this->assertSame(Crypto::sha256($g->cookies['orvya_sid']), Session::admin()->where('userId', $user->id)->value('id'));
        $me = $g->get('/auth/me')->assertOk()->json();
        $this->assertTrue($me['user']['isPrimarySuperAdmin']);
        $this->assertSame(['CLIENTS', 'BILLING', 'PLATFORM', 'OPERATIONS'], $me['user']['platformAreas']);
        $this->assertSame($tenant->id, $me['tenant']['id']);
        $this->assertSame(1, AuditLog::admin()->where('action', 'install.complete')->where('actorId', $user->id)->count());
        // Não é possível concluir duas vezes.
        $g->cookies[InstallService::INSTALL_COOKIE] = 'x.y';
        $this->liberadoDepois($g);
        $this->assertTrue(app(InstallationStateService::class)->isCompleted());
    }

    private function liberadoDepois(AcessoAgent $g): void
    {
        $g->post('/install/verify-token', ['token' => self::TOKEN])->assertStatus(410)->assertJsonPath('error.code', 'INSTALL_ALREADY_COMPLETED');
    }

    public function test_conclusao_grava_smtp_e_asaas_cifrados(): void
    {
        $this->withoutSmtpEnv();
        $g = $this->liberado();
        $body = $this->dados(['settings' => [
            'appUrl' => 'https://orvya.exemplo.com.br',
            'smtp' => ['host' => 'smtp.exemplo.com', 'port' => 587, 'security' => 'STARTTLS', 'user' => 'orvya', 'password' => 'segredo-smtp', 'fromName' => 'Orvya', 'fromEmail' => 'noreply@exemplo.com'],
            'asaas' => ['environment' => 'SANDBOX', 'apiKey' => '$aact_hmlg_abc1234', 'registerWebhook' => false],
        ]]);
        $g->post('/install/complete', $body)->assertStatus(201);
        $smtp = GlobalSetting::admin()->find('mail.smtp')->value;
        $this->assertSame(['smtp.exemplo.com', 587, 'STARTTLS', 'orvya', 'Orvya', 'noreply@exemplo.com'], [$smtp['host'], $smtp['port'], $smtp['security'], $smtp['user'], $smtp['fromName'], $smtp['fromEmail']]);
        $this->assertSame('segredo-smtp', Crypto::decrypt($smtp['passwordEnc']));
        $asaas = GlobalSetting::admin()->find('billing.asaas')->value;
        $this->assertSame(['SANDBOX', '1234', false], [$asaas['environment'], $asaas['keyLast4'], $asaas['registerWebhook']]);
        $this->assertSame('$aact_hmlg_abc1234', Crypto::decrypt($asaas['apiKeyEnc']));
    }

    public function test_conclusao_enfileira_o_registro_do_webhook_do_asaas_quando_pedido(): void
    {
        $names = [];
        $jobs = Mockery::mock(JobsService::class);
        $jobs->shouldReceive('enqueue')->andReturnUsing(static function (string $name, array $data = []) use (&$names) {
            $names[] = $name;

            return ['id' => 'job-'.count($names), 'name' => $name, 'data' => $data];
        });
        $this->app->instance(JobsService::class, $jobs);
        $g = $this->liberado();
        $body = $this->dados(['settings' => [
            'appUrl' => 'https://orvya.exemplo.com.br',
            'smtp' => ['skip' => true],
            'asaas' => ['environment' => 'SANDBOX', 'apiKey' => '$aact_hmlg_abc1234', 'registerWebhook' => true],
        ]]);
        $g->post('/install/complete', $body)->assertStatus(201);
        $this->assertContains('asaas.webhook.register', $names);
    }

    private function withoutSmtpEnv(): void
    {
        config(['orvya.smtp.host' => null, 'orvya.asaas.api_key' => null]);
    }

    public function test_conclusao_recusa_dados_invalidos_e_email_existente(): void
    {
        $g = $this->liberado();
        $g->post('/install/complete', ['admin' => ['name' => 'A']])->assertStatus(422)->assertJsonPath('error.code', 'VALIDATION_ERROR');
        $existing = User::admin()->create(['email' => 'ja-'.self::uid().'@teste.local', 'name' => 'Existente', 'passwordHash' => 'x']);
        $body = $this->dados();
        $body['admin']['email'] = $existing->email;
        $g->post('/install/complete', $body)->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'admin.email');
        $this->assertNull(InstallationState::admin()->find(1)->completedAt);
    }

    public function test_conclusao_exige_o_cookie(): void
    {
        $this->guest()->post('/install/complete', $this->dados())->assertStatus(401)->assertJsonPath('error.code', 'INSTALL_TOKEN_REQUIRED');
    }

    public function test_teste_de_smtp_usa_a_configuracao_informada_e_converte_a_falha(): void
    {
        $this->withoutSmtpEnv();
        $deliver = Mockery::mock(MailService::class);
        $deliver->shouldReceive('deliver')->once()->withArgs(static fn (array $msg, ?array $s) => $msg['to'] === 'dest@teste.local' && $msg['template'] === 'smtp.test' && $s['host'] === 'smtp.exemplo.com' && $s['fromName'] === 'Orvya');
        $this->app->instance(MailService::class, $deliver);
        $g = $this->liberado();
        $g->post('/install/smtp-test', ['smtp' => ['host' => 'smtp.exemplo.com', 'port' => '2525'], 'to' => 'dest@teste.local'])->assertOk()->assertExactJson(['ok' => true, 'message' => 'E-mail de teste enviado para dest@teste.local']);
        $g->post('/install/smtp-test', ['smtp' => ['host' => 'x'], 'to' => 'invalido'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.message', 'E-mail inválido.');
    }

    public function test_falha_no_teste_de_smtp_vira_erro_de_regra(): void
    {
        $this->withoutSmtpEnv();
        $g = $this->liberado();
        $failing = Mockery::mock(MailService::class);
        $failing->shouldReceive('deliver')->once()->andThrow(new RuntimeException('Conexão recusada', 111));
        $this->app->instance(MailService::class, $failing);
        $g->post('/install/smtp-test', ['smtp' => ['host' => 'x'], 'to' => 'dest@teste.local'])->assertStatus(422)->assertJsonPath('error.code', 'SMTP_TEST_FAILED')->assertJsonPath('error.message', 'Conexão recusada (111)');
    }

    public function test_teste_do_asaas_valida_a_chave_e_o_ambiente(): void
    {
        $this->withoutSmtpEnv();
        $g = $this->liberado();
        $g->post('/install/asaas-test', ['environment' => 'SANDBOX'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'asaas.apiKey');
        $g->post('/install/asaas-test', ['environment' => 'SANDBOX', 'apiKey' => '$aact_prod_x'])->assertStatus(422)->assertJsonPath('error.code', 'ASAAS_ENV_MISMATCH');
        $g->post('/install/asaas-test', ['environment' => 'XPTO', 'apiKey' => 'x'])->assertStatus(422);
    }

    /** O teste da chave chama o Asaas de verdade (AsaasClient real): resposta válida, Asaas fora do ar e chave recusada. */
    public function test_teste_do_asaas_consulta_saldo_e_carteira_e_trata_a_falha_do_asaas(): void
    {
        $this->withoutSmtpEnv();
        $delays = AsaasClient::$retryDelaysMs;
        AsaasClient::$retryDelaysMs = [0, 0, 0];
        try {
            $g = $this->liberado();
            Http::fake([
                'api-sandbox.asaas.com/v3/finance/balance' => Http::response(['balance' => 1234.5]),
                'api-sandbox.asaas.com/v3/wallets/' => Http::response(['data' => [['id' => 'carteira-sintetica']]]),
            ]);
            $ok = $g->post('/install/asaas-test', ['environment' => 'SANDBOX', 'apiKey' => '$aact_hmlg_sintetica']);
            $ok->assertOk()->assertJsonPath('ok', true)->assertJsonPath('balance', 1234.5)->assertJsonPath('walletId', 'carteira-sintetica');
            Http::assertSent(static fn ($r) => $r->hasHeader('access_token', '$aact_hmlg_sintetica') && str_starts_with($r->url(), 'https://api-sandbox.asaas.com/v3/'));

            Http::swap(new Factory);
            Http::fake(['*' => Http::failedConnection()]);
            $down = $g->post('/install/asaas-test', ['environment' => 'SANDBOX', 'apiKey' => '$aact_hmlg_sintetica']);
            $this->assertSame(502, $down->status(), $down->getContent());
            $this->assertNotSame('INTERNAL_ERROR', $down->json('error.code'));

            Http::swap(new Factory);
            Http::fake(['*' => Http::response(['errors' => [['code' => 'invalid_access_token', 'description' => 'Chave inválida']]], 401)]);
            $denied = $g->post('/install/asaas-test', ['environment' => 'SANDBOX', 'apiKey' => '$aact_hmlg_sintetica']);
            $denied->assertStatus(422)->assertJsonPath('error.code', 'ASAAS_INVALID_KEY');
        } finally {
            AsaasClient::$retryDelaysMs = $delays;
        }
    }

    public function test_token_de_instalacao_usa_o_do_ambiente_e_gira_sob_demanda(): void
    {
        InstallationState::admin()->where('id', 1)->update(['installTokenHash' => null]);
        config(['orvya.install_token' => str_repeat('a', 32)]);
        $service = app(InstallService::class);
        ob_start();
        $token = $service->ensureToken(false);
        ob_end_clean();
        $this->assertSame(str_repeat('a', 32), $token);
        $this->assertSame(Crypto::sha256($token), InstallationState::admin()->find(1)->installTokenHash);
        $this->assertNull($service->ensureToken(false));
        ob_start();
        $rotated = $service->ensureToken(true);
        ob_end_clean();
        $this->assertNotSame($token, $rotated);
        $this->assertSame(Crypto::sha256($rotated), InstallationState::admin()->find(1)->installTokenHash);
        InstallationState::admin()->where('id', 1)->update(['completedAt' => now()]);
        $this->assertNull($service->ensureToken(true));
    }
}
