<?php

namespace Tests\Feature;

use App\Core\Services\AppleIdService;
use App\Core\Services\RateLimitService;
use App\Core\Services\SettingsService;
use App\Core\Support\Crypto;
use App\Models\Membership;
use App\Models\Session;
use App\Models\TenantAttribution;
use App\Models\User;
use Illuminate\Http\Client\Request as ClientRequest;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB as Database;
use Illuminate\Support\Facades\Http;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class AppleAuthTest extends TestCase
{
    use AcessoFixtures;

    private const KID = 'apple-kid-teste';

    private static ?\OpenSSLAsymmetricKey $apple = null;

    private static ?\OpenSSLAsymmetricKey $intruder = null;

    /** @var list<array<string, mixed>> */
    private array $appleCalls = [];

    protected function setUp(): void
    {
        parent::setUp();
        $config = ['private_key_bits' => 2048, 'private_key_type' => OPENSSL_KEYTYPE_RSA];
        self::$apple ??= openssl_pkey_new($config);
        self::$intruder ??= openssl_pkey_new($config);
        Cache::forget('orvya:apple:jwks');
        config(['orvya.apple.client_id' => 'net.orvya.ios', 'orvya.apple.web_client_id' => null, 'orvya.apple.key_id' => null, 'orvya.apple.key_p8' => null]);
        Http::fake(function (ClientRequest $request) {
            if ($request->url() === AppleIdService::JWKS_URL) {
                $d = openssl_pkey_get_details(self::$apple)['rsa'];

                return Http::response(['keys' => [['kty' => 'RSA', 'kid' => self::KID, 'use' => 'sig', 'alg' => 'RS256', 'n' => self::b64($d['n']), 'e' => self::b64($d['e'])]]]);
            }
            parse_str($request->body(), $body);
            $this->appleCalls[] = ['url' => $request->url()] + $body;
            if ($request->url() === AppleIdService::TOKEN_URL) {
                return Http::response(['access_token' => 'at', 'refresh_token' => 'rt-'.$body['code'], 'id_token' => 'x', 'token_type' => 'Bearer', 'expires_in' => 3600]);
            }
            if ($request->url() === AppleIdService::REVOKE_URL) {
                return Http::response('', 200);
            }

            return Http::response('', 404);
        });
    }

    private static function b64(string $value): string
    {
        return rtrim(strtr(base64_encode($value), '+/', '-_'), '=');
    }

    private function token(string $nonce, string $sub, ?string $email = null, array $over = [], ?\OpenSSLAsymmetricKey $key = null): string
    {
        $claims = ['iss' => AppleIdService::ISSUER, 'aud' => 'net.orvya.ios', 'sub' => $sub, 'nonce' => $nonce, 'iat' => time(), 'exp' => time() + 600]
            + ($email ? ['email' => $email, 'email_verified' => 'true', 'is_private_email' => 'false'] : []);
        $body = self::b64(json_encode(['alg' => 'RS256', 'kid' => self::KID])).'.'.self::b64(json_encode(array_merge($claims, $over)));
        openssl_sign($body, $signature, $key ?? self::$apple, OPENSSL_ALGO_SHA256);

        return $body.'.'.self::b64($signature);
    }

    private function nonce(AcessoAgent $agent): string
    {
        return $agent->post('/auth/apple/app/start')->assertOk()->json('nonce');
    }

    private function comChaveDaApple(): void
    {
        $ec = openssl_pkey_new(['private_key_type' => OPENSSL_KEYTYPE_EC, 'curve_name' => 'prime256v1']);
        openssl_pkey_export($ec, $pem);
        config(['orvya.apple.key_id' => 'ABC123DEFG', 'orvya.apple.key_p8' => base64_encode($pem)]);
    }

    public function test_conecta_o_id_apple_com_a_senha_e_entra_pelo_app_com_nonce_de_uso_unico(): void
    {
        ['user' => $user, 'tenant' => $tenant, 'agent' => $web] = $this->escritorio();
        User::admin()->where('id', $user->id)->update(['passwordChangedAt' => null]);
        $sub = 'apple-'.self::uid();
        $other = AcessoAgent::guest($this);
        $other->login($user->email)->assertOk();

        // Sem conta ligada, o app não entra (nem pelo e-mail igual).
        $app = AcessoAgent::guest($this);
        $app->post('/auth/apple/app/token', ['identityToken' => $this->token($this->nonce($app), $sub, $user->email)])
            ->assertStatus(422)->assertJsonPath('error.code', 'APPLE_LOGIN_FAILED')->assertJsonPath('error.details.reason', 'vinculo-necessario');

        $web->post('/auth/apple/link', ['identityToken' => $this->token($this->nonce($web), $sub, 'abc@privaterelay.appleid.com'), 'password' => 'errada'])
            ->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'password');
        $web->post('/auth/apple/link', ['identityToken' => $this->token($this->nonce($web), $sub, 'abc@privaterelay.appleid.com'), 'password' => self::PASSWORD])
            ->assertOk()->assertJsonPath('apple.email', 'abc@privaterelay.appleid.com');
        $this->assertSame('abc@privaterelay.appleid.com', $web->get('/auth/me')->assertOk()->json('user.apple.email'));
        $this->assertNotNull(User::admin()->find($user->id)->passwordChangedAt, 'a senha acabou de ser conferida: a conta não vira "só Apple"');
        // Como no Google: as outras sessões caem ao ligar um novo meio de entrar.
        $other->get('/auth/me')->assertStatus(401);

        $token = $this->token($this->nonce($app), $sub);
        $app->post('/auth/apple/app/token', ['identityToken' => $token])->assertOk()->assertJsonPath('redirectTo', '/app/workspace');
        $this->assertSame($tenant->id, $app->get('/auth/me')->assertOk()->json('tenant.id'));
        $this->assertTrue((bool) Session::admin()->where('userId', $user->id)->latest('createdAt')->value('remember'));
        AcessoAgent::guest($this)->post('/auth/apple/app/token', ['identityToken' => $token])
            ->assertStatus(422)->assertJsonPath('error.details.reason', 'sessao-expirada');

        // Desconectar exige a senha; depois disso o ID Apple não entra mais.
        $web->del('/auth/apple/link', ['password' => self::PASSWORD])->assertNoContent();
        $this->assertNull(User::admin()->find($user->id)->appleSub);
        $fresh = AcessoAgent::guest($this);
        $fresh->post('/auth/apple/app/token', ['identityToken' => $this->token($this->nonce($fresh), $sub)])
            ->assertStatus(422)->assertJsonPath('error.details.reason', 'sem-conta');
    }

    public function test_recusa_token_de_outro_app_assinatura_falsa_vencido_e_id_ja_ligado(): void
    {
        ['user' => $user, 'agent' => $web] = $this->escritorio();
        ['user' => $second, 'agent' => $web2] = $this->escritorio();
        $sub = 'apple-'.self::uid();
        $app = AcessoAgent::guest($this);
        $reason = fn (string $t) => $app->post('/auth/apple/app/token', ['identityToken' => $t])->assertStatus(422)->json('error.details.reason');

        $this->assertSame('falhou', $reason($this->token($this->nonce($app), $sub, null, ['aud' => 'com.outro.app'])));
        $this->assertSame('falhou', $reason($this->token($this->nonce($app), $sub, null, ['iss' => 'https://accounts.google.com'])));
        $this->assertSame('falhou', $reason($this->token($this->nonce($app), $sub, null, ['exp' => time() - 3600])));
        $this->assertSame('falhou', $reason($this->token($this->nonce($app), $sub, null, [], self::$intruder)));
        $this->assertSame('sessao-expirada', $reason($this->token('nonce-inventado', $sub)));
        $this->assertSame('sem-conta', $reason($this->token($this->nonce($app), $sub)));

        $web->post('/auth/apple/link', ['identityToken' => $this->token($this->nonce($web), $sub), 'password' => self::PASSWORD])->assertOk();
        $web2->post('/auth/apple/link', ['identityToken' => $this->token($this->nonce($web2), $sub), 'password' => self::PASSWORD])
            ->assertStatus(409)->assertJsonPath('error.code', 'APPLE_ALREADY_LINKED');
        $this->assertNull(User::admin()->find($second->id)->appleSub);

        User::admin()->where('id', $user->id)->update(['isActive' => false]);
        $this->assertSame('desativado', $reason($this->token($this->nonce($app), $sub)));
    }

    public function test_com_a_chave_guarda_o_refresh_token_e_revoga_ao_excluir_a_conta(): void
    {
        $this->comChaveDaApple();
        ['tenant' => $tenant] = $this->escritorio();
        ['user' => $member, 'agent' => $agent] = $this->membro($tenant->id, 'AUTONOMOUS_LAWYER');
        $agent->post('/auth/apple/link', ['identityToken' => $this->token($this->nonce($agent), 'apple-'.self::uid()), 'authorizationCode' => 'code-1', 'password' => self::PASSWORD])->assertOk();
        $exchange = collect($this->appleCalls)->firstWhere('url', AppleIdService::TOKEN_URL);
        $this->assertSame('code-1', $exchange['code']);
        $this->assertSame('net.orvya.ios', $exchange['client_id']);
        // Client secret: JWT ES256 da equipe para o bundle do app.
        [$header, $payload] = array_map(static fn ($p) => json_decode(base64_decode(strtr($p, '-_', '+/')), true), explode('.', $exchange['client_secret']));
        $this->assertSame(['alg' => 'ES256', 'kid' => 'ABC123DEFG'], $header);
        $this->assertSame(['X23B5MZ5FB', AppleIdService::ISSUER, 'net.orvya.ios'], [$payload['iss'], $payload['aud'], $payload['sub']]);
        $this->assertSame('rt-code-1', Crypto::decrypt(User::admin()->find($member->id)->appleRefreshTokenEnc));

        $agent->post('/me/account-deletion', ['password' => self::PASSWORD])->assertOk()->assertJson(['status' => 'DELETED']);
        $revoke = collect($this->appleCalls)->firstWhere('url', AppleIdService::REVOKE_URL);
        $this->assertSame(['rt-code-1', 'refresh_token'], [$revoke['token'], $revoke['token_type_hint']]);
    }

    public function test_no_navegador_entra_pelo_services_id_e_revoga_pelo_mesmo_cliente(): void
    {
        $guest = AcessoAgent::guest($this);
        $this->assertFalse((bool) $guest->get('/public/settings')->assertOk()->json('appleLoginEnabled'));
        $guest->post('/auth/apple/web/start')->assertJsonPath('error.code', 'APPLE_DISABLED');

        config(['orvya.apple.web_client_id' => 'net.orvya.web']);
        $this->comChaveDaApple();
        $this->assertTrue($guest->get('/public/settings')->assertOk()->json('appleLoginEnabled'));
        $webNonce = function (AcessoAgent $agent): string {
            $r = $agent->post('/auth/apple/web/start')->assertOk();
            $this->assertSame('net.orvya.web', $r->json('clientId'));
            $this->assertStringEndsWith('/login', $r->json('redirectUri'));

            return $r->json('nonce');
        };
        $web = fn (string $nonce, string $sub) => $this->token($nonce, $sub, null, ['aud' => 'net.orvya.web']);

        ['user' => $user, 'tenant' => $tenant, 'agent' => $agent] = $this->escritorio();
        $sub = 'apple-'.self::uid();
        // Vínculo pelo navegador: o código é trocado pelo Services ID, e o cliente fica guardado junto do refresh token.
        $agent->post('/auth/apple/link', ['identityToken' => $web($webNonce($agent), $sub), 'authorizationCode' => 'code-web', 'password' => self::PASSWORD])->assertOk();
        $exchange = collect($this->appleCalls)->firstWhere('url', AppleIdService::TOKEN_URL);
        $this->assertSame('net.orvya.web', $exchange['client_id']);
        $payload = json_decode(base64_decode(strtr(explode('.', $exchange['client_secret'])[1], '-_', '+/')), true);
        $this->assertSame('net.orvya.web', $payload['sub']);
        $this->assertSame('net.orvya.web|rt-code-web', Crypto::decrypt(User::admin()->find($user->id)->appleRefreshTokenEnc));

        // Cada rota aceita só o próprio cliente.
        $guest->post('/auth/apple/web/token', ['identityToken' => $this->token($webNonce($guest), $sub)])
            ->assertStatus(422)->assertJsonPath('error.details.reason', 'falhou');
        $guest->post('/auth/apple/app/token', ['identityToken' => $web($this->nonce($guest), $sub)])
            ->assertStatus(422)->assertJsonPath('error.details.reason', 'falhou');

        // Entrada pelo navegador respeita "Manter conectado"; o mesmo ID Apple também entra pelo iPhone.
        $browser = AcessoAgent::guest($this);
        $browser->post('/auth/apple/web/token', ['identityToken' => $web($webNonce($browser), $sub), 'remember' => false])
            ->assertOk()->assertJsonPath('redirectTo', '/app/workspace');
        $this->assertSame($tenant->id, $browser->get('/auth/me')->assertOk()->json('tenant.id'));
        $this->assertFalse((bool) Session::admin()->where('userId', $user->id)->latest('createdAt')->value('remember'));
        AcessoAgent::guest($this)->post('/auth/apple/app/token', ['identityToken' => $this->token($this->nonce($guest), $sub)])->assertOk();

        // Desconectar revoga pelo Services ID que obteve o refresh token.
        $agent->del('/auth/apple/link', ['password' => self::PASSWORD])->assertNoContent();
        $revoke = collect($this->appleCalls)->firstWhere('url', AppleIdService::REVOKE_URL);
        $this->assertSame(['net.orvya.web', 'rt-code-web'], [$revoke['client_id'], $revoke['token']]);
    }

    /** @return array<string, array{string, string, string}> */
    public static function entradasComApple(): array
    {
        return [
            'app: entrar' => ['app', 'token', 'apple:start:ip:'],
            'app: continuar com a Apple' => ['app', 'signup/start', 'apple:start:ip:'],
            'navegador: cadastrar com a Apple' => ['web', 'signup/start', 'apple:web:start:ip:'],
        ];
    }

    /** Escritório atrás de um IP só: quem entra certo não gasta as tentativas dos colegas, e o erro continua contando. */
    #[DataProvider('entradasComApple')]
    public function test_entrada_certa_com_a_apple_nao_gasta_o_limite_por_ip(string $client, string $path, string $startKey): void
    {
        ['user' => $user] = $this->escritorio();
        $sub = 'apple-'.self::uid();
        User::admin()->where('id', $user->id)->update(['appleSub' => $sub]);
        config(['orvya.node_env' => 'development', 'orvya.apple.web_client_id' => 'net.orvya.web']); // na suíte os limites por IP ficam desligados
        $ip = '198.51.100.'.random_int(10, 250);
        $keys = [$startKey.$ip, "apple:verify:ip:$ip"];
        $over = $client === 'web' ? ['aud' => 'net.orvya.web'] : [];
        $enter = function (string $sub) use ($client, $path, $ip, $over): int {
            $agent = AcessoAgent::guest($this);
            $agent->ip = $ip;
            $nonce = (string) $agent->post("/auth/apple/$client/start")->assertOk()->json('nonce');

            return $agent->post("/auth/apple/$client/$path", ['identityToken' => $this->token($nonce, $sub, null, $over)])->status();
        };
        array_map([app(RateLimitService::class), 'reset'], $keys);
        try {
            $this->assertSame(array_fill(0, 22, 200), array_map(fn () => $enter($sub), range(1, 22)));
            $this->assertSame([...array_fill(0, 20, 422), 429], array_map(fn () => $enter('sem-conta-'.self::uid()), range(1, 21)));
        } finally {
            array_map([app(RateLimitService::class), 'reset'], $keys);
        }
    }

    /** A identidade cifrada com outra etiqueta do AES-GCM: o servidor não a abre. */
    private static function adulterado(string $token): string
    {
        $parts = explode(':', $token);
        $parts[2] = base64_encode(random_bytes(16));

        return implode(':', $parts);
    }

    /** Celular opcional (12/2026): o cadastro pela Apple cria o escritório sem o número, como os outros caminhos. */
    public function test_cadastro_com_a_apple_sem_celular_cria_o_escritorio(): void
    {
        $sub = 'apple-'.self::uid();
        $email = 'sem-celular-'.self::uid().'@privaterelay.appleid.com';
        $app = AcessoAgent::guest($this);
        $signupToken = (string) $app->post('/auth/apple/app/signup/start', ['identityToken' => $this->token($this->nonce($app), $sub, $email), 'name' => 'Pessoa Apple'])
            ->assertOk()->json('signup.token');
        $app->post('/auth/apple/app/signup', ['signupToken' => $signupToken, 'name' => 'Pessoa Apple'])
            ->assertSuccessful()->assertJsonPath('redirectTo', '/app/workspace');
        $app->get('/auth/me')->assertOk()->assertJsonPath('user.phone', null)->assertJsonPath('user.phoneVerifiedAt', null);
        $this->assertNull(User::admin()->where('email', $email)->value('phone'));
    }

    public function test_app_do_iphone_cadastra_escritorio_com_a_apple_e_a_conta_ligada_entra_direto(): void
    {
        ['user' => $user] = $this->escritorio();
        $sub = 'apple-'.self::uid();
        $email = 'novo-'.self::uid().'@privaterelay.appleid.com';
        $app = AcessoAgent::guest($this);
        $reason = fn (string $t) => $app->post('/auth/apple/app/signup/start', ['identityToken' => $t])->assertStatus(422)->json('error.details.reason');

        // Token do Services ID (web) não serve no app; e-mail já cadastrado nunca é ligado sozinho; sem e-mail, não cadastra.
        $this->assertSame('falhou', $reason($this->token($this->nonce($app), $sub, $email, ['aud' => 'net.orvya.web'])));
        $this->assertSame('sessao-expirada', $reason($this->token('nonce-inventado', $sub, $email)));
        $this->assertSame('vinculo-necessario', $reason($this->token($this->nonce($app), $sub, $user->email)));
        $this->assertSame('sem-email', $reason($this->token($this->nonce($app), $sub)));

        // Sem conta: a identidade volta cifrada no corpo, sem sessão nem cookie.
        $start = $app->post('/auth/apple/app/signup/start', ['identityToken' => $this->token($this->nonce($app), $sub, $email), 'name' => 'Pessoa Apple'])
            ->assertOk()->assertJsonPath('signup.email', $email)->assertJsonPath('signup.name', 'Pessoa Apple');
        $this->assertNull($start->json('redirectTo'));
        $signupToken = (string) $start->json('signup.token');
        $app->get('/auth/me')->assertStatus(401);

        // Identidade adulterada ou ausente não cadastra.
        $app->post('/auth/apple/app/signup', ['signupToken' => self::adulterado($signupToken), 'name' => 'Pessoa Apple', 'phone' => '(45) 99999-1234'])
            ->assertStatus(422)->assertJsonPath('error.code', 'APPLE_SIGNUP_EXPIRED');
        $app->post('/auth/apple/app/signup', ['name' => 'Pessoa Apple', 'phone' => '(45) 99999-1234'])
            ->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'signupToken');

        $app->post('/auth/apple/app/signup', ['signupToken' => $signupToken, 'name' => 'Pessoa Apple', 'phone' => '(45) 99999-1234', 'origin' => ['utm_source' => 'ios-app']])
            ->assertSuccessful()->assertJsonPath('redirectTo', '/app/workspace');
        $me = $app->get('/auth/me')->assertOk();
        $this->assertSame($email, $me->json('user.email'));
        $this->assertSame('TRIAL', $me->json('tenant.status'));
        $created = User::admin()->where('email', $email)->firstOrFail();
        $this->assertSame([$sub, '45999991234'], [$created->appleSub, $created->phone]);
        $origin = TenantAttribution::admin()->where('tenantId', $created->lastTenantId)->first(['utmSource', 'channel']);
        $this->assertSame(['ios-app', 'APPLE'], [$origin->utmSource, $origin->channel]);
        // A sessão do cadastro pelo app é a longa ("Lembrar de mim"), como no login pelo app.
        $this->assertSame([true], Session::admin()->where('userId', $created->id)->pluck('remember')->map(fn ($v) => (bool) $v)->all());

        // A mesma identidade não cadastra de novo.
        AcessoAgent::guest($this)->post('/auth/apple/app/signup', ['signupToken' => $signupToken, 'name' => 'Outra Pessoa', 'phone' => '(45) 99999-1234'])
            ->assertStatus(409)->assertJsonPath('error.code', 'APPLE_ACCOUNT_EXISTS');

        // Conta ligada: "Continuar com a Apple" entra direto.
        $again = AcessoAgent::guest($this);
        $again->post('/auth/apple/app/signup/start', ['identityToken' => $this->token($this->nonce($again), $sub, $email)])
            ->assertOk()->assertJsonPath('redirectTo', '/app/workspace');
        $this->assertSame($email, $again->get('/auth/me')->assertOk()->json('user.email'));

        // Cadastro fechado: sem conta, "sem-conta", como no login.
        $settings = app(SettingsService::class);
        Database::connection('admin')->beginTransaction();
        try {
            $settings->set('signup.enabled', false);
            $closed = AcessoAgent::guest($this);
            $closed->post('/auth/apple/app/signup/start', ['identityToken' => $this->token($this->nonce($closed), 'apple-'.self::uid(), 'outro-'.self::uid().'@icloud.com')])
                ->assertStatus(422)->assertJsonPath('error.details.reason', 'sem-conta');
        } finally {
            Database::connection('admin')->rollBack();
            $settings->invalidate('signup.enabled');
        }
    }

    /** O app novo se identifica (`X-Orvya-App`): a sessão vale até o limite absoluto. No antigo, termina em 12 h sem uso. */
    public function test_entrada_com_a_apple_pelo_app_novo_vale_ate_o_limite_absoluto(): void
    {
        ['agent' => $web] = $this->escritorio();
        $sub = 'apple-'.self::uid();
        $web->post('/auth/apple/link', ['identityToken' => $this->token($this->nonce($web), $sub), 'password' => self::PASSWORD])->assertOk();
        $enter = function (array $headers) use ($sub): Session {
            $app = AcessoAgent::guest($this);
            $app->post('/auth/apple/app/token', ['identityToken' => $this->token($this->nonce($app), $sub)], $headers)->assertOk();

            return Session::admin()->findOrFail(Crypto::sha256($app->cookies['orvya_sid']));
        };

        $new = $enter(['X-Orvya-App' => 'ios/2.0.0']);
        $this->assertTrue($new->expiresAt->eq($new->absoluteExpiresAt));
        $this->assertEqualsWithDelta(30 * 86400, $new->createdAt->diffInSeconds($new->expiresAt), 5);
        $old = $enter(['User-Agent' => 'Orvya/1.0.14 (iPhone; iOS 18.2)']);
        $this->assertEqualsWithDelta(12 * 3600, $old->createdAt->diffInSeconds($old->expiresAt), 5);
        $this->assertEqualsWithDelta(30 * 86400, $old->createdAt->diffInSeconds($old->absoluteExpiresAt), 5);
    }

    /**
     * Conta criada pela Apple no app do iPhone: o hash da senha é aleatório e a pessoa nunca a conheceu.
     *
     * @return array{user: User, agent: AcessoAgent}
     */
    private function contaCriadaComApple(): array
    {
        $email = 'so-apple-'.self::uid().'@privaterelay.appleid.com';
        $app = AcessoAgent::guest($this);
        $signupToken = (string) $app->post('/auth/apple/app/signup/start', ['identityToken' => $this->token($this->nonce($app), 'apple-'.self::uid(), $email), 'name' => 'Pessoa Apple'])
            ->assertOk()->json('signup.token');
        $app->post('/auth/apple/app/signup', ['signupToken' => $signupToken, 'name' => 'Pessoa Apple'])->assertSuccessful();

        return ['user' => User::admin()->where('email', $email)->firstOrFail(), 'agent' => $app];
    }

    public function test_conta_criada_com_a_apple_pede_a_exclusao_sem_definir_senha(): void
    {
        ['user' => $user, 'agent' => $app] = $this->contaCriadaComApple();
        $app->get('/auth/me')->assertOk()->assertJsonPath('user.hasPassword', false);
        $app->get('/me/account-deletion')->assertOk()->assertJson(['mode' => 'REQUEST', 'requiresPassword' => false]);
        $app->post('/me/account-deletion', ['password' => 'qualquer-senha-123'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'confirmEmail');
        $app->post('/me/account-deletion', ['confirmEmail' => $user->email])->assertOk()->assertJson(['status' => 'REQUESTED']);
    }

    /** Desconectar a Apple sem ter senha deixaria a pessoa sem nenhum meio de entrar. */
    public function test_conta_criada_com_a_apple_so_a_desconecta_depois_de_definir_a_senha(): void
    {
        ['user' => $user, 'agent' => $app] = $this->contaCriadaComApple();
        $refused = $app->del('/auth/apple/link', ['password' => 'qualquer-senha-123'])->assertStatus(422);
        $this->assertStringContainsString('ainda não tem senha', $refused->json('error.details.fieldErrors.0.message'));
        $this->assertNotNull(User::admin()->find($user->id)->appleSub);

        $password = 'Primeira-Senha-2026!';
        AcessoAgent::guest($this)->post('/auth/reset-password', ['token' => $this->tokenDeReset($user->id), 'password' => $password])->assertSuccessful();
        $web = AcessoAgent::guest($this);
        $web->login($user->email, $password)->assertOk();
        // Com senha própria, a exclusão volta a pedi-la.
        $web->get('/auth/me')->assertOk()->assertJsonPath('user.hasPassword', true);
        $web->get('/me/account-deletion')->assertOk()->assertJsonPath('requiresPassword', true);
        $web->post('/me/account-deletion', ['confirmEmail' => $user->email])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'password');
        $web->del('/auth/apple/link', ['password' => $password])->assertNoContent();
        $this->assertNull(User::admin()->find($user->id)->appleSub);
    }

    /** Como na conta só com Google: ter o convite não basta para definir a senha e ficar com a conta. */
    public function test_convite_de_outro_escritorio_nao_define_a_senha_da_conta_criada_com_a_apple(): void
    {
        ['user' => $user] = $this->contaCriadaComApple();
        ['tenant' => $other] = $this->escritorio();
        ['token' => $token, 'membership' => $membership] = $this->conviteDe($other->id, $user->id);
        $guest = AcessoAgent::guest($this);
        $guest->get("/auth/invite/$token")->assertOk()->assertJson(['hasPassword' => true, 'requiresGoogle' => false]);
        $guest->post('/auth/accept-invite', ['token' => $token, 'name' => 'Intruso', 'password' => 'Outra-Senha-Segura-2026!'])
            ->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.message', 'Senha incorreta. Use a senha da sua conta Orvya existente.');
        $guest->get('/auth/me')->assertStatus(401);
        $this->assertSame($user->passwordHash, User::admin()->find($user->id)->passwordHash);
        $this->assertSame('INVITED', Membership::admin()->find($membership->id)->status);
    }

    /** Conta migrada, com senha e sem a data dela: ligar a Apple em Meu perfil não a torna uma conta sem senha. */
    public function test_conta_migrada_que_liga_a_apple_continua_com_senha_propria(): void
    {
        ['tenant' => $tenant] = $this->escritorio();
        ['user' => $user, 'agent' => $agent] = $this->membro($tenant->id, 'AUTONOMOUS_LAWYER');
        User::admin()->where('id', $user->id)->update(['passwordChangedAt' => null, 'createdAt' => Carbon::now()->subYear()]);
        $agent->post('/auth/apple/link', ['identityToken' => $this->token($this->nonce($agent), 'apple-'.self::uid()), 'password' => self::PASSWORD])->assertOk();
        $this->assertNotNull(User::admin()->find($user->id)->passwordChangedAt);

        // Vínculo feito antes de a data passar a ser gravada com ele.
        User::admin()->where('id', $user->id)->update(['passwordChangedAt' => null]);
        $agent->get('/auth/me')->assertOk()->assertJsonPath('user.hasPassword', true);
        $agent->get('/me/account-deletion')->assertOk()->assertJsonPath('requiresPassword', true);
        $agent->post('/me/account-deletion', ['confirmEmail' => $user->email])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'password');
        ['tenant' => $other] = $this->escritorio();
        ['token' => $token] = $this->conviteDe($other->id, $user->id);
        $guest = AcessoAgent::guest($this);
        $guest->post('/auth/accept-invite', ['token' => $token, 'name' => 'Pessoa', 'password' => self::PASSWORD])->assertOk();
        $this->assertSame($other->id, $guest->get('/auth/me')->assertOk()->json('tenant.id'));
    }
}
