<?php

namespace Tests\Feature;

use App\Core\Services\GoogleOidcService;
use App\Core\Services\RateLimitService;
use App\Core\Services\SettingsService;
use App\Core\Support\Crypto;
use App\Models\Membership;
use App\Models\Session;
use App\Models\TenantAttribution;
use App\Models\User;
use App\Modules\Auth\GoogleAuthService;
use Closure;
use Illuminate\Http\Client\Request as ClientRequest;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as Database;
use Illuminate\Support\Facades\Http;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class GoogleAuthTest extends TestCase
{
    use AcessoFixtures;

    private const CLIENT_ID = 'orvya-teste.apps.googleusercontent.com';

    private const KID = 'kid-teste';

    private static ?\OpenSSLAsymmetricKey $google = null;

    private static ?\OpenSSLAsymmetricKey $intruder = null;

    /** @var array<string, array{nonce: string, challenge: string}> */
    private array $pendingNonce = [];

    /** @var list<array<string, string>> */
    private array $tokenCalls = [];

    protected function setUp(): void
    {
        parent::setUp();
        $config = ['private_key_bits' => 2048, 'private_key_type' => OPENSSL_KEYTYPE_RSA];
        self::$google ??= openssl_pkey_new($config);
        self::$intruder ??= openssl_pkey_new($config);
        $this->configurar();
    }

    protected function tearDown(): void
    {
        app(SettingsService::class)->set(GoogleOidcService::GOOGLE_SETTING_KEY, new \stdClass);
        parent::tearDown();
    }

    private function configurar(bool $enabled = true): void
    {
        app(SettingsService::class)->set(GoogleOidcService::GOOGLE_SETTING_KEY, $enabled ? ['enabled' => true, 'clientId' => self::CLIENT_ID, 'clientSecretEnc' => Crypto::encrypt('segredo-teste-1234'), 'secretLast4' => '1234'] : new \stdClass);
        app(GoogleOidcService::class)->resetKeys();
    }

    private static function b64(string $value): string
    {
        return rtrim(strtr(base64_encode($value), '+/', '-_'), '=');
    }

    private function assinar(array $claims, ?\OpenSSLAsymmetricKey $key = null, string $kid = self::KID): string
    {
        $body = self::b64(json_encode(['alg' => 'RS256', 'kid' => $kid, 'typ' => 'JWT'])).'.'.self::b64(json_encode($claims));
        openssl_sign($body, $signature, $key ?? self::$google, OPENSSL_ALGO_SHA256);

        return $body.'.'.self::b64($signature);
    }

    private function baseClaims(string $sub, string $email): Closure
    {
        return static fn (string $nonce) => [
            'iss' => 'https://accounts.google.com', 'aud' => self::CLIENT_ID, 'azp' => self::CLIENT_ID, 'sub' => $sub, 'email' => $email,
            'email_verified' => true, 'name' => 'Pessoa Google', 'nonce' => $nonce, 'iat' => time(), 'exp' => time() + 3600,
        ];
    }

    private ?Closure $claims = null;

    private array $opts = [];

    private bool $simulado = false;

    /** Simula o Google: JWKS e endpoint de token. Cada chamada troca as respostas do cenário. */
    private function simularGoogle(Closure $claims, array $opts = []): void
    {
        $this->claims = $claims;
        $this->opts = $opts;
        if ($this->simulado) {
            return;
        }
        $this->simulado = true;
        Http::fake(function (ClientRequest $request) {
            $claims = $this->claims;
            $opts = $this->opts;
            if ($request->url() === GoogleOidcService::GOOGLE_JWKS_URL) {
                $details = openssl_pkey_get_details(self::$google)['rsa'];

                return Http::response(['keys' => [['kty' => 'RSA', 'n' => self::b64($details['n']), 'e' => self::b64($details['e']), 'kid' => self::KID, 'alg' => 'RS256', 'use' => 'sig']]], 200, ['content-type' => 'application/json', 'cache-control' => 'public, max-age=600']);
            }
            if ($request->url() === GoogleOidcService::GOOGLE_TOKEN_URL) {
                parse_str($request->body(), $body);
                $this->tokenCalls[] = $body;
                if (isset($opts['beforeToken'])) {
                    $opts['beforeToken']();
                }
                if (isset($opts['tokenError'])) {
                    return Http::response(['error' => $opts['tokenError']], 400);
                }
                $pending = $this->pendingNonce[$body['code']] ?? null;

                return Http::response(['access_token' => 'at', 'id_token' => $this->assinar($claims($pending['nonce'] ?? ''), $opts['key'] ?? null), 'token_type' => 'Bearer', 'expires_in' => 3600], 200);
            }

            return Http::response('', 404);
        });
    }

    private function iniciar(AcessoAgent $agent, string $query = 'purpose=LOGIN'): string
    {
        $r = $agent->get("/auth/google/start?$query");
        $r->assertStatus(302);

        return (string) $r->headers->get('Location');
    }

    /** @return array{0: string, 1: array<string, string>} */
    private function concluir(AcessoAgent $agent, string $googleUrl, string $extra = ''): array
    {
        parse_str((string) parse_url($googleUrl, PHP_URL_QUERY), $q);
        $code = 'code-'.self::uid();
        $this->pendingNonce[$code] = ['nonce' => $q['nonce'], 'challenge' => $q['code_challenge']];
        $r = $agent->get("/auth/google/callback?code=$code&state={$q['state']}$extra");
        $r->assertStatus(302);
        $location = (string) $r->headers->get('Location');
        parse_str((string) parse_url($location, PHP_URL_QUERY), $back);

        return [$location, $back];
    }

    /** @return array{agent: AcessoAgent, started: TestResponse, claims: Closure, finish: Closure} */
    private function fluxoIdentidade(array $input = [], ?string $ip = null): array
    {
        $agent = AcessoAgent::guest($this);
        $agent->ip = $ip;
        $started = $agent->post('/auth/google/identity/start', $input);
        $started->assertOk();

        return [
            'agent' => $agent, 'started' => $started,
            'claims' => fn (?string $sub = null, ?string $email = null) => [...($this->baseClaims($sub ?? 'gis-'.self::uid(), $email ?? 'gis-'.self::uid().'@gmail.com'))($started->json('nonce')), 'aud' => GoogleOidcService::GOOGLE_IDENTITY_CLIENT_ID, 'azp' => GoogleOidcService::GOOGLE_IDENTITY_CLIENT_ID],
            'finish' => static fn (string $credential) => $agent->post('/auth/google/callback', ['credential' => $credential]),
        ];
    }

    public function test_gis_autentica_conta_vinculada_com_sessao_persistente_e_destino_interno(): void
    {
        ['user' => $user] = $this->escritorio();
        $sub = 'gis-'.self::uid();
        User::admin()->where('id', $user->id)->update(['googleSub' => $sub, 'googleEmail' => $user->email]);
        $flow = $this->fluxoIdentidade(['next' => '/app/contacts', 'remember' => true]);
        $this->assertSame(GoogleOidcService::GOOGLE_IDENTITY_CLIENT_ID, $flow['started']->json('clientId'));
        $this->assertGreaterThanOrEqual(32, strlen($flow['started']->json('nonce')));
        $cookie = collect($flow['started']->headers->getCookies())->first(fn ($c) => $c->getName() === GoogleAuthService::GOOGLE_IDENTITY_COOKIE);
        $this->assertTrue($cookie->isHttpOnly());
        $this->assertStringNotContainsString($flow['started']->json('nonce'), $cookie->getValue());
        $this->simularGoogle($this->baseClaims($sub, $user->email));
        $result = ($flow['finish'])($this->assinar(($flow['claims'])($sub, $user->email)));
        $result->assertOk()->assertJsonPath('redirectTo', '/app/contacts');
        $sid = collect($result->headers->getCookies())->first(fn ($c) => $c->getName() === 'orvya_sid');
        $this->assertGreaterThan(0, $sid->getMaxAge());
        $flow['agent']->get('/auth/me')->assertJsonPath('user.id', $user->id);
        $this->assertSame([], $this->tokenCalls);
        $reused = ($flow['finish'])($this->assinar(($flow['claims'])($sub, $user->email)));
        $this->assertStringContainsString('erroGoogle=sessao-expirada', $reused->json('redirectTo'));
    }

    /** Escritório atrás de um IP só: a tela de login pede um nonce a cada abertura, e a entrada certa não gasta tentativas. */
    public function test_gis_atende_mais_de_vinte_entradas_seguidas_do_mesmo_ip(): void
    {
        ['user' => $user] = $this->escritorio();
        $sub = 'gis-'.self::uid();
        User::admin()->where('id', $user->id)->update(['googleSub' => $sub, 'googleEmail' => $user->email]);
        config(['orvya.node_env' => 'development']); // na suíte os limites por IP ficam desligados
        $ip = '198.51.100.'.random_int(10, 250);
        $keys = ["google:identity:start:ip:$ip", "google:identity:verify:ip:$ip"];
        array_map([app(RateLimitService::class), 'reset'], $keys);
        try {
            for ($i = 1; $i <= 22; $i++) {
                $flow = $this->fluxoIdentidade(['next' => '/app/contacts', 'remember' => true], $ip);
                $this->simularGoogle($this->baseClaims($sub, $user->email));
                $this->assertSame('/app/contacts', ($flow['finish'])($this->assinar(($flow['claims'])($sub, $user->email)))->json('redirectTo'), "entrada $i");
            }
        } finally {
            array_map([app(RateLimitService::class), 'reset'], $keys);
        }
    }

    /** Como no navegador: a entrada certa pelos apps não gasta as tentativas dos colegas, e o erro continua contando. */
    #[DataProvider('entradasDoIphone')]
    public function test_app_do_iphone_atende_mais_de_vinte_entradas_seguidas_do_mesmo_ip(string $path): void
    {
        ['user' => $user] = $this->escritorio();
        $sub = 'g-'.self::uid();
        User::admin()->where('id', $user->id)->update(['googleSub' => $sub, 'googleEmail' => $user->email]);
        $this->simularGoogle($this->baseClaims($sub, $user->email));
        config(['orvya.node_env' => 'development']);
        $ip = '198.51.100.'.random_int(10, 250);
        $keys = ["google:app:start:ip:$ip", "google:app:verify:ip:$ip"];
        $enter = function (string $sub, string $email) use ($path, $ip): int {
            $agent = AcessoAgent::guest($this);
            $agent->ip = $ip;
            $nonce = (string) $agent->post('/auth/google/app/start')->assertOk()->json('nonce');

            return $agent->post("/auth/google/app/$path", ['idToken' => $this->assinar($this->claimsIos($nonce, $sub, $email))])->status();
        };
        array_map([app(RateLimitService::class), 'reset'], $keys);
        try {
            $this->assertSame(array_fill(0, 22, 200), array_map(fn () => $enter($sub, $user->email), range(1, 22)));
            // Outra conta Google com o e-mail de quem já tem conta: nunca entra.
            $this->assertSame([...array_fill(0, 20, 422), 429], array_map(fn () => $enter('g-'.self::uid(), $user->email), range(1, 21)));
        } finally {
            array_map([app(RateLimitService::class), 'reset'], $keys);
        }
    }

    /** @return array<string, array{string}> */
    public static function entradasDoIphone(): array
    {
        return ['entrar' => ['token'], 'continuar com o Google' => ['signup/start']];
    }

    public function test_android_atende_mais_de_vinte_entradas_seguidas_do_mesmo_ip(): void
    {
        ['user' => $user] = $this->escritorio();
        $sub = 'g-'.self::uid();
        User::admin()->where('id', $user->id)->update(['googleSub' => $sub, 'googleEmail' => $user->email]);
        $this->simularGoogle($this->baseClaims($sub, $user->email));
        config(['orvya.node_env' => 'development']);
        $ip = '198.51.100.'.random_int(10, 250);
        $keys = ["google:start:ip:$ip", "google:app:exchange:ip:$ip"];
        $verifier = Crypto::token(48);
        $exchange = function (string $code) use ($ip, $verifier): int {
            $app = AcessoAgent::guest($this);
            $app->ip = $ip;

            return $app->post('/auth/google/app/exchange', ['code' => $code, 'verifier' => $verifier])->status();
        };
        array_map([app(RateLimitService::class), 'reset'], $keys);
        try {
            for ($i = 1; $i <= 22; $i++) {
                $browser = AcessoAgent::guest($this);
                $browser->ip = $ip;
                [, $back] = $this->concluir($browser, $this->iniciar($browser, 'app=android&challenge='.self::s256($verifier)));
                $this->assertSame(200, $exchange($back['code'] ?? 'x'), "entrada $i");
            }
            $this->assertSame([...array_fill(0, 20, 422), 429], array_map(fn () => $exchange(Crypto::token(32)), range(1, 21)));
        } finally {
            array_map([app(RateLimitService::class), 'reset'], $keys);
        }
    }

    public static function casosInvalidos(): array
    {
        return [['signature'], ['audience'], ['issuer'], ['nonce'], ['expiration'], ['email']];
    }

    #[DataProvider('casosInvalidos')]
    public function test_gis_recusa_token_invalido_sem_criar_sessao(string $kind): void
    {
        $flow = $this->fluxoIdentidade();
        $claims = ($flow['claims'])();
        match ($kind) {
            'audience' => $claims['aud'] = 'outro-client.apps.googleusercontent.com',
            'issuer' => $claims['iss'] = 'https://attacker.example',
            'nonce' => $claims['nonce'] = 'nonce-de-outro-navegador',
            'expiration' => $claims['exp'] = time() - 120,
            'email' => $claims['email_verified'] = false,
            default => null,
        };
        $this->simularGoogle($this->baseClaims('unused', 'unused@gmail.com'));
        $result = ($flow['finish'])($this->assinar($claims, $kind === 'signature' ? self::$intruder : null));
        $this->assertStringContainsString('erroGoogle=', $result->json('redirectTo'));
        $this->assertArrayNotHasKey('orvya_sid', $flow['agent']->cookies);
        $flow['agent']->get('/auth/me')->assertStatus(401);
    }

    public function test_gis_so_um_callback_consome_o_nonce_mesmo_com_copia_do_cookie(): void
    {
        ['user' => $user] = $this->escritorio();
        $sub = 'gis-'.self::uid();
        User::admin()->where('id', $user->id)->update(['googleSub' => $sub, 'googleEmail' => $user->email]);
        $flow = $this->fluxoIdentidade();
        $this->simularGoogle($this->baseClaims($sub, $user->email));
        $credential = $this->assinar(($flow['claims'])($sub, $user->email));
        $before = Session::admin()->where('userId', $user->id)->count();
        $clone = AcessoAgent::guest($this);
        $clone->cookies[GoogleAuthService::GOOGLE_IDENTITY_COOKIE] = $flow['agent']->cookies[GoogleAuthService::GOOGLE_IDENTITY_COOKIE];
        $first = ($flow['finish'])($credential);
        $second = $clone->post('/auth/google/callback', ['credential' => $credential]);
        $this->assertSame('/app/workspace', $first->json('redirectTo'));
        $this->assertStringContainsString('erroGoogle=limite', $second->json('redirectTo'));
        $this->assertSame($before + 1, Session::admin()->where('userId', $user->id)->count());
    }

    public function test_gis_exige_csrf_e_estado_do_navegador_e_respeita_a_desativacao(): void
    {
        $this->configurar(false);
        $agent = AcessoAgent::guest($this);
        $agent->post('/auth/google/identity/start', [], [], false)->assertStatus(403);
        $agent->post('/auth/google/identity/start')->assertStatus(422)->assertJsonPath('error.code', 'GOOGLE_DISABLED');
        $this->assertStringContainsString('erroGoogle=sessao-expirada', $agent->post('/auth/google/callback', ['credential' => 'fake.jwt.value'])->json('redirectTo'));
        $this->configurar();
        $flow = $this->fluxoIdentidade();
        $this->configurar(false);
        $this->assertStringContainsString('erroGoogle=indisponivel', ($flow['finish'])('fake.jwt.value')->json('redirectTo'));
    }

    public function test_gis_novo_usuario_segue_para_o_cadastro_e_next_externo_e_descartado(): void
    {
        $flow = $this->fluxoIdentidade(['next' => 'https://attacker.example']);
        $this->simularGoogle($this->baseClaims('unused', 'unused@gmail.com'));
        $result = ($flow['finish'])($this->assinar(($flow['claims'])()));
        $result->assertJsonPath('redirectTo', '/signup?google=1&aviso=sem-conta');
        $this->assertArrayHasKey(GoogleAuthService::GOOGLE_SIGNUP_COOKIE, $flow['agent']->cookies);
        $this->assertArrayNotHasKey('orvya_sid', $flow['agent']->cookies);
    }

    public function test_sem_credenciais_o_botao_volta_ao_login(): void
    {
        $this->configurar(false);
        $agent = AcessoAgent::guest($this);
        $this->assertSame('http://localhost:5173/login?erroGoogle=indisponivel', $this->iniciar($agent));
    }

    public function test_inicio_pede_so_openid_email_profile_com_state_nonce_e_pkce(): void
    {
        $agent = AcessoAgent::guest($this);
        $r = $agent->get('/auth/google/start?purpose=LOGIN');
        $r->assertStatus(302);
        $url = (string) $r->headers->get('Location');
        $parts = parse_url($url);
        $this->assertSame('https://accounts.google.com/o/oauth2/v2/auth', $parts['scheme'].'://'.$parts['host'].$parts['path']);
        parse_str($parts['query'], $q);
        $this->assertSame('openid email profile', $q['scope']);
        $this->assertSame(self::CLIENT_ID, $q['client_id']);
        $this->assertSame('http://localhost:5173/api/v1/auth/google/callback', $q['redirect_uri']);
        $this->assertSame('S256', $q['code_challenge_method']);
        $this->assertGreaterThanOrEqual(32, strlen($q['state']));
        $this->assertGreaterThanOrEqual(32, strlen($q['nonce']));
        $this->assertArrayNotHasKey('access_type', $q);
        $this->assertStringContainsString('no-store', $r->headers->get('Cache-Control'));
        $cookie = collect($r->headers->getCookies())->first(fn ($c) => $c->getName() === GoogleAuthService::OAUTH_COOKIE);
        $this->assertTrue($cookie->isHttpOnly());
        $this->assertSame('/api/v1/auth/google', $cookie->getPath());
        $this->assertStringNotContainsString($q['state'], $cookie->getValue());
    }

    public function test_conta_vinculada_entra_no_escritorio_pkce_conferido_e_state_de_uso_unico(): void
    {
        ['user' => $user, 'tenant' => $tenant] = $this->escritorio();
        $sub = 'g-'.self::uid();
        User::admin()->where('id', $user->id)->update(['googleSub' => $sub, 'googleEmail' => $user->email]);
        $this->simularGoogle($this->baseClaims($sub, 'outro-'.self::uid().'@gmail.com'));
        $agent = AcessoAgent::guest($this);
        $url = $this->iniciar($agent, 'purpose=LOGIN&remember=1');
        [$location] = $this->concluir($agent, $url);
        $this->assertSame('/app/workspace', parse_url($location, PHP_URL_PATH));
        $verifier = $this->tokenCalls[0]['code_verifier'];
        $this->assertSame(array_values($this->pendingNonce)[0]['challenge'], rtrim(strtr(base64_encode(hash('sha256', $verifier, true)), '+/', '-_'), '='));
        $this->assertSame('http://localhost:5173/api/v1/auth/google/callback', $this->tokenCalls[0]['redirect_uri']);
        $me = $agent->get('/auth/me')->assertOk();
        $this->assertSame($tenant->id, $me->json('tenant.id'));
        $this->assertStringEndsWith('@gmail.com', $me->json('user.google.email'));
        $this->assertTrue(User::admin()->find($user->id)->googleEmail !== $user->email);
        parse_str((string) parse_url($url, PHP_URL_QUERY), $q);
        $again = $agent->get("/auth/google/callback?code=x&state={$q['state']}");
        $this->assertSame('http://localhost:5173/login?erroGoogle=sessao-expirada', $again->headers->get('Location'));
    }

    private function claimsIos(string $nonce, string $sub, string $email): array
    {
        $ios = (string) config('orvya.google.ios_client_id');

        return [...($this->baseClaims($sub, $email))($nonce), 'aud' => $ios, 'azp' => $ios];
    }

    public function test_app_do_iphone_entra_com_o_token_do_cliente_ios_e_nonce_de_uso_unico(): void
    {
        ['user' => $user, 'tenant' => $tenant] = $this->escritorio();
        $sub = 'g-'.self::uid();
        User::admin()->where('id', $user->id)->update(['googleSub' => $sub, 'googleEmail' => $user->email]);
        $this->simularGoogle($this->baseClaims($sub, $user->email));
        $app = AcessoAgent::guest($this);
        $start = $app->post('/auth/google/app/start')->assertOk();
        $this->assertSame(config('orvya.google.ios_client_id'), $start->json('clientId'));
        $token = $this->assinar($this->claimsIos($start->json('nonce'), $sub, 'novo-'.self::uid().'@gmail.com'));
        $app->post('/auth/google/app/token', ['idToken' => $token])->assertOk()->assertJsonPath('redirectTo', '/app/workspace');
        $this->assertSame($tenant->id, $app->get('/auth/me')->assertOk()->json('tenant.id'));
        $this->assertTrue((bool) Session::admin()->where('userId', $user->id)->latest('createdAt')->value('remember'));
        $this->assertStringEndsWith('@gmail.com', User::admin()->find($user->id)->googleEmail);
        // O mesmo token de novo (outro aparelho, replay): o nonce já foi consumido.
        AcessoAgent::guest($this)->post('/auth/google/app/token', ['idToken' => $token])
            ->assertStatus(422)->assertJsonPath('error.code', 'GOOGLE_LOGIN_FAILED')->assertJsonPath('error.details.reason', 'sessao-expirada');
    }

    /** O app novo se identifica (`X-Orvya-App`): a sessão vale até o limite absoluto. No antigo, termina em 12 h sem uso. */
    public function test_entrada_com_o_google_pelo_app_novo_vale_ate_o_limite_absoluto(): void
    {
        ['user' => $user] = $this->escritorio();
        $sub = 'g-'.self::uid();
        User::admin()->where('id', $user->id)->update(['googleSub' => $sub, 'googleEmail' => $user->email]);
        $this->simularGoogle($this->baseClaims($sub, $user->email));
        $enter = function (array $headers) use ($sub, $user): Session {
            $app = AcessoAgent::guest($this);
            $token = $this->assinar($this->claimsIos($app->post('/auth/google/app/start')->assertOk()->json('nonce'), $sub, $user->email));
            $app->post('/auth/google/app/token', ['idToken' => $token], $headers)->assertOk();

            return Session::admin()->findOrFail(Crypto::sha256($app->cookies['orvya_sid']));
        };

        $new = $enter(['X-Orvya-App' => 'ios/2.0.0']);
        $this->assertTrue($new->expiresAt->eq($new->absoluteExpiresAt));
        $this->assertEqualsWithDelta(30 * 86400, $new->createdAt->diffInSeconds($new->expiresAt), 5);
        $old = $enter(['User-Agent' => 'Orvya/1.0.14 (iPhone; iOS 18.2)']);
        $this->assertEqualsWithDelta(12 * 3600, $old->createdAt->diffInSeconds($old->expiresAt), 5);
    }

    public function test_app_do_iphone_recusa_outro_cliente_conta_sem_vinculo_e_nao_cadastra(): void
    {
        ['user' => $user] = $this->escritorio();
        $this->simularGoogle($this->baseClaims('x', 'x@gmail.com'));
        $app = AcessoAgent::guest($this);
        $nonce = fn () => $app->post('/auth/google/app/start')->assertOk()->json('nonce');
        $reason = fn (string $token) => $app->post('/auth/google/app/token', ['idToken' => $token])->assertStatus(422)->json('error.details.reason');

        // Token emitido para o cliente da web (ou de outro app): audiência errada.
        $this->assertSame('falhou', $reason($this->assinar(($this->baseClaims('g-'.self::uid(), 'a-'.self::uid().'@gmail.com'))($nonce()))));
        // Assinado por outra chave.
        $this->assertSame('falhou', $reason($this->assinar($this->claimsIos($nonce(), 'g-'.self::uid(), 'b-'.self::uid().'@gmail.com'), self::$intruder)));
        // Nonce que o servidor não emitiu.
        $this->assertSame('sessao-expirada', $reason($this->assinar($this->claimsIos('inventado', 'g-'.self::uid(), 'c-'.self::uid().'@gmail.com'))));
        // Conta Google sem conta Orvya: nem com o cadastro aberto o app cadastra escritório.
        $settings = app(SettingsService::class);
        Database::connection('admin')->beginTransaction();
        try {
            $settings->set('signup.enabled', true);
            $this->assertSame('sem-conta', $reason($this->assinar($this->claimsIos($nonce(), 'g-'.self::uid(), 'novo-'.self::uid().'@gmail.com'))));
        } finally {
            Database::connection('admin')->rollBack();
            $settings->invalidate('signup.enabled');
        }
        // E-mail já cadastrado sem vínculo: nunca é ligado automaticamente.
        $this->assertSame('vinculo-necessario', $reason($this->assinar($this->claimsIos($nonce(), 'g-'.self::uid(), $user->email))));
        $app->get('/auth/me')->assertStatus(401);

        $this->configurar(false);
        $app->post('/auth/google/app/start')->assertStatus(422)->assertJsonPath('error.code', 'GOOGLE_DISABLED');
    }

    public function test_app_do_iphone_cadastra_escritorio_com_o_google_e_a_conta_ligada_entra_direto(): void
    {
        ['user' => $user] = $this->escritorio();
        $email = 'novo-'.self::uid().'@gmail.com';
        $sub = 'g-'.self::uid();
        $this->simularGoogle($this->baseClaims($sub, $email));
        $app = AcessoAgent::guest($this);
        $nonce = fn (AcessoAgent $agent) => $agent->post('/auth/google/app/start')->assertOk()->json('nonce');
        $reason = fn (string $token) => $app->post('/auth/google/app/signup/start', ['idToken' => $token])->assertStatus(422)->json('error.details.reason');

        // Token do cliente da web (audiência errada), nonce que o servidor não emitiu e e-mail já cadastrado sem vínculo.
        $this->assertSame('falhou', $reason($this->assinar(($this->baseClaims($sub, $email))($nonce($app)))));
        $this->assertSame('sessao-expirada', $reason($this->assinar($this->claimsIos('inventado', $sub, $email))));
        $this->assertSame('vinculo-necessario', $reason($this->assinar($this->claimsIos($nonce($app), 'g-'.self::uid(), $user->email))));

        // Sem conta: a identidade volta cifrada no corpo, sem sessão.
        $start = $app->post('/auth/google/app/signup/start', ['idToken' => $this->assinar($this->claimsIos($nonce($app), $sub, $email))])
            ->assertOk()->assertJsonPath('signup.email', $email)->assertJsonPath('signup.name', 'Pessoa Google');
        $this->assertNull($start->json('redirectTo'));
        $signupToken = (string) $start->json('signup.token');
        $app->get('/auth/me')->assertStatus(401);

        // A identidade cifrada com outra etiqueta do AES-GCM: o servidor não a abre e não cadastra.
        $parts = explode(':', $signupToken);
        $parts[2] = base64_encode(random_bytes(16));
        $app->post('/auth/google/app/signup', ['signupToken' => implode(':', $parts), 'name' => 'Pessoa Google', 'phone' => '(45) 99999-1234'])
            ->assertStatus(422)->assertJsonPath('error.code', 'GOOGLE_SIGNUP_EXPIRED');

        $app->post('/auth/google/app/signup', ['signupToken' => $signupToken, 'name' => 'Pessoa Google', 'phone' => '(45) 99999-1234', 'origin' => ['utm_source' => 'ios-app']])
            ->assertStatus(201)->assertJsonPath('redirectTo', '/app/workspace');
        $me = $app->get('/auth/me')->assertOk();
        $this->assertSame($email, $me->json('user.email'));
        $this->assertSame('TRIAL', $me->json('tenant.status'));
        $created = User::admin()->where('email', $email)->firstOrFail();
        $this->assertSame([$sub, '45999991234'], [$created->googleSub, $created->phone]);
        $attribution = TenantAttribution::admin()->where('tenantId', $created->lastTenantId)->firstOrFail();
        $this->assertSame(['ios-app', 'GOOGLE'], [$attribution->utmSource, $attribution->channel]);
        // A sessão do cadastro pelo app é a longa ("Lembrar de mim"), como no login pelo app.
        $this->assertSame([true], Session::admin()->where('userId', $created->id)->pluck('remember')->map(fn ($v) => (bool) $v)->all());

        // A mesma identidade não cadastra de novo.
        AcessoAgent::guest($this)->post('/auth/google/app/signup', ['signupToken' => $signupToken, 'name' => 'Outra Pessoa', 'phone' => '(45) 99999-1234'])
            ->assertStatus(409)->assertJsonPath('error.code', 'GOOGLE_ACCOUNT_EXISTS');

        // Conta ligada: "Continuar com o Google" entra direto.
        $again = AcessoAgent::guest($this);
        $again->post('/auth/google/app/signup/start', ['idToken' => $this->assinar($this->claimsIos($nonce($again), $sub, $email))])
            ->assertOk()->assertJsonPath('redirectTo', '/app/workspace');
        $this->assertSame($email, $again->get('/auth/me')->assertOk()->json('user.email'));

        // Cadastro fechado: sem conta, "sem-conta", como no login.
        $settings = app(SettingsService::class);
        Database::connection('admin')->beginTransaction();
        try {
            $settings->set('signup.enabled', false);
            $closed = AcessoAgent::guest($this);
            $closed->post('/auth/google/app/signup/start', ['idToken' => $this->assinar($this->claimsIos($nonce($closed), 'g-'.self::uid(), 'outro-'.self::uid().'@gmail.com'))])
                ->assertStatus(422)->assertJsonPath('error.details.reason', 'sem-conta');
        } finally {
            Database::connection('admin')->rollBack();
            $settings->invalidate('signup.enabled');
        }
    }

    public function test_rejeita_state_e_tokens_invalidos(): void
    {
        ['user' => $user] = $this->escritorio();
        $sub = 'g-'.self::uid();
        User::admin()->where('id', $user->id)->update(['googleSub' => $sub]);
        $this->simularGoogle($this->baseClaims($sub, $user->email));
        $agent = AcessoAgent::guest($this);
        $this->iniciar($agent);
        $r = $agent->get('/auth/google/callback?code=abc&state=forjado');
        $this->assertSame('http://localhost:5173/login?erroGoogle=falhou', $r->headers->get('Location'));
        $this->assertSame([], $this->tokenCalls);

        $base = $this->baseClaims($sub, $user->email);
        $casos = [
            ['nonce', static fn ($n) => [...$base($n), 'nonce' => 'outro'], null, 'falhou'],
            ['aud', static fn ($n) => [...$base($n), 'aud' => 'outro.apps.googleusercontent.com', 'azp' => 'outro.apps.googleusercontent.com'], null, 'falhou'],
            ['iss', static fn ($n) => [...$base($n), 'iss' => 'https://evil.example'], null, 'falhou'],
            ['exp', static fn ($n) => [...$base($n), 'exp' => time() - 600], null, 'falhou'],
            ['assinatura', $base, self::$intruder, 'falhou'],
            ['email_verified', static fn ($n) => [...$base($n), 'email_verified' => false], null, 'email-nao-verificado'],
        ];
        foreach ($casos as [$label, $claims, $key, $code]) {
            $this->simularGoogle($claims, ['key' => $key]);
            $a = AcessoAgent::guest($this);
            [, $back] = $this->concluir($a, $this->iniciar($a));
            $this->assertSame($code, $back['erroGoogle'] ?? null, $label);
            $a->get('/auth/me')->assertStatus(401);
        }

        // Usuário cancelou na tela do Google.
        $a = AcessoAgent::guest($this);
        parse_str((string) parse_url($this->iniciar($a), PHP_URL_QUERY), $q);
        $r = $a->get("/auth/google/callback?error=access_denied&state={$q['state']}");
        $this->assertSame('http://localhost:5173/login?erroGoogle=cancelado', $r->headers->get('Location'));
    }

    public function test_email_ja_cadastrado_sem_vinculo_nunca_e_vinculado_automaticamente(): void
    {
        ['user' => $user] = $this->escritorio();
        $this->simularGoogle($this->baseClaims('g-'.self::uid(), $user->email));
        $agent = AcessoAgent::guest($this);
        [, $back] = $this->concluir($agent, $this->iniciar($agent));
        $this->assertSame('vinculo-necessario', $back['erroGoogle']);
        $agent->get('/auth/me')->assertStatus(401);
        $this->assertNull(User::admin()->find($user->id)->googleSub);
    }

    public function test_conta_google_sem_cadastro_com_cadastro_fechado(): void
    {
        $settings = app(SettingsService::class);
        $email = 'novo-'.self::uid().'@gmail.com';
        $this->simularGoogle($this->baseClaims('g-'.self::uid(), $email));
        Database::connection('admin')->beginTransaction();
        try {
            $settings->set('signup.enabled', false);
            $agent = AcessoAgent::guest($this);
            [, $back] = $this->concluir($agent, $this->iniciar($agent));
            $this->assertSame('sem-conta', $back['erroGoogle']);
            $this->assertSame('http://localhost:5173/signup?erroGoogle=cadastro-desativado', $this->iniciar(AcessoAgent::guest($this), 'purpose=SIGNUP'));
        } finally {
            Database::connection('admin')->rollBack();
            $settings->invalidate('signup.enabled');
        }
    }

    public function test_cadastro_com_google_quando_aberto(): void
    {
        $email = 'novo-'.self::uid().'@gmail.com';
        $sub = 'g-'.self::uid();
        $this->simularGoogle($this->baseClaims($sub, $email));
        $agent = AcessoAgent::guest($this);
        [$location] = $this->concluir($agent, $this->iniciar($agent));
        $this->assertSame('/signup?google=1&aviso=sem-conta', substr($location, strlen('http://localhost:5173')));
        $agent->get('/auth/google/signup')->assertOk()->assertExactJson(['email' => $email, 'name' => 'Pessoa Google']);
        $r = $agent->post('/auth/google/signup', ['officeName' => 'Escritório '.self::uid(), 'name' => 'Pessoa Google', 'phone' => '(45) 99999-1234', 'attribution' => ['sources' => ['GOOGLE'], 'other' => '']]);
        $r->assertStatus(201)->assertJsonPath('redirectTo', '/app/workspace');
        $this->assertSame(['45999991234', null], [User::admin()->where('email', $email)->value('phone'), User::admin()->where('email', $email)->value('phoneVerifiedAt')]);
        $this->assertArrayNotHasKey('conversions', $r->json());
        $me = $agent->get('/auth/me')->assertOk();
        $this->assertSame($email, $me->json('user.email'));
        $this->assertArrayNotHasKey('gender', $me->json('user'));
        $this->assertSame('TRIAL', $me->json('tenant.status'));
        // O cookie da identidade pendente é de uso único.
        $agent->post('/auth/google/signup', ['officeName' => 'Outro', 'name' => 'Pessoa', 'attribution' => ['sources' => ['GOOGLE'], 'other' => '']])->assertStatus(422)->assertJsonPath('error.code', 'GOOGLE_SIGNUP_EXPIRED');
        // A senha aleatória não permite entrar por e-mail e senha.
        AcessoAgent::guest($this)->login($email, 'qualquer-senha-123')->assertStatus(401);
        // Novo login com Google entra direto.
        $a2 = AcessoAgent::guest($this);
        [$l2] = $this->concluir($a2, $this->iniciar($a2));
        $this->assertSame('/app/workspace', parse_url($l2, PHP_URL_PATH));
        $this->assertNull(User::admin()->where('email', $email)->value('passwordChangedAt'));
    }

    /** Celular opcional (12/2026): o cadastro pelo Google cria o escritório sem o número, como o cadastro por e-mail. */
    public function test_cadastro_com_google_sem_celular_cria_o_escritorio(): void
    {
        $email = 'sem-celular-'.self::uid().'@gmail.com';
        $this->simularGoogle($this->baseClaims('g-'.self::uid(), $email));
        $agent = AcessoAgent::guest($this);
        $this->concluir($agent, $this->iniciar($agent));
        $agent->post('/auth/google/signup', ['officeName' => 'Escritório '.self::uid(), 'name' => 'Pessoa Google'])
            ->assertStatus(201)->assertJsonPath('redirectTo', '/app/workspace');
        $agent->get('/auth/me')->assertOk()->assertJsonPath('user.phone', null)->assertJsonPath('user.phoneVerifiedAt', null);
        $this->assertNull(User::admin()->where('email', $email)->value('phone'));
    }

    public function test_cadastro_com_google_guarda_a_origem_no_servidor_antes_de_sair_para_o_google(): void
    {
        $email = 'origem-'.self::uid().'@gmail.com';
        $this->simularGoogle($this->baseClaims('g-'.self::uid(), $email));
        $agent = AcessoAgent::guest($this);
        $this->concluir($agent, $this->iniciar($agent, 'purpose=SIGNUP&gclid=TESTE&utm_source=google&lp=/recursos/publicacoes&src=google.com&ts=2026-11-18T14:03:00Z'));
        // A origem guardada no servidor vale mais que a enviada pela tela (que perdeu a URL ao ir ao Google).
        $r = $agent->post('/auth/google/signup', ['officeName' => 'Escritório '.self::uid(), 'name' => 'Pessoa Google', 'phone' => '(45) 99999-1234', 'attribution' => ['sources' => ['GOOGLE'], 'other' => ''], 'origin' => ['utm_source' => 'outra']]);
        $r->assertStatus(201);
        $a = TenantAttribution::admin()->where('tenantId', User::admin()->where('email', $email)->value('lastTenantId'))->firstOrFail();
        $this->assertSame(['TESTE', 'google', '/recursos/publicacoes', 'google.com', 'GOOGLE'], [$a->gclid, $a->utmSource, $a->landingPage, $a->referrerDomain, $a->channel]);
        $this->assertSame('2026-11-18T14:03:00', $a->arrivedAt->utc()->format('Y-m-d\TH:i:s'));

        // Sem origem guardada (popup ou One Tap), vale a que a tela enviou.
        $other = 'popup-'.self::uid().'@gmail.com';
        $this->simularGoogle($this->baseClaims('g-'.self::uid(), $other));
        $b = AcessoAgent::guest($this);
        $this->concluir($b, $this->iniciar($b));
        $b->post('/auth/google/signup', ['officeName' => 'Escritório '.self::uid(), 'name' => 'Pessoa Popup', 'phone' => '(45) 99999-1234', 'attribution' => ['sources' => ['GOOGLE'], 'other' => ''], 'origin' => ['utm_source' => 'instagram', 'utm_medium' => 'bio']])->assertStatus(201);
        $c = TenantAttribution::admin()->where('tenantId', User::admin()->where('email', $other)->value('lastTenantId'))->firstOrFail();
        $this->assertSame(['instagram', 'bio', null], [$c->utmSource, $c->utmMedium, $c->gclid]);
    }

    public function test_meu_perfil_conecta_a_conta_google_com_a_senha_atual(): void
    {
        $owner = $this->escritorio();
        $intruder = $this->escritorio();
        $owner['agent']->post('/auth/google/link', ['password' => 'errada'])->assertStatus(422);
        $start = $owner['agent']->post('/auth/google/link', ['password' => self::PASSWORD]);
        $start->assertOk();
        parse_str((string) parse_url($start->json('url'), PHP_URL_QUERY), $g);
        $this->assertSame($owner['email'], $g['login_hint']);
        $oauthCookie = $owner['agent']->cookies[GoogleAuthService::OAUTH_COOKIE];

        // A sessão de outro usuário com o cookie do fluxo não consegue vincular a conta.
        $sub = 'g-'.self::uid();
        $this->simularGoogle($this->baseClaims($sub, 'pessoal-'.self::uid().'@gmail.com'));
        $code = 'code-'.self::uid();
        $this->pendingNonce[$code] = ['nonce' => $g['nonce'], 'challenge' => ''];
        $other = $intruder['agent'];
        $other->cookies[GoogleAuthService::OAUTH_COOKIE] = $oauthCookie;
        $stolen = $other->get("/auth/google/callback?code=$code&state={$g['state']}");
        $this->assertSame('http://localhost:5173/app/profile/security?erroGoogle=sessao-expirada', $stolen->headers->get('Location'));
        $this->assertNull(User::admin()->find($owner['user']->id)->googleSub);
        $this->assertNull(User::admin()->find($intruder['user']->id)->googleSub);

        // O próprio usuário conclui.
        $again = $owner['agent']->post('/auth/google/link', ['password' => self::PASSWORD]);
        parse_str((string) parse_url($again->json('url'), PHP_URL_QUERY), $g2);
        $code2 = 'code-'.self::uid();
        $this->pendingNonce[$code2] = ['nonce' => $g2['nonce'], 'challenge' => ''];
        $done = $owner['agent']->get("/auth/google/callback?code=$code2&state={$g2['state']}");
        $this->assertSame('http://localhost:5173/app/profile/security?google=conectada', $done->headers->get('Location'));
        $this->assertSame($sub, User::admin()->find($owner['user']->id)->googleSub);
        $owner['agent']->get('/auth/me')->assertOk();

        // A mesma conta Google não pode ser ligada a um segundo usuário.
        $third = $this->escritorio();
        $s3 = $third['agent']->post('/auth/google/link', ['password' => self::PASSWORD]);
        parse_str((string) parse_url($s3->json('url'), PHP_URL_QUERY), $g3);
        $code3 = 'code-'.self::uid();
        $this->pendingNonce[$code3] = ['nonce' => $g3['nonce'], 'challenge' => ''];
        $dup = $third['agent']->get("/auth/google/callback?code=$code3&state={$g3['state']}");
        $this->assertSame('http://localhost:5173/app/profile/security?erroGoogle=conta-ligada', $dup->headers->get('Location'));

        // Login com Google e, depois de desconectar, não entra mais; e-mail e senha seguem funcionando.
        $a = AcessoAgent::guest($this);
        [$l] = $this->concluir($a, $this->iniciar($a));
        $this->assertSame('/app/workspace', parse_url($l, PHP_URL_PATH));
        $owner['agent']->del('/auth/google/link', ['password' => 'errada'])->assertStatus(422);
        $owner['agent']->del('/auth/google/link', ['password' => self::PASSWORD])->assertStatus(204);
        $a->get('/auth/me')->assertStatus(401);
        // A conta deixa de estar ligada: com o cadastro aberto na base de testes, segue para o cadastro, sem sessão.
        $b = AcessoAgent::guest($this);
        [$destino] = $this->concluir($b, $this->iniciar($b));
        $this->assertSame('/signup?google=1&aviso=sem-conta', substr($destino, strlen('http://localhost:5173')));
        $b->get('/auth/me')->assertStatus(401);
        AcessoAgent::guest($this)->login($owner['email'])->assertOk();
    }

    public function test_retorno_de_vinculacao_revalida_sessao_revogada_durante_a_troca_do_codigo(): void
    {
        $owner = $this->escritorio();
        $start = $owner['agent']->post('/auth/google/link', ['password' => self::PASSWORD]);
        parse_str((string) parse_url($start->json('url'), PHP_URL_QUERY), $g);
        $code = 'code-'.self::uid();
        $this->pendingNonce[$code] = ['nonce' => $g['nonce'], 'challenge' => ''];
        $sessionId = Crypto::sha256($owner['agent']->cookies['orvya_sid']);
        $this->simularGoogle($this->baseClaims('g-'.self::uid(), $owner['email']), ['beforeToken' => static fn () => Session::admin()->where('id', $sessionId)->update(['revokedAt' => Carbon::now()])]);
        $done = $owner['agent']->get("/auth/google/callback?code=$code&state={$g['state']}");
        $this->assertSame('http://localhost:5173/app/profile/security?erroGoogle=sessao-expirada', $done->headers->get('Location'));
        $this->assertNull(User::admin()->find($owner['user']->id)->googleSub);
        $owner['agent']->get('/auth/me')->assertStatus(401);
    }

    public function test_convite_aceita_com_o_google_do_mesmo_email_e_recusa_email_diferente(): void
    {
        $owner = $this->escritorio();
        $email = 'convidado-'.self::uid().'@gmail.com';
        $invited = User::admin()->create(['email' => $email, 'name' => 'Convidado', 'passwordHash' => 'x']);
        ['token' => $token] = $this->conviteDe($owner['tenant']->id, $invited->id);

        $this->simularGoogle($this->baseClaims('g-'.self::uid(), 'outra-'.self::uid().'@gmail.com'));
        $agent = AcessoAgent::guest($this);
        $url = $this->iniciar($agent, "purpose=INVITE&invite=$token");
        parse_str((string) parse_url($url, PHP_URL_QUERY), $g);
        $this->assertSame($email, $g['login_hint']);
        [$refused, $back] = $this->concluir($agent, $url);
        $this->assertSame("/invite/$token", parse_url($refused, PHP_URL_PATH));
        $this->assertSame('convite-email', $back['erroGoogle']);
        $this->assertSame('INVITED', Membership::admin()->where('userId', $invited->id)->value('status'));

        $sub = 'g-'.self::uid();
        $this->simularGoogle($this->baseClaims($sub, $email));
        $agent = AcessoAgent::guest($this);
        $url = $this->iniciar($agent, "purpose=INVITE&invite=$token");
        [$loc] = $this->concluir($agent, $url);
        $this->assertSame('/app/workspace', parse_url($loc, PHP_URL_PATH));
        $this->assertSame('ACTIVE', Membership::admin()->where('userId', $invited->id)->value('status'));
        $this->assertSame($sub, User::admin()->find($invited->id)->googleSub);
        $me = $agent->get('/auth/me')->assertJsonPath('tenant.id', $owner['tenant']->id);
        $this->assertArrayNotHasKey('gender', $me->json('user'));

        $a2 = AcessoAgent::guest($this);
        $this->assertSame("http://localhost:5173/invite/$token?erroGoogle=convite-invalido", $this->iniciar($a2, "purpose=INVITE&invite=$token"));
    }

    public function test_convite_de_outro_escritorio_nao_permite_definir_senha_da_conta_google(): void
    {
        $email = 'google-only-'.self::uid().'@gmail.com';
        $sub = 'g-'.self::uid();
        $this->simularGoogle($this->baseClaims($sub, $email));
        $owner = AcessoAgent::guest($this);
        [$loc] = $this->concluir($owner, $this->iniciar($owner, 'purpose=SIGNUP'));
        $this->assertSame('/signup', parse_url($loc, PHP_URL_PATH));
        $owner->post('/auth/google/signup', ['officeName' => 'Escritório A '.self::uid(), 'name' => 'Pessoa Google', 'phone' => '45999991234', 'attribution' => ['sources' => ['GOOGLE'], 'other' => '']])->assertStatus(201);
        $meBefore = $owner->get('/auth/me')->json();
        $userBefore = User::admin()->find($meBefore['user']['id']);
        $this->assertNull($userBefore->passwordChangedAt);
        $this->assertSame($sub, $userBefore->googleSub);

        $b = $this->escritorio();
        $invitation = $b['agent']->post('/office/members', ['name' => 'Pessoa Google', 'email' => $email, 'profile' => 'COLLABORATOR']);
        $invitation->assertStatus(201);
        $token = $this->tokenDeConvite($email);
        $attacker = AcessoAgent::guest($this);
        $attacker->post('/auth/accept-invite', ['token' => $token, 'name' => 'Intruso', 'password' => 'Outra-Senha-Segura-2026!'])->assertStatus(422)->assertJsonPath('error.code', 'GOOGLE_SIGNIN_REQUIRED');
        $attacker->get('/auth/me')->assertStatus(401);
        $this->assertSame($userBefore->passwordHash, User::admin()->find($userBefore->id)->passwordHash);
        $this->assertSame('INVITED', Membership::admin()->find($invitation->json('id'))->status);
        $attacker->get("/auth/invite/$token")->assertJsonPath('requiresGoogle', true);

        // A identidade Google legítima aceita B; a conta mantém acesso independente a A.
        [$accepted] = $this->concluir($owner, $this->iniciar($owner, "purpose=INVITE&invite=$token"));
        $this->assertSame('/app/workspace', parse_url($accepted, PHP_URL_PATH));
        $owner->get('/auth/me')->assertJsonPath('tenant.id', $b['tenant']->id);
        $owner->post('/auth/switch-tenant', ['tenantId' => $meBefore['tenant']['id']])->assertStatus(204);
        $owner->get('/auth/me')->assertJsonPath('tenant.id', $meBefore['tenant']['id']);
    }

    /** Aceitar o convite pelo Google não comprova uma senha que a pessoa, cadastrada só com a Apple, nunca teve. */
    public function test_convite_aceito_pelo_google_nao_da_senha_a_conta_criada_com_a_apple(): void
    {
        ['user' => $user, 'email' => $email] = $this->escritorio();
        User::admin()->where('id', $user->id)->update(['appleSub' => 'apple-'.self::uid(), 'appleLinkedAt' => $user->createdAt, 'passwordChangedAt' => null]);
        ['token' => $token] = $this->conviteDe($this->escritorio()['tenant']->id, $user->id);
        $sub = 'g-'.self::uid();
        $this->simularGoogle($this->baseClaims($sub, $email));
        $agent = AcessoAgent::guest($this);
        [$location] = $this->concluir($agent, $this->iniciar($agent, "purpose=INVITE&invite=$token"));
        $this->assertSame('/app/workspace', parse_url($location, PHP_URL_PATH));

        $fresh = User::admin()->find($user->id);
        $this->assertSame([$sub, null], [$fresh->googleSub, $fresh->passwordChangedAt]);
        $agent->get('/auth/me')->assertOk()->assertJsonPath('user.hasPassword', false);
    }

    /** O gênero do usuário foi removido; a tela antiga ainda o envia no início do convite e no cadastro com Google. */
    public function test_genero_enviado_pela_tela_antiga_e_descartado_no_google(): void
    {
        $owner = $this->escritorio();
        $email = 'convidado-'.self::uid().'@gmail.com';
        $invited = User::admin()->create(['email' => $email, 'name' => 'Convidado', 'passwordHash' => 'x']);
        ['token' => $token] = $this->conviteDe($owner['tenant']->id, $invited->id);
        $this->simularGoogle($this->baseClaims('g-'.self::uid(), $email));
        $agent = AcessoAgent::guest($this);
        // Nem um valor que antes era recusado faz o início voltar com erro: segue para o Google com o e-mail do convite.
        $url = $this->iniciar($agent, "purpose=INVITE&gender=OUTRO&invite=$token");
        parse_str((string) parse_url($url, PHP_URL_QUERY), $g);
        $this->assertSame($email, $g['login_hint']);
        [$loc] = $this->concluir($agent, $url);
        $this->assertSame('/app/workspace', parse_url($loc, PHP_URL_PATH));
        $this->assertSame('ACTIVE', Membership::admin()->where('userId', $invited->id)->value('status'));
        $this->assertArrayNotHasKey('gender', $agent->get('/auth/me')->assertOk()->json('user'));

        $signupEmail = 'novo-'.self::uid().'@gmail.com';
        $this->simularGoogle($this->baseClaims('g-'.self::uid(), $signupEmail));
        $a2 = AcessoAgent::guest($this);
        [$l2] = $this->concluir($a2, $this->iniciar($a2, 'purpose=SIGNUP&gender=FEMALE'));
        $this->assertSame('/signup', parse_url($l2, PHP_URL_PATH));
        $a2->post('/auth/google/signup', ['officeName' => 'Escritório '.self::uid(), 'name' => 'Pessoa Google', 'phone' => '45999991234', 'gender' => 'FEMALE', 'attribution' => ['sources' => ['GOOGLE'], 'other' => '']])->assertStatus(201);
        $this->assertArrayNotHasKey('gender', $a2->get('/auth/me')->assertOk()->json('user'));
        $this->assertArrayNotHasKey('gender', User::admin()->where('email', $signupEmail)->firstOrFail()->getAttributes());
    }

    public function test_vinculo_desativado_nao_abre_sessao_sem_escritorio_ativo(): void
    {
        ['user' => $user, 'tenant' => $tenant] = $this->escritorio();
        $sub = 'g-'.self::uid();
        User::admin()->where('id', $user->id)->update(['googleSub' => $sub]);
        Membership::admin()->where('tenantId', $tenant->id)->where('userId', $user->id)->update(['status' => 'INACTIVE']);
        $this->simularGoogle($this->baseClaims($sub, $user->email));
        $agent = AcessoAgent::guest($this);
        [, $back] = $this->concluir($agent, $this->iniciar($agent));
        $this->assertSame('sem-acesso', $back['erroGoogle']);
        User::admin()->where('id', $user->id)->update(['isActive' => false]);
        $a2 = AcessoAgent::guest($this);
        [, $back2] = $this->concluir($a2, $this->iniciar($a2));
        $this->assertSame('desativado', $back2['erroGoogle']);
    }

    public function test_next_so_aceita_caminhos_internos(): void
    {
        $this->assertSame('/app/contacts?x=1', GoogleAuthService::safeNextPath('/app/contacts?x=1'));
        $this->assertSame('/superadmin', GoogleAuthService::safeNextPath('/superadmin'));
        foreach (['https://evil.com', '//evil.com', '/\\evil.com', '/app//evil.com', '/app/%2f%2fevil.com', '/api/v1/auth/logout', '/login', ' /app', 'javascript:alert(1)', "/app\n"] as $v) {
            $this->assertNull(GoogleAuthService::safeNextPath($v), $v);
        }
        ['user' => $user] = $this->escritorio();
        $sub = 'g-'.self::uid();
        User::admin()->where('id', $user->id)->update(['googleSub' => $sub]);
        $this->simularGoogle($this->baseClaims($sub, $user->email));
        $agent = AcessoAgent::guest($this);
        [$l1] = $this->concluir($agent, $this->iniciar($agent, 'next='.rawurlencode('https://evil.com/x')));
        $this->assertSame('http://localhost:5173/app/workspace', $l1);
        $agent = AcessoAgent::guest($this);
        [$l2] = $this->concluir($agent, $this->iniciar($agent, 'next='.rawurlencode('/app/contacts')));
        $this->assertSame('http://localhost:5173/app/contacts', $l2);
    }

    public function test_desconectar_exige_senha_conferida_e_limita_tentativas(): void
    {
        $owner = $this->escritorio();
        User::admin()->where('id', $owner['user']->id)->update(['googleSub' => 'g-'.self::uid(), 'googleEmail' => $owner['email'], 'googleLinkedAt' => Carbon::now()]);
        $extra = AcessoAgent::guest($this);
        $extra->login($owner['email'])->assertOk();
        for ($i = 0; $i < 10; $i++) {
            $owner['agent']->del('/auth/google/link', ['password' => 'errada-errada'])->assertStatus(422);
        }
        $owner['agent']->del('/auth/google/link', ['password' => self::PASSWORD])->assertStatus(429);
        app(RateLimitService::class)->reset('pwcheck:user:'.$owner['user']->id);
        $owner['agent']->del('/auth/google/link', ['password' => self::PASSWORD])->assertStatus(204);
        $this->assertNull(User::admin()->find($owner['user']->id)->googleSub);
        $extra->get('/auth/me')->assertStatus(401);
        $owner['agent']->get('/auth/me')->assertOk();
    }

    /** Conectar o Google confere a senha com o mesmo limite da troca de senha: uma rota não reabre o que a outra gastou. */
    public function test_conectar_o_google_divide_o_limite_de_conferencia_de_senha(): void
    {
        $owner = $this->escritorio();
        for ($i = 0; $i < 10; $i++) {
            $owner['agent']->put('/auth/password', ['currentPassword' => 'errada-errada', 'newPassword' => 'Nova-Senha-2026!', 'confirm' => 'Nova-Senha-2026!'])->assertStatus(422);
        }
        $owner['agent']->post('/auth/google/link', ['password' => self::PASSWORD])->assertStatus(429);
        $this->assertArrayNotHasKey(GoogleAuthService::OAUTH_COOKIE, $owner['agent']->cookies);
        app(RateLimitService::class)->reset('pwcheck:user:'.$owner['user']->id);
        $owner['agent']->post('/auth/google/link', ['password' => self::PASSWORD])->assertOk()->assertJsonStructure(['url']);
    }

    public function test_senha_em_conta_sem_senha_definida_orienta_redefinicao(): void
    {
        $owner = $this->escritorio();
        User::admin()->where('id', $owner['user']->id)->update(['googleSub' => 'g-'.self::uid(), 'passwordChangedAt' => null]);
        $r = $owner['agent']->del('/auth/google/link', ['password' => 'errada-errada']);
        $r->assertStatus(422);
        $this->assertStringContainsString('Esqueceu a senha?', $r->json('error.details.fieldErrors.0.message'));
    }

    private static function s256(string $verifier): string
    {
        return rtrim(strtr(base64_encode(hash('sha256', $verifier, true)), '+/', '-_'), '=');
    }

    public function test_android_troca_codigo_pkce_pela_sessao(): void
    {
        ['user' => $user, 'tenant' => $tenant] = $this->escritorio();
        $sub = 'g-'.self::uid();
        User::admin()->where('id', $user->id)->update(['googleSub' => $sub, 'googleEmail' => $user->email]);
        $this->simularGoogle($this->baseClaims($sub, $user->email));
        $verifier = Crypto::token(48);
        $browser = AcessoAgent::guest($this);
        [, $back] = $this->concluir($browser, $this->iniciar($browser, 'app=android&challenge='.self::s256($verifier)));
        $browser->get('/auth/me')->assertStatus(401);
        $client = AcessoAgent::guest($this);
        $client->post('/auth/google/app/exchange', ['code' => $back['code'], 'verifier' => $verifier])->assertOk();
        $client->get('/auth/me')->assertOk()->assertJsonPath('tenant.id', $tenant->id);
    }

    public function test_android_recusa_verificador_errado_e_queima_o_codigo(): void
    {
        ['user' => $user] = $this->escritorio();
        $sub = 'g-'.self::uid();
        User::admin()->where('id', $user->id)->update(['googleSub' => $sub, 'googleEmail' => $user->email]);
        $this->simularGoogle($this->baseClaims($sub, $user->email));
        $verifier = Crypto::token(48);
        $browser = AcessoAgent::guest($this);
        [, $back] = $this->concluir($browser, $this->iniciar($browser, 'app=android&challenge='.self::s256($verifier)));
        $app = AcessoAgent::guest($this);
        $app->post('/auth/google/app/exchange', ['code' => $back['code'], 'verifier' => Crypto::token(48)])->assertStatus(422)->assertJsonPath('error.code', 'GOOGLE_CODE_INVALID');
        $app->post('/auth/google/app/exchange', ['code' => $back['code'], 'verifier' => $verifier])->assertStatus(422);
        $app->get('/auth/me')->assertStatus(401);
    }

    public function test_android_nao_cadastra_escritorio_e_erros_voltam_ao_app(): void
    {
        $settings = app(SettingsService::class);
        $this->simularGoogle($this->baseClaims('g-'.self::uid(), 'novo-'.self::uid().'@gmail.com'));
        $challenge = self::s256(Crypto::token(48));
        Database::connection('admin')->beginTransaction();
        try {
            $settings->set('signup.enabled', true);
            $agent = AcessoAgent::guest($this);
            [$location] = $this->concluir($agent, $this->iniciar($agent, "app=android&challenge=$challenge"));
            $this->assertSame('orvya://auth/google?erro=sem-conta', $location);
        } finally {
            Database::connection('admin')->rollBack();
            $settings->invalidate('signup.enabled');
        }
        $this->assertSame('orvya://auth/google?erro=falhou', $this->iniciar(AcessoAgent::guest($this), 'app=android'));
        $this->assertSame('orvya://auth/google?erro=falhou', $this->iniciar(AcessoAgent::guest($this), "purpose=SIGNUP&app=android&challenge=$challenge"));
        // Sem o cookie do fluxo (expirou ou outro navegador), o prefixo do state ainda devolve o erro ao app.
        $url = $this->iniciar(AcessoAgent::guest($this), "app=android&challenge=$challenge");
        parse_str((string) parse_url($url, PHP_URL_QUERY), $q);
        $other = AcessoAgent::guest($this)->get("/auth/google/callback?code=x&state={$q['state']}");
        $this->assertSame('orvya://auth/google?erro=sessao-expirada', $other->headers->get('Location'));
        $this->configurar(false);
        $this->assertSame('orvya://auth/google?erro=indisponivel', $this->iniciar(AcessoAgent::guest($this), "app=android&challenge=$challenge"));
    }
}
