<?php

namespace Tests\Feature;

use App\Core\Services\RateLimitService;
use App\Core\Services\SessionService;
use App\Core\Services\SettingsService;
use App\Core\Support\Crypto;
use App\Models\AuditLog;
use App\Models\Membership;
use App\Models\PasswordResetToken;
use App\Models\Session;
use App\Models\TaskList;
use App\Models\Tenant;
use App\Models\User;
use App\Models\UserPreference;
use App\Modules\Auth\AuthService;
use Illuminate\Database\Events\QueryExecuted;
use Illuminate\Database\Events\TransactionBeginning;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as Database;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\Redis;
use Mockery;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class AuthTest extends TestCase
{
    use AcessoFixtures;

    private function hashes(): RateLimitService
    {
        return app(RateLimitService::class);
    }

    public function test_csrf_emite_um_unico_cookie_coerente_com_o_token(): void
    {
        $response = $this->call('GET', '/api/v1/auth/csrf', [], [], [], ['HTTP_ACCEPT' => 'application/json']);
        $response->assertOk();
        $cookies = array_values(array_filter($response->headers->getCookies(), static fn ($c) => $c->getName() === 'orvya_csrf'));
        $this->assertCount(1, $cookies);
        $this->assertSame($response->json('csrfToken'), $cookies[0]->getValue());
        $this->assertFalse($cookies[0]->isHttpOnly());
        $this->assertSame('strict', $cookies[0]->getSameSite());

        $semCsrf = $this->call('POST', '/api/v1/auth/login', [], [], [], ['HTTP_ACCEPT' => 'application/json', 'CONTENT_TYPE' => 'application/json'], json_encode(['email' => 'nobody@example.test', 'password' => self::PASSWORD]));
        $semCsrf->assertStatus(403)->assertJsonPath('error.code', 'CSRF_INVALID');
    }

    public function test_login_invalido_responde_401_generico(): void
    {
        ['email' => $email] = $this->escritorio();
        $guest = AcessoAgent::guest($this);
        $res = $guest->login($email, 'senha-errada-123');
        $res->assertStatus(401);
        $this->assertSame('INVALID_CREDENTIALS', $res->json('error.code'));
        $this->assertSame('E-mail ou senha inválidos', $res->json('error.message'));
        $this->assertSame(1, User::admin()->where('email', $email)->value('failedLoginCount'));
    }

    public function test_login_valido_cria_sessao_e_me_traz_escritorio_e_permissoes(): void
    {
        ['tenant' => $tenant, 'agent' => $agent, 'user' => $user] = $this->escritorio();
        $me = $agent->get('/auth/me');
        $me->assertOk();
        $this->assertSame($tenant->id, $me->json('tenant.id'));
        $this->assertSame('COORDINATOR', $me->json('membership.profile'));
        $this->assertTrue($me->json('membership.isAdmin'));
        $this->assertSame($user->id, $me->json('membership.userId'));
        $this->assertSame([], $me->json('membership.teamIds'));
        $this->assertArrayHasKey('orvya_sid', $agent->cookies);
        $session = Session::admin()->where('userId', $user->id)->firstOrFail();
        $this->assertSame(Crypto::sha256($agent->cookies['orvya_sid']), $session->id);
        $this->assertSame(['tenantId' => $tenant->id, 'kind' => 'APP'], $session->only(['tenantId', 'kind']));
    }

    public function test_me_segue_o_contrato_da_spa(): void
    {
        ['agent' => $agent, 'user' => $user, 'tenant' => $tenant] = $this->escritorio();
        $tenant->update(['status' => 'TRIAL', 'trialEndsAt' => Carbon::now()->addDays(3)->addHour()]);
        $body = $agent->get('/auth/me')->assertOk()->json();
        $this->assertEqualsCanonicalizing(['sessionKind', 'user', 'tenant', 'membership', 'memberships', 'impersonation', 'plan', 'features', 'preferences', 'appVersion', 'phoneVerificationRequired'], array_keys($body));
        $this->assertEqualsCanonicalizing(['id', 'name', 'nickname', 'email', 'welcomeOabPending', 'platformRole', 'platformAreas', 'isPrimarySuperAdmin', 'hasPhoto', 'hasPassword', 'phone', 'phoneVerifiedAt', 'google'], array_keys($body['user']));
        $this->assertFalse($body['phoneVerificationRequired']);
        $this->assertSame([true, null, null], [$body['user']['hasPassword'], $body['user']['phone'], $body['user']['phoneVerifiedAt']]);
        $this->assertSame('APP', $body['sessionKind']);
        $this->assertSame(['CLIENTS', 'BILLING', 'PLATFORM', 'OPERATIONS'], $body['user']['platformAreas']);
        $this->assertFalse($body['user']['isPrimarySuperAdmin']);
        $this->assertFalse($body['user']['hasPhoto']);
        $this->assertNull($body['user']['google']);
        $this->assertTrue($body['user']['welcomeOabPending']);
        $this->assertEqualsCanonicalizing(['id', 'name', 'status', 'trialEndsAt', 'trialDaysLeft', 'readOnly', 'subscriptionStatus'], array_keys($body['tenant']));
        $this->assertSame(4, $body['tenant']['trialDaysLeft']);
        $this->assertFalse($body['tenant']['readOnly']);
        $this->assertMatchesRegularExpression('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/', $body['tenant']['trialEndsAt']);
        $this->assertSame(['tenantId' => $tenant->id, 'tenantName' => $tenant->name, 'tenantStatus' => 'TRIAL'], $body['memberships'][0]);
        $this->assertNull($body['impersonation']);
        $this->assertSame('INTERNO', $body['plan']['limits']['planCode']);
        $this->assertSame(1, $body['plan']['usage']['users']);
        $this->assertTrue($body['features']['kanban']);
        $this->assertArrayNotHasKey('whatsapp', $body['features']);
        $this->assertSame('America/Sao_Paulo', $body['preferences']['timezone']);
        $this->assertArrayHasKey('icalToken', $body['preferences']);
        $this->assertSame('1.0.2', $body['appVersion']);
        $this->assertIsObject($agent->get('/auth/me')->getData()->preferences->onboardingState);
    }

    public function test_senha_bcrypt_migrada_entra_e_e_regravada_em_argon2id(): void
    {
        ['email' => $email, 'user' => $user] = $this->escritorio();
        // Vetor independente da biblioteca bcrypt do Python (prefixo $2b$).
        $password = 'Kk4DQuMMfZL9o';
        User::admin()->where('id', $user->id)->update(['passwordHash' => '$2b$04$cVWp4XaNU8a4v1uMRum2SO026BWLIoQMD/TXg5uZV.0P.uO8m3YEm']);
        $guest = AcessoAgent::guest($this);
        $guest->login($email, 'senha-errada-123')->assertStatus(401);
        $this->assertTrue(AuthService::isLegacyPasswordHash((string) User::admin()->where('id', $user->id)->value('passwordHash')));
        $guest->login($email, $password)->assertOk()->assertJsonPath('redirectTo', '/app/workspace');
        $hash = (string) User::admin()->where('id', $user->id)->value('passwordHash');
        $this->assertStringStartsWith('$argon2id$v=19$m=65536,t=3,p=1$', $hash);
        $this->assertTrue(AuthService::verifyPassword($hash, $password));
        AcessoAgent::guest($this)->login($email, $password)->assertOk();
        foreach (['$2a$', '$2y$'] as $prefix) {
            $legacy = $prefix.substr(password_hash('Senha-Legada-1', PASSWORD_BCRYPT, ['cost' => 4]), 4);
            $this->assertTrue(AuthService::isLegacyPasswordHash($legacy));
            $this->assertTrue(AuthService::verifyPassword($legacy, 'Senha-Legada-1'));
            $this->assertFalse(AuthService::verifyPassword($legacy, 'Senha-Errada-1'));
        }
    }

    public function test_hash_argon2id_com_os_parametros_do_original_e_interoperavel(): void
    {
        $hash = AuthService::hashPassword('Senha-Correta-2026!');
        $this->assertStringStartsWith('$argon2id$v=19$m=65536,t=3,p=1$', $hash);
        $this->assertSame(['memory_cost' => 65536, 'time_cost' => 3, 'threads' => 1], password_get_info($hash)['options']);
        $this->assertTrue(AuthService::verifyPassword($hash, 'Senha-Correta-2026!'));
        $this->assertFalse(AuthService::verifyPassword($hash, 'errada'));
        // Hash gerado por outra implementação (libsodium), no mesmo formato PHC do argon2 do Node.
        $foreign = sodium_crypto_pwhash_str('Senha-Correta-2026!', 3, 65536 * 1024);
        $this->assertStringStartsWith('$argon2id$v=19$m=65536,t=3,p=1$', $foreign);
        $this->assertTrue(AuthService::verifyPassword($foreign, 'Senha-Correta-2026!'));
        $this->assertFalse(AuthService::verifyPassword('!invite:abc', '!invite:abc'));
        $this->assertFalse(AuthService::verifyPassword('$1$abc$abcdefghijklmnopqrstuv', 'x'));
    }

    public function test_sem_sessao_401_sem_csrf_403(): void
    {
        $this->call('GET', '/api/v1/auth/me', [], [], [], ['HTTP_ACCEPT' => 'application/json'])->assertStatus(401);
        $this->call('POST', '/api/v1/auth/login', [], [], [], ['HTTP_ACCEPT' => 'application/json', 'CONTENT_TYPE' => 'application/json'], json_encode(['email' => 'x@y.com', 'password' => self::PASSWORD]))->assertStatus(403);
    }

    public function test_bloqueio_progressivo_apos_5_falhas_inclusive_com_senha_certa(): void
    {
        ['email' => $email] = $this->escritorio();
        $guest = AcessoAgent::guest($this);
        for ($i = 0; $i < 5; $i++) {
            $guest->login($email, 'errada-errada')->assertStatus(401);
        }
        $user = User::admin()->where('email', $email)->firstOrFail();
        $this->assertSame(5, $user->failedLoginCount);
        $this->assertTrue($user->lockedUntil->isFuture());
        $res = $guest->login($email);
        $res->assertStatus(429);
        $this->assertSame('ACCOUNT_LOCKED', $res->json('error.code'));
    }

    public function test_email_inexistente_responde_como_conta_existente_inclusive_na_trava(): void
    {
        $results = [];
        foreach ([$this->escritorio()['email'], 'naoexiste-'.self::uid().'@teste.local'] as $email) {
            $guest = AcessoAgent::guest($this);
            $codes = [];
            for ($i = 0; $i < 6; $i++) {
                $r = $guest->login($email, 'errada-errada');
                $codes[] = $r->status().':'.$r->json('error.code');
            }
            $results[] = $codes;
        }
        $this->assertSame($results[0], $results[1]);
        $this->assertSame('429:ACCOUNT_LOCKED', end($results[0]));
    }

    public function test_a_trava_e_do_par_email_ip_e_o_teto_soma_todos_os_ips(): void
    {
        ['email' => $email] = $this->escritorio();
        $a = AcessoAgent::guest($this);
        $a->ip = '198.51.100.5';
        for ($i = 0; $i < 6; $i++) {
            $a->login($email, 'errada-errada');
        }
        $a->login($email)->assertStatus(429);
        $b = AcessoAgent::guest($this);
        $b->ip = '198.51.100.6';
        $b->login($email)->assertOk();

        $hash = Crypto::sha256($email);
        for ($i = 0; $i < 50; $i++) {
            $this->hashes()->hit(AuthService::loginEmailRateKey($hash), 1000, 3600);
        }
        $c = AcessoAgent::guest($this);
        $c->ip = '198.51.100.7';
        $c->login($email)->assertStatus(429)->assertJsonPath('error.code', 'ACCOUNT_LOCKED');
    }

    public function test_redis_indisponivel_responde_503_e_nao_libera_o_login(): void
    {
        ['email' => $email] = $this->escritorio();
        Redis::shouldReceive('connection')->andThrow(new \RuntimeException('redis fora'));
        $r = AcessoAgent::guest($this)->login($email);
        $r->assertStatus(503)->assertJsonPath('error.code', 'RATE_LIMIT_UNAVAILABLE');
    }

    public function test_falha_ao_zerar_as_tentativas_nao_derruba_o_login_concluido(): void
    {
        $rate = Mockery::mock(RateLimitService::class);
        $rate->shouldReceive('hit')->andReturn(1);
        $rate->shouldReceive('reset')->andThrow(new \RuntimeException('redis fora'));
        $this->app->instance(RateLimitService::class, $rate);
        // O login dentro de `escritorio` confere 200 mesmo com a limpeza das tentativas falhando.
        ['agent' => $agent] = $this->escritorio();
        $agent->get('/auth/me')->assertOk();
    }

    public function test_conta_so_de_convite_gasta_a_verificacao_e_nunca_entra(): void
    {
        $email = 'convite-'.self::uid().'@teste.local';
        User::admin()->create(['email' => $email, 'name' => 'Convidado', 'passwordHash' => '!invite:abc']);
        AcessoAgent::guest($this)->login($email, '!invite:abc')->assertStatus(401)->assertJsonPath('error.code', 'INVALID_CREDENTIALS');
    }

    public function test_login_certo_zera_as_tentativas_do_par(): void
    {
        ['email' => $email] = $this->escritorio();
        $guest = AcessoAgent::guest($this);
        for ($i = 0; $i < 4; $i++) {
            $guest->login($email, 'errada-errada')->assertStatus(401);
        }
        $guest->login($email)->assertOk();
        for ($i = 0; $i < 4; $i++) {
            $guest->login($email, 'errada-errada')->assertStatus(401);
        }
        $guest->login($email)->assertOk();
        $this->assertSame(0, User::admin()->where('email', $email)->value('failedLoginCount'));
    }

    public function test_aceite_de_convite_limita_tentativas_sem_contornar_a_autenticacao(): void
    {
        $subject = $this->escritorio();
        $office = $this->escritorio();
        ['token' => $token, 'membership' => $membership] = $this->conviteDe($office['tenant']->id, $subject['user']->id);
        $guest = AcessoAgent::guest($this);
        for ($i = 0; $i < 10; $i++) {
            $guest->post('/auth/accept-invite', ['token' => $token, 'name' => 'Pessoa', 'password' => "senha-errada-$i"])->assertStatus(422);
        }
        $guest->post('/auth/accept-invite', ['token' => $token, 'name' => 'Pessoa', 'password' => self::PASSWORD])->assertStatus(429);
        $guest->get('/auth/me')->assertStatus(401);
        $this->assertSame('INVITED', Membership::admin()->find($membership->id)->status);
        $subject['agent']->get('/auth/me')->assertOk()->assertJsonPath('tenant.id', $subject['tenant']->id);
        $this->hashes()->reset('invite:password:user:'.$subject['user']->id);
        $guest->post('/auth/accept-invite', ['token' => $token, 'name' => 'Pessoa', 'password' => self::PASSWORD])->assertOk();
        $guest->get('/auth/me')->assertJsonPath('tenant.id', $office['tenant']->id);
    }

    public function test_convite_de_conta_migrada_exige_a_senha_existente_mesmo_sem_data_de_troca(): void
    {
        $subject = $this->escritorio();
        $office = $this->escritorio();
        $user = $subject['user'];
        $hash = password_hash(self::PASSWORD, PASSWORD_BCRYPT);
        $user->update(['passwordHash' => $hash, 'passwordChangedAt' => null]);
        $office['agent']->post('/office/members', ['name' => 'Nome no convite', 'email' => $subject['email'], 'profile' => 'COLLABORATOR'])->assertStatus(201);
        $token = $this->tokenDeConvite($subject['email']);
        $guest = AcessoAgent::guest($this);
        $guest->get("/auth/invite/$token")->assertOk()->assertJsonPath('name', 'Nome no Convite')->assertJsonPath('hasPassword', true);
        $body = ['token' => $token, 'name' => 'Nome no convite'];
        $guest->post('/auth/accept-invite', $body + ['password' => 'Outra-Senha-Nova-2026!'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'password');
        $guest->get('/auth/me')->assertStatus(401);
        $guest->post('/auth/accept-invite', $body + ['password' => self::PASSWORD])->assertOk();
        $this->assertSame($hash, $user->fresh()->passwordHash);
    }

    public function test_convite_para_usuario_novo_define_senha_e_entra(): void
    {
        ['agent' => $owner, 'tenant' => $tenant] = $this->escritorio();
        $email = 'novo-'.self::uid().'@teste.local';
        $owner->post('/office/members', ['name' => 'Ana Convidada', 'email' => $email, 'profile' => 'SUPERVISED_LAWYER', 'canAccessFinancial' => true])->assertStatus(201);
        $token = $this->tokenDeConvite($email);
        $info = AcessoAgent::guest($this)->get("/auth/invite/$token")->assertOk();
        $this->assertSame(['email' => $email, 'name' => 'Ana Convidada', 'tenantName' => $tenant->name, 'hasPassword' => false, 'requiresGoogle' => false, 'portal' => false], $info->json());
        $guest = AcessoAgent::guest($this);
        $guest->post('/auth/accept-invite', ['token' => $token, 'name' => 'Ana Convidada', 'password' => 'Senha-Convidada-2026!'])->assertOk()->assertJsonPath('redirectTo', '/app/workspace');
        $me = $guest->get('/auth/me')->assertOk();
        $this->assertSame($tenant->id, $me->json('tenant.id'));
        $this->assertSame('SUPERVISED_LAWYER', $me->json('membership.profile'));
        $this->assertTrue($me->json('membership.canAccessFinancial'));
        // O aceite abre a sessão e conta como acesso: a lista do escritório já mostra o último acesso.
        $this->assertNotNull(collect($owner->get('/office/members')->json())->firstWhere('email', $email)['lastLoginAt']);
        AcessoAgent::guest($this)->get("/auth/invite/$token")->assertStatus(422)->assertJsonPath('error.code', 'TOKEN_INVALID');
        AcessoAgent::guest($this)->post('/auth/accept-invite', ['token' => $token, 'name' => 'Ana', 'password' => 'Senha-Convidada-2026!'])->assertStatus(422);
    }

    /** O gênero do usuário foi removido; a tela antiga ainda o envia no aceite durante a troca de versão. */
    public function test_aceite_de_convite_descarta_o_genero_enviado_pela_tela_antiga(): void
    {
        ['agent' => $owner, 'tenant' => $tenant] = $this->escritorio();
        $email = 'legado-'.self::uid().'@teste.local';
        $owner->post('/office/members', ['name' => 'Ana Convidada', 'email' => $email, 'profile' => 'COLLABORATOR'])->assertStatus(201);
        $guest = AcessoAgent::guest($this);
        $guest->post('/auth/accept-invite', ['token' => $this->tokenDeConvite($email), 'name' => 'Ana Convidada', 'password' => 'Senha-Convidada-2026!', 'gender' => 'FEMALE'])->assertOk();
        $me = $guest->get('/auth/me')->assertOk();
        $this->assertSame($tenant->id, $me->json('tenant.id'));
        $this->assertArrayNotHasKey('gender', $me->json('user'));
        // Conta que já tem senha, com valor que nem era aceito antes: o aceite segue e nada é gravado no usuário.
        $subject = $this->escritorio();
        ['token' => $token] = $this->conviteDe($tenant->id, $subject['user']->id);
        $invited = AcessoAgent::guest($this);
        $invited->post('/auth/accept-invite', ['token' => $token, 'name' => 'Pessoa', 'password' => self::PASSWORD, 'gender' => 'OUTRO'])->assertOk();
        $this->assertSame($tenant->id, $invited->get('/auth/me')->assertOk()->json('tenant.id'));
        $this->assertArrayNotHasKey('gender', User::admin()->findOrFail($subject['user']->id)->getAttributes());
    }

    public function test_redefinir_senha_revoga_sessoes_gira_ical_e_libera_o_ip(): void
    {
        ['agent' => $agent, 'user' => $user, 'email' => $email] = $this->escritorio();
        $guest = AcessoAgent::guest($this);
        for ($i = 0; $i < 5; $i++) {
            $guest->login($email, 'errada-errada');
        }
        $guest->login($email)->assertStatus(429);
        $token = $this->tokenDeReset($user->id);
        $ical = UserPreference::admin()->find($user->id)->icalToken;
        $nova = 'Senha-Nova-Recuperada-2026!';
        $guest->post('/auth/reset-password', ['token' => $token, 'password' => $nova])->assertStatus(204);
        $agent->get('/auth/me')->assertStatus(401);
        $this->assertNotSame($ical, UserPreference::admin()->find($user->id)->icalToken);
        $this->assertSame(0, PasswordResetToken::admin()->where('userId', $user->id)->whereNull('usedAt')->count());
        $this->assertSame(0, User::admin()->where('id', $user->id)->value('failedLoginCount'));
        $guest->login($email, $nova)->assertOk();
        AcessoAgent::guest($this)->login($email)->assertStatus(401);
        AcessoAgent::guest($this)->post('/auth/reset-password', ['token' => $token, 'password' => 'Outra-Senha-2026!'])->assertStatus(422)->assertJsonPath('error.code', 'TOKEN_INVALID');
        $this->assertSame(1, AuditLog::admin()->where('entityId', $user->id)->where('action', 'auth.password.reset')->count());
    }

    public function test_token_de_redefinicao_emitido_antes_da_desativacao_nao_troca_a_senha(): void
    {
        ['user' => $user] = $this->escritorio();
        $token = $this->tokenDeReset($user->id);
        $before = User::admin()->where('id', $user->id)->value('passwordHash');
        User::admin()->where('id', $user->id)->update(['isActive' => false]);
        $r = AcessoAgent::guest($this)->post('/auth/reset-password', ['token' => $token, 'password' => 'Senha-Nova-Conta-Inativa-2026!']);
        $r->assertStatus(422)->assertJsonPath('error.code', 'TOKEN_INVALID');
        $this->assertSame($before, User::admin()->where('id', $user->id)->value('passwordHash'));
    }

    public function test_alterar_email_invalida_recuperacao_e_convites_do_endereco_anterior(): void
    {
        ['user' => $user] = $this->escritorio();
        $office = $this->escritorio();
        ['token' => $invite] = $this->conviteDe($office['tenant']->id, $user->id);
        $reset = $this->tokenDeReset($user->id);
        $user->update(['emailVerifiedAt' => Carbon::now()]);
        $this->superAdmin()['agent']->patch("/superadmin/users/{$user->id}", ['email' => 'novo-'.self::uid().'@teste.local'])->assertOk();
        $this->assertNull($user->fresh()->emailVerifiedAt);
        $guest = AcessoAgent::guest($this);
        $guest->post('/auth/reset-password', ['token' => $reset, 'password' => 'Senha-Nova-2026!'])->assertStatus(422)->assertJsonPath('error.code', 'TOKEN_INVALID');
        $guest->get("/auth/invite/$invite")->assertStatus(422)->assertJsonPath('error.code', 'TOKEN_INVALID');
    }

    public function test_esqueci_a_senha_nao_revela_a_conta_e_envia_o_link(): void
    {
        ['email' => $email] = $this->escritorio();
        $guest = AcessoAgent::guest($this);
        $known = $guest->post('/auth/forgot-password', ['email' => $email])->assertOk();
        $unknown = $guest->post('/auth/forgot-password', ['email' => 'ninguem-'.self::uid().'@teste.local'])->assertOk();
        // Mesmo formato com ou sem conta: token do pedido, canal e prazos.
        foreach ([$known, $unknown] as $r) {
            $keys = array_keys($r->json());
            sort($keys);
            $this->assertSame(['channel', 'expiresAt', 'resendAt', 'token'], $keys);
            $this->assertSame('EMAIL', $r->json('channel'));
        }
        $mail = $this->ultimoEmail($email, 'password.reset');
        $this->assertStringContainsString('/reset-password/', (string) $mail->payload['html']);
        $this->assertSame('Redefinição de senha — Orvya', $mail->subject);
        // Um minuto entre pedidos do mesmo e-mail e canal.
        $guest->post('/auth/forgot-password', ['email' => $email])->assertStatus(429)->assertJsonPath('error.code', 'RESET_RESEND_WAIT');
    }

    public function test_troca_de_senha_revoga_as_demais_sessoes(): void
    {
        ['agent' => $a, 'user' => $user, 'email' => $email] = $this->escritorio();
        $b = AcessoAgent::guest($this);
        $b->login($email)->assertOk();
        $token = $this->tokenDeReset($user->id);
        $ical = UserPreference::admin()->find($user->id)->icalToken;
        $nova = 'Senha-Nova-Segura-2026!';
        $a->put('/auth/password', ['currentPassword' => 'errada', 'newPassword' => $nova, 'confirm' => $nova])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'currentPassword');
        $a->put('/auth/password', ['currentPassword' => self::PASSWORD, 'newPassword' => $nova, 'confirm' => 'diferente'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'confirm');
        $a->put('/auth/password', ['currentPassword' => self::PASSWORD, 'newPassword' => $nova, 'confirm' => $nova])->assertStatus(204);
        $a->get('/auth/me')->assertOk();
        $b->get('/auth/me')->assertStatus(401);
        $this->assertSame(0, PasswordResetToken::admin()->where('userId', $user->id)->whereNull('usedAt')->count());
        $this->assertNotSame($ical, UserPreference::admin()->find($user->id)->icalToken);
        AcessoAgent::guest($this)->login($email, $nova)->assertOk();
        AcessoAgent::guest($this)->post('/auth/reset-password', ['token' => $token, 'password' => 'Mais-Uma-Senha-2026!'])->assertStatus(422);
    }

    public function test_preferencias_novas_nascem_com_256_bits_aleatorios(): void
    {
        [$a, $b] = [AuthService::defaultPreferences('u1'), AuthService::defaultPreferences('u1')];
        $this->assertMatchesRegularExpression('/^[\w-]{43}$/', $a['icalToken']);
        $this->assertNotSame($a['icalToken'], $b['icalToken']);
    }

    public function test_pre_registro_so_libera_quem_nunca_teve_credencial_papel_ou_vinculo_ativo(): void
    {
        $service = app(AuthService::class);
        $shell = static function (array $extra = []) {
            $id = User::admin()->create($extra + ['email' => 'pre-'.self::uid().'@teste.local', 'name' => 'Pré', 'passwordHash' => '!invite:'.self::uid()])->id;

            return User::admin()->findOrFail($id);
        };
        $this->assertTrue($service->isUnclaimedInvitee($shell()));
        foreach ([['passwordChangedAt' => Carbon::now()], ['googleSub' => 'g-'.self::uid()], ['platformRole' => 'SUPPORT'], ['isActive' => false], ['passwordHash' => '$argon2id$x']] as $extra) {
            $this->assertFalse($service->isUnclaimedInvitee($shell($extra)), json_encode(array_keys($extra)));
        }
        $active = $shell();
        ['tenant' => $tenant] = $this->createTenantWithOwner();
        Membership::admin()->create(['tenantId' => $tenant->id, 'userId' => $active->id, 'profile' => 'COLLABORATOR', 'status' => 'ACTIVE', 'acceptedAt' => Carbon::now()]);
        $this->assertFalse($service->isUnclaimedInvitee($active));
    }

    public function test_senha_em_rota_autenticada_tem_limite_de_10_em_15_minutos(): void
    {
        ['agent' => $a] = $this->escritorio();
        $seen = [];
        for ($i = 0; $i < 11; $i++) {
            $seen[] = $a->put('/auth/password', ['currentPassword' => 'errada-errada', 'newPassword' => 'Nova-Senha-2026!', 'confirm' => 'Nova-Senha-2026!'])->status();
        }
        $this->assertSame(array_fill(0, 10, 422), array_slice($seen, 0, 10));
        $this->assertSame(429, $seen[10]);
    }

    public function test_logout_revoga_a_sessao_e_limpa_o_cookie(): void
    {
        ['agent' => $a, 'user' => $user] = $this->escritorio();
        $sid = $a->cookies['orvya_sid'];
        $res = $a->post('/auth/logout');
        $res->assertStatus(204);
        $cleared = array_values(array_filter($res->headers->getCookies(), static fn ($c) => $c->getName() === 'orvya_sid'));
        $this->assertTrue($cleared[0]->isCleared());
        $this->assertNotNull(Session::admin()->find(Crypto::sha256($sid))->revokedAt);
        $a->cookies['orvya_sid'] = $sid;
        $a->get('/auth/me')->assertStatus(401);
        $this->assertSame(1, AuditLog::admin()->where('entityId', $user->id)->where('action', 'auth.logout')->count());
    }

    public function test_sair_durante_a_impersonacao_encerra_a_sessao_do_painel(): void
    {
        ['tenant' => $tenant, 'user' => $target] = $this->escritorio();
        $sa = $this->superAdmin('SUPPORT', ['CLIENTS']);
        $parentId = Crypto::sha256($sa['agent']->cookies['orvya_sid']);
        $token = Crypto::token(32);
        $child = Session::admin()->create([
            'id' => Crypto::sha256($token), 'kind' => 'APP', 'userId' => $target->id, 'tenantId' => $tenant->id, 'expiresAt' => Carbon::now()->addMinutes(30), 'absoluteExpiresAt' => Carbon::now()->addMinutes(30),
            'impersonatedBy' => $sa['user']->id, 'impersonationMode' => 'READ_ONLY', 'impersonationReason' => 'Chamado #5002', 'impersonationEndsAt' => Carbon::now()->addMinutes(30), 'parentSessionId' => $parentId,
        ]);
        $sa['agent']->cookies['orvya_sid'] = $token;
        $sa['agent']->cookies[SessionService::PARENT_COOKIE] = 'pai';
        $res = $sa['agent']->post('/auth/logout')->assertStatus(204);
        $parentCookie = array_values(array_filter($res->headers->getCookies(), static fn ($c) => $c->getName() === SessionService::PARENT_COOKIE));
        $this->assertCount(1, $parentCookie);
        $this->assertTrue($parentCookie[0]->isCleared());
        $this->assertSame(SessionService::PARENT_PATH, $parentCookie[0]->getPath());
        $this->assertNotNull(Session::admin()->find($child->id)->revokedAt);
        $this->assertNotNull(Session::admin()->find($parentId)->revokedAt);
        $log = AuditLog::admin()->where('tenantId', $tenant->id)->where('action', 'tenant.impersonate.stop')->firstOrFail();
        $this->assertSame([$sa['user']->id, 'SUPPORT'], [$log->actorId, $log->actorRole]);
    }

    public function test_impersonacao_nao_expoe_o_token_do_calendario_e_bloqueia_troca_de_escritorio(): void
    {
        ['tenant' => $tenant, 'user' => $target] = $this->escritorio();
        $sa = $this->superAdmin();
        $parentId = Crypto::sha256($sa['agent']->cookies['orvya_sid']);
        $token = Crypto::token(32);
        Session::admin()->create([
            'id' => Crypto::sha256($token), 'kind' => 'APP', 'userId' => $target->id, 'tenantId' => $tenant->id, 'expiresAt' => Carbon::now()->addMinutes(30), 'absoluteExpiresAt' => Carbon::now()->addMinutes(30),
            'impersonatedBy' => $sa['user']->id, 'impersonationMode' => 'READ_ONLY', 'impersonationReason' => 'Chamado', 'impersonationEndsAt' => Carbon::now()->addMinutes(30), 'parentSessionId' => $parentId,
        ]);
        $sa['agent']->cookies['orvya_sid'] = $token;
        $me = $sa['agent']->get('/auth/me')->assertOk()->json();
        $this->assertArrayNotHasKey('icalToken', $me['preferences']);
        $this->assertSame(['by' => $sa['user']->id, 'mode' => 'READ_ONLY'], array_intersect_key($me['impersonation'], ['by' => 1, 'mode' => 1]));
        $sa['agent']->get('/me/ical-url')->assertStatus(404);
        $this->assertArrayNotHasKey('icalToken', $sa['agent']->get('/me/preferences')->json());
        // Sessão de impersonação somente leitura não passa da guarda em rotas de escrita.
        $sa['agent']->post('/auth/switch-tenant', ['tenantId' => $tenant->id])->assertStatus(403)->assertJsonPath('error.code', 'IMPERSONATION_READ_ONLY');
    }

    public function test_sessao_sem_vinculo_atual_pode_trocar_com_o_contexto_informado_por_me(): void
    {
        $a = $this->escritorio();
        $b = $this->escritorio();
        $userId = $a['user']->id;
        Membership::admin()->create(['tenantId' => $b['tenant']->id, 'userId' => $userId, 'profile' => 'COLLABORATOR', 'status' => 'ACTIVE']);
        $a['tenant']->update(['deletedAt' => Carbon::now()]);
        $a['agent']->get('/auth/me')->assertOk()->assertJsonPath('tenant', null);
        $ctx = ['X-Orvya-Context' => json_encode([$userId, null, 'APP', null])];
        $a['agent']->post('/auth/switch-tenant', ['tenantId' => $b['tenant']->id], $ctx)->assertStatus(204);
        $a['agent']->post('/auth/switch-tenant', ['tenantId' => $b['tenant']->id], $ctx)->assertStatus(409)->assertJsonPath('error.code', 'SESSION_CONTEXT_CHANGED');
        $a['agent']->post('/auth/logout', [], $ctx)->assertStatus(409)->assertJsonPath('error.code', 'SESSION_CONTEXT_CHANGED');
        $a['agent']->post('/me/onboarding/auth/me', [], $ctx)->assertStatus(409)->assertJsonPath('error.code', 'SESSION_CONTEXT_CHANGED');
        $a['agent']->get('/auth/me')->assertOk()->assertJsonPath('tenant.id', $b['tenant']->id);
    }

    public function test_switch_tenant_e_sessoes_do_usuario(): void
    {
        $a = $this->escritorio();
        $b = $this->escritorio();
        Membership::admin()->create(['tenantId' => $b['tenant']->id, 'userId' => $a['user']->id, 'profile' => 'COLLABORATOR', 'status' => 'ACTIVE', 'acceptedAt' => Carbon::now()]);
        $agent = $a['agent'];
        $agent->post('/auth/switch-tenant', ['tenantId' => $b['tenant']->id])->assertStatus(204);
        $agent->get('/auth/me')->assertJsonPath('tenant.id', $b['tenant']->id);
        $this->assertSame($b['tenant']->id, User::admin()->where('id', $a['user']->id)->value('lastTenantId'));
        $this->assertSame(1, TaskList::admin()->where('tenantId', $b['tenant']->id)->where('ownerId', $a['user']->id)->where('isDefault', true)->count());
        $outro = $this->escritorio();
        $agent->post('/auth/switch-tenant', ['tenantId' => $outro['tenant']->id])->assertStatus(404)->assertJsonPath('error.message', 'Escritório não encontrado.');

        $extra = AcessoAgent::guest($this);
        $extra->login($a['email'])->assertOk();
        $sessions = $agent->get('/auth/sessions')->assertOk()->json();
        $this->assertCount(2, $sessions);
        $this->assertSame(16, strlen($sessions[0]['id']));
        $current = array_values(array_filter($sessions, static fn ($s) => $s['current']));
        $this->assertCount(1, $current);
        $other = array_values(array_filter($sessions, static fn ($s) => ! $s['current']))[0];
        $agent->del('/auth/sessions/'.$other['id'])->assertStatus(204);
        $extra->get('/auth/me')->assertStatus(401);
        $agent->get('/auth/sessions')->assertOk()->assertJsonCount(1);
        $agent->del('/auth/sessions/naoexiste')->assertStatus(404)->assertJsonPath('error.message', 'Sessão não encontrada.');
    }

    /**
     * Quem não administra fica bloqueado no escritório em modo somente leitura (TENANT_BLOCKED), e a tela de bloqueio só
     * oferece "Sair". Se o novo login voltasse ao último escritório usado, a pessoa nunca chegaria aos outros.
     */
    public function test_login_nao_prende_quem_nao_administra_no_escritorio_bloqueado(): void
    {
        $a = $this->escritorio();
        $b = $this->escritorio();
        $m = $this->membro($a['tenant']->id, 'COLLABORATOR');
        Membership::admin()->create(['tenantId' => $b['tenant']->id, 'userId' => $m['user']->id, 'profile' => 'COLLABORATOR', 'status' => 'ACTIVE', 'acceptedAt' => Carbon::now()]);
        // O titular de A também participa de B, mas administra A: continua entrando em A, em modo somente leitura.
        Membership::admin()->create(['tenantId' => $b['tenant']->id, 'userId' => $a['user']->id, 'profile' => 'COLLABORATOR', 'status' => 'ACTIVE', 'acceptedAt' => Carbon::now()]);
        User::admin()->whereIn('id', [$m['user']->id, $a['user']->id])->update(['lastTenantId' => $a['tenant']->id]);
        Tenant::admin()->where('id', $a['tenant']->id)->update(['status' => 'TRIAL', 'trialEndsAt' => Carbon::now()->subDay()]);
        $m['agent']->get('/contacts')->assertStatus(403)->assertJsonPath('error.code', 'TENANT_BLOCKED');

        $guest = AcessoAgent::guest($this);
        $guest->login($m['email'])->assertOk()->assertJsonPath('redirectTo', '/app/workspace');
        $guest->get('/auth/me')->assertOk()->assertJsonPath('tenant.id', $b['tenant']->id);
        $guest->get('/contacts')->assertOk();
        $owner = AcessoAgent::guest($this);
        $owner->login($a['email'])->assertOk();
        $owner->get('/auth/me')->assertOk()->assertJsonPath('tenant.id', $a['tenant']->id)->assertJsonPath('tenant.readOnly', true);

        // Sem outro escritório disponível, o bloqueado continua sendo o escolhido: a tela de bloqueio orienta a pessoa.
        Membership::admin()->where('tenantId', $b['tenant']->id)->where('userId', $m['user']->id)->update(['status' => 'INACTIVE']);
        $again = AcessoAgent::guest($this);
        $again->login($m['email'])->assertOk();
        $again->get('/auth/me')->assertOk()->assertJsonPath('tenant.id', $a['tenant']->id)->assertJsonPath('tenant.readOnly', true);
        $again->get('/contacts')->assertStatus(403)->assertJsonPath('error.code', 'TENANT_BLOCKED');
    }

    public function test_acesso_por_portal_e_painel_e_bloqueio_sem_vinculo(): void
    {
        $portal = $this->escritorio();
        Membership::admin()->where('userId', $portal['user']->id)->update(['isCustomerPortal' => true]);
        AcessoAgent::guest($this)->login($portal['email'])->assertOk()->assertJsonPath('redirectTo', '/portal');

        $admin = $this->superAdmin();
        AcessoAgent::guest($this)->login($admin['email'])->assertOk()->assertJsonPath('redirectTo', '/superadmin');

        $sem = $this->escritorio();
        Membership::admin()->where('userId', $sem['user']->id)->update(['status' => 'INACTIVE']);
        AcessoAgent::guest($this)->login($sem['email'])->assertStatus(403)->assertJsonPath('error.code', 'NO_ACTIVE_MEMBERSHIP');
    }

    public function test_manutencao_barra_novos_logins_e_mantem_administradores(): void
    {
        $user = $this->escritorio();
        $sa = $this->superAdmin();
        $settings = app(SettingsService::class);
        Database::connection('admin')->beginTransaction();
        try {
            $settings->set('maintenance', ['enabled' => true, 'blockNonAdminLogin' => true, 'message' => '  Volta logo.  ']);
            AcessoAgent::guest($this)->login($user['email'])->assertStatus(503)->assertJsonPath('error.code', 'MAINTENANCE')->assertJsonPath('error.message', 'Volta logo.');
            AcessoAgent::guest($this)->login($sa['email'])->assertOk();
            $user['agent']->get('/auth/me')->assertOk();
        } finally {
            Database::connection('admin')->rollBack();
            $settings->invalidate('maintenance');
        }
    }

    public function test_login_com_senha_lida_antes_da_redefinicao_nao_abre_sessao(): void
    {
        ['email' => $email, 'user' => $user] = $this->escritorio();
        $novaHash = AuthService::hashPassword('Senha-Nova-Apos-Revogacao-2026!');
        $guest = AcessoAgent::guest($this);
        $armed = true;
        // Atua logo depois da leitura real do usuário, antes da transação que confere a credencial.
        Event::listen(QueryExecuted::class, static function (QueryExecuted $e) use (&$armed, $email, $novaHash) {
            if ($armed && $e->connectionName === 'admin' && str_contains($e->sql, 'from "User"') && in_array($email, $e->bindings, true)) {
                $armed = false;
                Database::connection('owner')->table('User')->where('email', $email)->update(['passwordHash' => $novaHash, 'passwordChangedAt' => Carbon::now()]);
            }
        });
        $guest->login($email)->assertStatus(401)->assertJsonPath('error.code', 'INVALID_CREDENTIALS');
        $guest->get('/auth/me')->assertStatus(401);
        $this->assertFalse($armed);
        AcessoAgent::guest($this)->login($email, 'Senha-Nova-Apos-Revogacao-2026!')->assertOk();
        $this->assertSame($novaHash, User::admin()->where('id', $user->id)->value('passwordHash'));
    }

    /** @return array{0: AcessoAgent, 1: User, 2: string} */
    private function operacaoComRevogacaoDuranteALeitura(string $revogacao): array
    {
        ['agent' => $agent, 'user' => $user, 'email' => $email] = $this->escritorio();
        User::admin()->where('id', $user->id)->update(['googleSub' => 'g-'.self::uid(), 'googleEmail' => $email]);
        $nova = 'Senha-Nova-Recuperada-2026!';
        $novaHash = AuthService::hashPassword($nova);
        $sessionId = Crypto::sha256($agent->cookies['orvya_sid']);
        $armed = true;
        // Atua depois da leitura real do usuário, antes da transação que confere a credencial.
        Event::listen(QueryExecuted::class, static function (QueryExecuted $e) use (&$armed, $user, $revogacao, $novaHash, $sessionId) {
            if ($armed && $e->connectionName === 'admin' && str_contains($e->sql, 'from "User"') && str_contains($e->sql, '"id" = ?') && in_array($user->id, $e->bindings, true)) {
                $armed = false;
                $owner = Database::connection('owner');
                if ($revogacao === 'reset') {
                    $owner->table('User')->where('id', $user->id)->update(['passwordHash' => $novaHash, 'passwordChangedAt' => Carbon::now()]);
                    $owner->table('Session')->where('userId', $user->id)->update(['revokedAt' => Carbon::now()]);
                } else {
                    $owner->table('Session')->where('id', $sessionId)->update(['revokedAt' => Carbon::now()]);
                }
            }
        });

        return [$agent, $user, $nova];
    }

    public static function revogacoes(): array
    {
        return [['reset'], ['logout']];
    }

    #[DataProvider('revogacoes')]
    public function test_troca_de_senha_respeita_revogacao_concluida_durante_a_verificacao(string $revogacao): void
    {
        [$agent, $user] = $this->operacaoComRevogacaoDuranteALeitura($revogacao);
        $hashes = User::admin()->where('id', $user->id)->value('passwordHash');
        $agent->put('/auth/password', ['currentPassword' => self::PASSWORD, 'newPassword' => 'Senha-Alterada-No-Perfil-2026!', 'confirm' => 'Senha-Alterada-No-Perfil-2026!'])->assertStatus(401);
        $this->assertSame(0, AuditLog::admin()->where('entityId', $user->id)->where('action', 'auth.password.change')->count());
        if ($revogacao === 'logout') {
            $this->assertSame($hashes, User::admin()->where('id', $user->id)->value('passwordHash'));
        }
        $agent->get('/auth/me')->assertStatus(401);
    }

    #[DataProvider('revogacoes')]
    public function test_desconexao_do_google_respeita_revogacao_concluida_durante_a_verificacao(string $revogacao): void
    {
        [$agent, $user] = $this->operacaoComRevogacaoDuranteALeitura($revogacao);
        $sub = User::admin()->where('id', $user->id)->value('googleSub');
        $agent->del('/auth/google/link', ['password' => self::PASSWORD])->assertStatus(401);
        $this->assertSame($sub, User::admin()->where('id', $user->id)->value('googleSub'));
        $this->assertSame(0, AuditLog::admin()->where('entityId', $user->id)->where('action', 'auth.google.unlink')->count());
        $agent->get('/auth/me')->assertStatus(401);
    }

    public function test_troca_de_senha_revalida_autoridade_da_impersonacao_e_preserva_o_uso_proprio(): void
    {
        $operator = $this->superAdmin();
        ['tenant' => $tenant] = $this->escritorio();
        $unrelated = AcessoAgent::guest($this);
        $unrelated->login($operator['email'])->assertOk();
        $userId = $operator['user']->id;
        $parentId = Crypto::sha256($operator['agent']->cookies['orvya_sid']);
        $token = Crypto::token(32);
        $endsAt = Carbon::now()->addMinutes(30);
        Session::admin()->create([
            'id' => Crypto::sha256($token), 'kind' => 'APP', 'userId' => $userId, 'tenantId' => $tenant->id, 'expiresAt' => $endsAt, 'absoluteExpiresAt' => $endsAt,
            'impersonatedBy' => $userId, 'impersonationMode' => 'READ_WRITE', 'impersonationReason' => 'Revisão sintética da alteração de senha', 'impersonationEndsAt' => $endsAt, 'parentSessionId' => $parentId,
        ]);
        $operator['agent']->cookies['orvya_sid'] = $token;
        $hash = User::admin()->where('id', $userId)->value('passwordHash');
        $nova = 'Senha-Operador-Atualizada-2026!';
        $body = ['currentPassword' => self::PASSWORD, 'newPassword' => $nova, 'confirm' => $nova];
        $armed = true;
        // A guarda já aprovou e a senha já foi conferida: o rebaixamento acontece quando a transação começa.
        Event::listen(TransactionBeginning::class, static function (TransactionBeginning $e) use (&$armed, $userId) {
            if ($armed && $e->connectionName === 'admin') {
                $armed = false;
                Database::connection('owner')->table('User')->where('id', $userId)->update(['platformRole' => 'SUPPORT']);
            }
        });
        $operator['agent']->put('/auth/password', $body)->assertStatus(401);
        $this->assertFalse($armed);
        $this->assertSame($hash, User::admin()->where('id', $userId)->value('passwordHash'));
        $this->assertSame(0, AuditLog::admin()->where('entityId', $userId)->where('action', 'auth.password.change')->count());

        // Controle positivo: com a autoridade restabelecida, o operador troca a própria senha sem perder a sessão pai.
        User::admin()->where('id', $userId)->update(['platformRole' => 'SUPER_ADMIN']);
        $operator['agent']->put('/auth/password', $body)->assertStatus(204);
        $operator['agent']->get('/auth/me')->assertOk();
        $unrelated->get('/auth/me')->assertStatus(401);
        $this->assertNull(Session::admin()->find($parentId)->revokedAt);
        AcessoAgent::guest($this)->login($operator['email'], $nova)->assertOk();
    }

    public function test_dois_tokens_de_redefinicao_so_o_primeiro_vale(): void
    {
        ['agent' => $agent, 'user' => $user, 'email' => $email] = $this->escritorio();
        $a = $this->tokenDeReset($user->id);
        $b = $this->tokenDeReset($user->id);
        $guest = AcessoAgent::guest($this);
        $guest->post('/auth/reset-password', ['token' => $a, 'password' => 'Senha-Recuperacao-A-2026!'])->assertStatus(204);
        $guest->post('/auth/reset-password', ['token' => $b, 'password' => 'Senha-Recuperacao-B-2026!'])->assertStatus(422)->assertJsonPath('error.code', 'TOKEN_INVALID');
        $this->assertSame(0, PasswordResetToken::admin()->where('userId', $user->id)->whereNull('usedAt')->count());
        $this->assertSame(1, AuditLog::admin()->where('entityId', $user->id)->where('action', 'auth.password.reset')->count());
        $agent->get('/auth/me')->assertStatus(401);
        AcessoAgent::guest($this)->login($email, 'Senha-Recuperacao-A-2026!')->assertOk();
        AcessoAgent::guest($this)->login($email)->assertStatus(401);
    }

    public function test_sessao_de_portal_acessa_auth_me_e_nao_entra_no_app(): void
    {
        $portal = $this->escritorio();
        Membership::admin()->where('userId', $portal['user']->id)->update(['isCustomerPortal' => true]);
        $guest = AcessoAgent::guest($this);
        $guest->login($portal['email'])->assertOk();
        $other = $this->escritorio();
        Membership::admin()->create(['tenantId' => $other['tenant']->id, 'userId' => $portal['user']->id, 'profile' => 'COLLABORATOR', 'status' => 'ACTIVE']);
        $me = $guest->get('/auth/me')->assertOk();
        $this->assertSame('PORTAL', $me->json('sessionKind'));
        $this->assertSame([], $me->json('memberships'));
        $this->assertArrayNotHasKey('icalToken', $me->json('preferences'));
        // O cliente do escritório não vê o plano, o consumo nem a assinatura do escritório; o id mantém a identidade da sessão.
        $this->assertNull($me->json('plan'));
        $this->assertSame(['id' => $portal['tenant']->id, 'name' => $portal['tenant']->name, 'status' => null, 'trialEndsAt' => null, 'trialDaysLeft' => null, 'readOnly' => false, 'subscriptionStatus' => null], $me->json('tenant'));
        $guest->get('/contacts')->assertStatus(404);
    }

    public function test_convite_lido_antes_da_redefinicao_nao_abre_sessao(): void
    {
        $subject = $this->escritorio();
        $office = $this->escritorio();
        ['token' => $token, 'membership' => $membership] = $this->conviteDe($office['tenant']->id, $subject['user']->id);
        $novaHash = AuthService::hashPassword('Senha-Nova-Apos-Revogacao-2026!');
        $armed = true;
        Event::listen(QueryExecuted::class, static function (QueryExecuted $e) use (&$armed, $membership, $subject, $novaHash) {
            if ($armed && $e->connectionName === 'admin' && str_contains($e->sql, 'from "Membership"') && str_contains($e->sql, 'inviteTokenHash')) {
                $armed = false;
                Database::connection('owner')->table('User')->where('id', $subject['user']->id)->update(['passwordHash' => $novaHash, 'passwordChangedAt' => Carbon::now()]);
                $membership->refresh();
            }
        });
        $guest = AcessoAgent::guest($this);
        $r = $guest->post('/auth/accept-invite', ['token' => $token, 'name' => 'Pessoa', 'password' => self::PASSWORD]);
        $this->assertSame(422, $r->status());
        $guest->get('/auth/me')->assertStatus(401);
        $this->assertSame('INVITED', Membership::admin()->find($membership->id)->status);
    }
}
