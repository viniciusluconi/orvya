<?php

namespace App\Modules\Auth;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Http\Controller;
use App\Core\Http\ResponseCookies;
use App\Core\Services\AuditService;
use App\Core\Services\GoogleFlowError;
use App\Core\Services\GoogleOidcService;
use App\Core\Services\RateLimitService;
use App\Core\Services\SessionService;
use App\Core\Services\SettingsService;
use App\Core\Shared\Origin;
use App\Core\Support\Crypto;
use App\Core\Support\Js;
use App\Models\Session;
use App\Models\User;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Redis;
use Symfony\Component\HttpFoundation\Cookie;
use Throwable;

/** Login com Google: fluxo OAuth, popup/One Tap, convite, vínculo e cadastro de escritório. */
class GoogleAuthService
{
    public const OAUTH_COOKIE = 'orvya_oauth';

    public const GOOGLE_SIGNUP_COOKIE = 'orvya_google_signup';

    /** Origem do cadastro pelo Google guardada no servidor enquanto a pessoa está no Google. */
    private const ORIGIN_PREFIX = 'google:origin:';

    private const ORIGIN_TTL = 1800;

    public const GOOGLE_IDENTITY_COOKIE = 'orvya_google_identity';

    private const COOKIE_PATH = '/api/v1/auth/google';

    private const OAUTH_MAX_AGE_MS = 10 * 60 * 1000;

    private const SIGNUP_MAX_AGE_MS = 30 * 60 * 1000;

    /** Retorno da Custom Tab para o aplicativo Android. */
    public const APP_RETURN_URL = 'orvya://auth/google';

    /** Código de uso único entregue ao app: vale 2 minutos e só com o verificador PKCE do app. */
    private const APP_CODE_PREFIX = 'google:app:code:';

    private const APP_CODE_TTL = 120;

    /** O `state` do app leva este prefixo para o erro voltar ao app mesmo sem o cookie do fluxo. */
    private const APP_STATE_PREFIX = 'app.';

    /** Nonce do app do iPhone guardado no servidor (o app não guarda cookies além da sessão): 10 minutos, uso único. */
    private const APP_NONCE_PREFIX = 'google:app:nonce:';

    private const APP_NONCE_TTL = 600;

    /** Mensagens do app do iPhone (as mesmas do botão da web, `GoogleSignIn.tsx`). */
    private const APP_MESSAGES = [
        'indisponivel' => 'O login com Google não está disponível no momento.',
        'sessao-expirada' => 'A tentativa de login com Google expirou. Tente novamente.',
        'email-nao-verificado' => 'O e-mail da sua conta Google não está verificado.',
        'vinculo-necessario' => 'Já existe uma conta Orvya com este e-mail. Entre com e-mail e senha e conecte o Google em Meu perfil › Identificação.',
        'sem-conta' => 'Não há conta Orvya ligada a esta conta Google. Peça um convite ao administrador do seu escritório.',
        'desativado' => 'Sua conta está desativada. Procure o administrador do escritório.',
        'falhou' => 'Não foi possível entrar com o Google. Tente novamente.',
    ];

    /** Erros da API que viram códigos do retorno do Google. */
    private const APP_ERROR_CODES = [
        'NO_ACTIVE_MEMBERSHIP' => 'sem-acesso',
        'TOKEN_INVALID' => 'convite-invalido',
        'SIGNUP_DISABLED' => 'cadastro-desativado',
        'RATE_LIMITED' => 'limite',
        'MAINTENANCE' => 'manutencao',
    ];

    public function __construct(
        private GoogleOidcService $google,
        private AuthService $auth,
        private SettingsService $settings,
        private RateLimitService $rate,
        private AuditService $audit,
    ) {}

    /**
     * Destinos internos aceitos em `next`: só caminhos do próprio app (sem esquema, host, `//`,
     * barra invertida, espaços ou caracteres de controle), evitando redirecionamento aberto.
     */
    public static function safeNextPath(mixed $v): ?string
    {
        if (! is_string($v) || $v === '' || Js::length($v) > 512) {
            return null;
        }
        if (! preg_match('/^\/(app|portal|superadmin)(?:[\/?#]|$)/D', $v)) {
            return null;
        }
        if (preg_match('/[\\\\\s\x00-\x1f\x7f]/u', $v) || str_contains($v, '//') || preg_match('/%(2f|5c)/i', $v)) {
            return null;
        }

        return $v;
    }

    private static function encodeUriComponent(string $value): string
    {
        return strtr(rawurlencode($value), ['%21' => '!', '%27' => "'", '%28' => '(', '%29' => ')', '%2A' => '*']);
    }

    /**
     * Tela de origem de cada fluxo, para onde voltam os erros (`?erroGoogle=<código>`).
     *
     * @param  array{purpose?: ?string, next?: ?string, invite?: ?string}|null  $st
     */
    public static function originPath(?array $st): string
    {
        switch ($st['purpose'] ?? null) {
            case 'SIGNUP':
                return '/signup';
            case 'INVITE':
                return Js::truthy($st['invite'] ?? null) ? '/invite/'.self::encodeUriComponent($st['invite']) : '/login';
            case 'LINK':
                return '/app/profile/security';
            default:
                $next = self::safeNextPath($st['next'] ?? null);

                return $next !== null ? '/login?'.http_build_query(['next' => $next]) : '/login';
        }
    }

    /** @param array{purpose?: ?string, next?: ?string, invite?: ?string}|null $st */
    public static function errorPath(?array $st, string $code): string
    {
        $origin = self::originPath($st);

        return $origin.(str_contains($origin, '?') ? '&' : '?').'erroGoogle='.self::encodeUriComponent($code);
    }

    /** Destino absoluto no app: os redirecionamentos só apontam para APP_URL ou para o Google. */
    public function appUrl(string $path): string
    {
        return rtrim((string) config('orvya.app_url'), '/').(str_starts_with($path, '/') ? $path : '/login');
    }

    private function seal(array $value): string
    {
        return Crypto::encrypt(json_encode($value, Controller::JSON_FLAGS));
    }

    /** @return array<string, mixed>|null */
    private function open(mixed $raw, int $maxAgeMs): ?array
    {
        if (! is_string($raw) || Js::length($raw) > 4096) {
            return null;
        }
        try {
            $v = json_decode(Crypto::decrypt($raw), true, 512, JSON_THROW_ON_ERROR);
            if (! is_array($v) || ($v['v'] ?? null) !== 1 || (! is_int($v['iat'] ?? null) && ! is_float($v['iat'] ?? null)) || Js::now() - $v['iat'] > $maxAgeMs || $v['iat'] > Js::now() + 60000) {
                return null;
            }

            return $v;
        } catch (Throwable) {
            return null;
        }
    }

    private function setCookie(string $name, string $value, int $maxAgeMs): void
    {
        ResponseCookies::queue(new Cookie($name, $value, time() + (int) ($maxAgeMs / 1000), self::COOKIE_PATH, null, SessionService::secureCookies(), true, false, Cookie::SAMESITE_LAX));
    }

    private function clearCookie(string $name): void
    {
        ResponseCookies::queue(Cookie::create($name)->withValue('')->withExpires(1)->withPath(self::COOKIE_PATH)->withSecure(SessionService::secureCookies())->withHttpOnly(true)->withSameSite(Cookie::SAMESITE_LAX));
    }

    /** Nonce do popup/One Tap: o estado fica cifrado no navegador e nunca aceita identidade não verificada. */
    public function startIdentity(Request $req, array $input): array
    {
        // A tela de login pede um nonce a cada abertura: limite próprio e mais largo, como no da Apple.
        $this->rate->hit('google:identity:start:ip:'.$req->ip(), 60, 300);
        if (! $this->google->enabled()) {
            throw Errors::rule('GOOGLE_DISABLED', 'O Login com Google não está habilitado.');
        }
        $st = ['v' => 1, 'iat' => Js::now(), 'purpose' => 'LOGIN', 'nonce' => Crypto::token(24), 'next' => self::safeNextPath($input['next'] ?? null), 'remember' => $input['remember']];
        $this->setCookie(self::GOOGLE_IDENTITY_COOKIE, $this->seal($st), self::OAUTH_MAX_AGE_MS);

        return ['clientId' => GoogleOidcService::GOOGLE_IDENTITY_CLIENT_ID, 'nonce' => $st['nonce']];
    }

    /** Recebe o JWT do SDK, verifica assinatura/audiência/nonce e reaproveita as regras de login existentes. */
    public function identity(Request $req, string $credential): array
    {
        $st = $this->open($req->cookies->get(self::GOOGLE_IDENTITY_COOKIE), self::OAUTH_MAX_AGE_MS);
        $this->clearCookie(self::GOOGLE_IDENTITY_COOKIE);
        if (! $st || ($st['purpose'] ?? null) !== 'LOGIN' || ! is_string($st['nonce'] ?? null)) {
            return ['redirectTo' => self::errorPath(null, 'sessao-expirada')];
        }
        try {
            $this->rate->hit('google:identity:verify:ip:'.$req->ip(), 20, 300);
            if (! $this->google->enabled()) {
                throw new GoogleFlowError('indisponivel');
            }
            $identity = $this->google->verifyIdToken($credential, GoogleOidcService::GOOGLE_IDENTITY_CLIENT_ID, $st['nonce']);
            // Redis torna o consumo atômico mesmo se duas respostas do SDK chegarem juntas.
            $this->rate->hit('google:identity:nonce:'.Crypto::sha256($st['nonce']), 1, (int) (self::OAUTH_MAX_AGE_MS / 1000));

            $redirectTo = $this->login($req, $st, $identity);
            $this->rate->refund('google:identity:verify:ip:'.$req->ip());

            return ['redirectTo' => $redirectTo];
        } catch (Throwable $e) {
            return ['redirectTo' => self::errorPath($st, $this->codeOf($e))];
        }
    }

    /**
     * App do iPhone (`POST /auth/google/app/start`): o app abre o Google com o cliente iOS (PKCE, sem segredo) e este
     * nonce, troca o código pelo ID token direto no Google e o envia a `POST /auth/google/app/token`.
     *
     * @return array{clientId: string, nonce: string}
     */
    public function appStart(Request $req): array
    {
        // Um nonce a cada entrada, certa ou não: o mesmo limite do navegador.
        $this->rate->hit('google:app:start:ip:'.$req->ip(), 60, 300);
        $clientId = (string) config('orvya.google.ios_client_id');
        if (! $this->google->enabled() || $clientId === '') {
            throw Errors::rule('GOOGLE_DISABLED', self::APP_MESSAGES['indisponivel']);
        }
        $nonce = Crypto::token(24);
        Redis::connection()->setex(self::APP_NONCE_PREFIX.Crypto::sha256($nonce), self::APP_NONCE_TTL, '1');

        return ['clientId' => $clientId, 'nonce' => $nonce];
    }

    /**
     * `POST /auth/google/app/token`: confere assinatura, emissor, audiência (cliente iOS) e o nonce de uso único, e entra
     * só em conta já ligada ao Google (`googleSub`): esta rota não cadastra escritório (o cadastro do app é
     * `POST /auth/google/app/signup/start`). Abre a sessão com os cookies na resposta.
     */
    public function appSignIn(Request $req, string $idToken): array
    {
        try {
            $identity = $this->appIdentity($req, $idToken);
            $user = User::admin()->where('googleSub', $identity['sub'])->first();
            if (! $user) {
                $sameEmail = User::admin()->where('email', $identity['email'])->first();
                throw new GoogleFlowError($sameEmail && ! $this->auth->isUnclaimedInvitee($sameEmail) ? 'vinculo-necessario' : 'sem-conta');
            }
            $this->assertAppUser($user, $identity);
        } catch (GoogleFlowError $e) {
            throw self::appFailure($e);
        }

        // O iPhone mantém a sessão (como "Lembrar de mim"); expiração e revogação seguem no servidor.
        $started = $this->auth->startSession($req, $user, true, 'GOOGLE');
        $this->rate->refund('google:app:verify:ip:'.$req->ip());

        return $started;
    }

    /**
     * `POST /auth/google/app/signup/start`: "Continuar com o Google" do app do iPhone, com o mesmo token e nonce do
     * login. Conta já ligada ao Google entra direto. Sem conta e com o cadastro aberto, a identidade verificada volta
     * cifrada no corpo (o app não guarda cookies além da sessão), e o app a devolve em `POST /auth/google/app/signup`
     * com o nome e o celular, como a segunda etapa do cadastro pelo Google no web. Com o cadastro fechado, "sem-conta".
     * Um e-mail já cadastrado nunca é ligado sozinho.
     *
     * @return array<string, mixed> a sessão (`redirectTo`) ou `signup` com `token`, `email` e `name`
     */
    public function appSignupStart(Request $req, string $idToken): array
    {
        try {
            $identity = $this->appIdentity($req, $idToken);
            $user = User::admin()->where('googleSub', $identity['sub'])->first();
            if ($user) {
                $this->assertAppUser($user, $identity);
            } else {
                $sameEmail = User::admin()->where('email', $identity['email'])->first();
                if ($sameEmail && ! $this->auth->isUnclaimedInvitee($sameEmail)) {
                    throw new GoogleFlowError('vinculo-necessario');
                }
                if (! Js::truthy($this->settings->get('signup.enabled', false))) {
                    throw new GoogleFlowError('sem-conta');
                }
            }
        } catch (GoogleFlowError $e) {
            throw self::appFailure($e);
        }
        if ($user) {
            $started = $this->auth->startSession($req, $user, true, 'GOOGLE');
            $this->rate->refund('google:app:verify:ip:'.$req->ip());

            return $started;
        }

        return ['signup' => ['token' => $this->seal(['v' => 1, 'iat' => Js::now()] + $identity), 'email' => $identity['email'], 'name' => $identity['name']]];
    }

    /**
     * ID token do cliente iOS conferido (assinatura, emissor, audiência) com o nonce de uso único emitido em
     * `POST /auth/google/app/start`.
     *
     * @return array{sub: string, email: string, name: string}
     */
    private function appIdentity(Request $req, string $idToken): array
    {
        $this->rate->hit('google:app:verify:ip:'.$req->ip(), 20, 300);
        $clientId = (string) config('orvya.google.ios_client_id');
        if (! $this->google->enabled() || $clientId === '') {
            throw new GoogleFlowError('indisponivel');
        }
        $nonce = self::claimedNonce($idToken);
        // Uso único: só quem apaga o nonce segue, mesmo com dois envios simultâneos do mesmo token.
        if ($nonce === null || (int) Redis::connection()->del(self::APP_NONCE_PREFIX.Crypto::sha256($nonce)) !== 1) {
            throw new GoogleFlowError('sessao-expirada');
        }

        return $this->google->verifyIdToken($idToken, $clientId, $nonce);
    }

    /** @param  array{sub: string, email: string, name: string}  $identity */
    private function assertAppUser(User $user, array $identity): void
    {
        if (! $user->isActive) {
            throw new GoogleFlowError('desativado');
        }
        if ($user->googleEmail !== $identity['email']) {
            $user->update(['googleEmail' => $identity['email']]);
        }
    }

    private static function appFailure(GoogleFlowError $e): AppError
    {
        $reason = array_key_exists($e->flowCode, self::APP_MESSAGES) ? $e->flowCode : 'falhou';

        return new AppError(422, 'GOOGLE_LOGIN_FAILED', self::APP_MESSAGES[$reason], ['reason' => $reason]);
    }

    /** Nonce declarado no token (ainda sem verificar): só serve para achar o nonce guardado; a assinatura vem depois. */
    private static function claimedNonce(string $idToken): ?string
    {
        $parts = explode('.', $idToken);
        if (count($parts) !== 3) {
            return null;
        }
        $payload = json_decode((string) base64_decode(strtr($parts[1], '-_', '+/')), true);
        $nonce = is_array($payload) ? ($payload['nonce'] ?? null) : null;

        return is_string($nonce) && $nonce !== '' && strlen($nonce) <= 128 ? $nonce : null;
    }

    /** Início dos fluxos públicos (LOGIN, SIGNUP, INVITE): devolve o endereço para onde redirecionar. */
    public function start(Request $req, array $q): string
    {
        if (($q['app'] ?? null) === 'android') {
            return $this->startApp($req, $q);
        }
        $st = ['purpose' => $q['purpose'], 'next' => self::safeNextPath($q['next'] ?? null), 'invite' => $q['invite'] ?? null];
        try {
            $this->rate->hit('google:start:ip:'.$req->ip(), 60, 300);
            $creds = $this->google->credentials();
            if (! $creds) {
                throw new GoogleFlowError('indisponivel');
            }
            $loginHint = null;
            if ($q['purpose'] === 'SIGNUP' && ! Js::truthy($this->settings->get('signup.enabled', false))) {
                throw new GoogleFlowError('cadastro-desativado');
            }
            if ($q['purpose'] === 'INVITE') {
                if (! Js::truthy($q['invite'] ?? null)) {
                    throw new GoogleFlowError('convite-invalido');
                }
                $loginHint = $this->auth->usableInvite($q['invite'])->user->email;
            }

            return $this->redirectToGoogle($creds, [
                'purpose' => $q['purpose'],
                'next' => $st['next'],
                'remember' => ($q['remember'] ?? null) === '1' || ($q['remember'] ?? null) === 'true',
                'invite' => $q['invite'] ?? null,
            ] + $this->keepOrigin($req, $q['purpose']), $loginHint);
        } catch (Throwable $e) {
            return $this->appUrl(self::errorPath($st, $this->codeOf($e)));
        }
    }

    /**
     * Android (Custom Tab): só entrada em conta já vinculada, sem cadastro de escritório. O app manda o
     * `challenge` (S256) do seu verificador; o retorno leva um código de uso único para `orvya://auth/google`, trocado pela
     * sessão em `POST /auth/google/app/exchange` com o verificador. A sessão nunca fica no navegador do sistema.
     */
    private function startApp(Request $req, array $q): string
    {
        try {
            if (($q['purpose'] ?? 'LOGIN') !== 'LOGIN' || ! is_string($q['challenge'] ?? null) || ! preg_match('/^[A-Za-z0-9_-]{43}$/D', $q['challenge'])) {
                throw new GoogleFlowError('falhou');
            }
            $this->rate->hit('google:start:ip:'.$req->ip(), 60, 300);
            $creds = $this->google->credentials();
            if (! $creds) {
                throw new GoogleFlowError('indisponivel');
            }

            return $this->redirectToGoogle($creds, ['purpose' => 'LOGIN', 'app' => $q['app'], 'appChallenge' => $q['challenge']]);
        } catch (Throwable $e) {
            return self::appReturn(['erro' => $this->codeOf($e)]);
        }
    }

    /** @param array<string, string> $params */
    private static function appReturn(array $params): string
    {
        return self::APP_RETURN_URL.'?'.http_build_query($params, '', '&', PHP_QUERY_RFC3986);
    }

    /** Conta vinculada ao Google: guarda o código de uso único do app (sem abrir sessão no navegador). */
    private function appLogin(array $st, array $identity): string
    {
        $user = User::admin()->where('googleSub', $identity['sub'])->first();
        if (! $user) {
            $sameEmail = User::admin()->where('email', $identity['email'])->first();
            throw new GoogleFlowError($sameEmail && ! $this->auth->isUnclaimedInvitee($sameEmail) ? 'vinculo-necessario' : 'sem-conta');
        }
        if (! $user->isActive) {
            throw new GoogleFlowError('desativado');
        }
        if ($user->googleEmail !== $identity['email']) {
            $user->update(['googleEmail' => $identity['email']]);
        }
        $code = Crypto::token(32);
        $payload = ['userId' => $user->id, 'sub' => $identity['sub'], 'challenge' => (string) $st['appChallenge']];
        Redis::connection()->setex(self::APP_CODE_PREFIX.Crypto::sha256($code), self::APP_CODE_TTL, json_encode($payload, JSON_UNESCAPED_SLASHES));

        return self::appReturn(['code' => $code]);
    }

    /** `POST /auth/google/app/exchange`: confere o verificador PKCE do app, consome o código e abre a sessão (cookies na resposta). */
    public function appExchange(Request $req, string $code, string $verifier): array
    {
        $this->rate->hit('google:app:exchange:ip:'.$req->ip(), 20, 300);
        $redis = Redis::connection();
        $key = self::APP_CODE_PREFIX.Crypto::sha256($code);
        $raw = $redis->get($key);
        // Uso único: só quem apaga a chave segue, mesmo com duas trocas simultâneas.
        if (! is_string($raw) || (int) $redis->del($key) !== 1) {
            throw Errors::rule('GOOGLE_CODE_INVALID', 'O acesso pelo Google expirou. Tente entrar de novo.');
        }
        $data = json_decode($raw, true);
        $challenge = rtrim(strtr(base64_encode(hash('sha256', $verifier, true)), '+/', '-_'), '=');
        if (! is_array($data) || ! is_string($data['challenge'] ?? null) || ! Crypto::safeEqual($data['challenge'], $challenge)) {
            throw Errors::rule('GOOGLE_CODE_INVALID', 'O acesso pelo Google expirou. Tente entrar de novo.');
        }
        $user = User::admin()->where('id', (string) ($data['userId'] ?? ''))->where('googleSub', (string) ($data['sub'] ?? ''))->first();
        if (! $user) {
            throw Errors::rule('GOOGLE_CODE_INVALID', 'O acesso pelo Google expirou. Tente entrar de novo.');
        }

        // O iPhone mantém a sessão (como "Lembrar de mim"); expiração e revogação seguem no servidor.
        $started = $this->auth->startSession($req, $user, true, 'GOOGLE');
        $this->rate->refund('google:app:exchange:ip:'.$req->ip());

        return $started;
    }

    /** Meu perfil › Identificação: conectar a conta Google exige a senha atual (confirmação de identidade). */
    public function startLink(Request $req, string $password): array
    {
        $c = Ctx::get();
        if ($c->impersonatedBy) {
            throw Errors::forbidden('Encerre a impersonação antes de conectar uma conta Google.');
        }
        $this->rate->hit("google:link:{$c->userId}", 10, 900);
        $creds = $this->google->credentials();
        if (! $creds) {
            throw Errors::rule('GOOGLE_DISABLED', 'O Login com Google não está habilitado.');
        }
        // Mesma chave da troca de senha, do celular e da desconexão: somadas, as rotas não viram um oráculo maior.
        $this->auth->limitPasswordCheck($c->userId);
        $user = User::admin()->findOrFail($c->userId);
        if (! AuthService::verifyPassword($user->passwordHash, $password)) {
            throw Errors::field('password', AuthService::hasOwnPassword($user) ? 'Senha incorreta.' : 'Sua conta ainda não tem senha. Defina uma em "Esqueceu a senha?" antes de conectar o Google.');
        }

        return ['url' => $this->redirectToGoogle($creds, ['purpose' => 'LINK', 'userId' => $user->id, 'sessionId' => $c->sessionId], $user->email)];
    }

    /** @param array<string, mixed> $extra */
    private function redirectToGoogle(array $creds, array $extra, ?string $loginHint = null): string
    {
        ['verifier' => $verifier, 'challenge' => $challenge] = $this->google->pkce();
        $st = ['v' => 1] + $extra + ['state' => (($extra['app'] ?? null) !== null ? self::APP_STATE_PREFIX : '').Crypto::token(24), 'nonce' => Crypto::token(24), 'verifier' => $verifier, 'iat' => Js::now()];
        $this->setCookie(self::OAUTH_COOKIE, $this->seal($st), self::OAUTH_MAX_AGE_MS);

        return $this->google->authorizationUrl($creds, ['state' => $st['state'], 'nonce' => $st['nonce'], 'challenge' => $challenge, 'loginHint' => $loginHint]);
    }

    /** `GET /auth/google/callback`: valida estado e tokens e executa a regra do fluxo. Devolve o destino. */
    public function callback(Request $req, array $q): string
    {
        $st = $this->open($req->cookies->get(self::OAUTH_COOKIE), self::OAUTH_MAX_AGE_MS);
        // Uso único: o estado é descartado em qualquer resultado.
        $this->clearCookie(self::OAUTH_COOKIE);
        $isApp = $st ? ($st['app'] ?? null) !== null : is_string($q['state'] ?? null) && str_starts_with($q['state'], self::APP_STATE_PREFIX);
        if (! $st) {
            return $isApp ? self::appReturn(['erro' => 'sessao-expirada']) : $this->appUrl(self::errorPath(null, 'sessao-expirada'));
        }
        try {
            if (! is_string($q['state'] ?? null) || ! Crypto::safeEqual($q['state'], (string) ($st['state'] ?? ''))) {
                throw new GoogleFlowError('falhou');
            }
            if (array_key_exists('error', $q)) {
                throw new GoogleFlowError($q['error'] === 'access_denied' ? 'cancelado' : 'falhou');
            }
            if (! is_string($q['code'] ?? null) || $q['code'] === '' || Js::length($q['code']) > 2048) {
                throw new GoogleFlowError('falhou');
            }
            $creds = $this->google->credentials();
            if (! $creds) {
                throw new GoogleFlowError('indisponivel');
            }
            $identity = $this->google->exchange($creds, $q['code'], $st['verifier'], $st['nonce']);
            if ($isApp) {
                return $this->appLogin($st, $identity);
            }

            return $this->appUrl($this->run($req, $st, $identity));
        } catch (Throwable $e) {
            $code = $this->codeOf($e);
            if ($code === 'falhou' && ! $e instanceof GoogleFlowError) {
                Log::error('Retorno do Google falhou: '.$e->getMessage());
            }

            return $isApp ? self::appReturn(['erro' => $code]) : $this->appUrl(self::errorPath($st, $code));
        }
    }

    private function codeOf(Throwable $e): string
    {
        if ($e instanceof GoogleFlowError) {
            return $e->flowCode;
        }
        if ($e instanceof AppError) {
            return self::APP_ERROR_CODES[$e->errorCode] ?? ($e->status === 429 ? 'limite' : 'falhou');
        }
        if ($e instanceof UniqueConstraintViolationException) {
            return 'conta-ligada';
        }

        return 'falhou';
    }

    /** @param array{sub: string, email: string, name: string} $identity */
    private function run(Request $req, array $st, array $identity): string
    {
        return match ($st['purpose'] ?? null) {
            'LOGIN', 'SIGNUP' => $this->login($req, $st, $identity),
            'INVITE' => $this->acceptInvite($req, $st, $identity),
            'LINK' => $this->link($st, $identity),
            default => throw new GoogleFlowError('falhou'),
        };
    }

    /**
     * LOGIN/SIGNUP: entra somente pela conta Google previamente vinculada (`googleSub`). Um e-mail já cadastrado nunca é
     * vinculado automaticamente ("vinculo-necessario"): o usuário entra com a senha e conecta o Google em Meu perfil.
     * Sem conta: cadastro de escritório, se estiver aberto.
     *
     * @param  array{sub: string, email: string, name: string}  $identity
     */
    private function login(Request $req, array $st, array $identity): string
    {
        $user = User::admin()->where('googleSub', $identity['sub'])->first();
        if (! $user) {
            $sameEmail = User::admin()->where('email', $identity['email'])->first();
            if ($sameEmail && ! $this->auth->isUnclaimedInvitee($sameEmail)) {
                throw new GoogleFlowError('vinculo-necessario');
            }
            if (! Js::truthy($this->settings->get('signup.enabled', false))) {
                throw new GoogleFlowError('sem-conta');
            }
            $pending = ['v' => 1, 'iat' => Js::now()] + $identity + (is_string($st['originRef'] ?? null) ? ['originRef' => $st['originRef']] : []);
            $this->setCookie(self::GOOGLE_SIGNUP_COOKIE, $this->seal($pending), self::SIGNUP_MAX_AGE_MS);

            return ($st['purpose'] ?? null) === 'LOGIN' ? '/signup?google=1&aviso=sem-conta' : '/signup?google=1';
        }
        if (! $user->isActive) {
            throw new GoogleFlowError('desativado');
        }
        if ($user->googleEmail !== $identity['email']) {
            $user->update(['googleEmail' => $identity['email']]);
        }
        $r = $this->auth->startSession($req, $user, ! empty($st['remember']), 'GOOGLE');

        return ($r['redirectTo'] === '/portal' ? null : self::safeNextPath($st['next'] ?? null)) ?? $r['redirectTo'];
    }

    /**
     * INVITE: o e-mail verificado do Google precisa ser o do convite. Ativa o vínculo pelo mesmo
     * roteiro do aceite com senha e conecta a conta Google ao usuário convidado.
     *
     * @param  array{sub: string, email: string, name: string}  $identity
     */
    private function acceptInvite(Request $req, array $st, array $identity): string
    {
        $m = $this->auth->usableInvite($st['invite'] ?? '');
        if (mb_strtolower($m->user->email, 'UTF-8') !== $identity['email']) {
            throw new GoogleFlowError('convite-email');
        }
        if ($m->user->googleSub && $m->user->googleSub !== $identity['sub']) {
            throw new GoogleFlowError('conta-ligada');
        }
        $other = User::admin()->where('googleSub', $identity['sub'])->first(['id']);
        if ($other && $other->id !== $m->userId) {
            throw new GoogleFlowError('conta-ligada');
        }
        $data = ['googleSub' => $identity['sub'], 'googleEmail' => $identity['email'], 'googleLinkedAt' => $m->user->googleLinkedAt ?? Carbon::now()];
        if (! $m->user->passwordChangedAt && AuthService::hasOwnPassword($m->user)) {
            $data['passwordChangedAt'] = Carbon::now();
        }
        $r = $this->auth->activateInvite($req, $m, $data, static function () use ($m, $identity) {
            // O e-mail do convidado pode ter mudado entre o início e o retorno.
            $fresh = User::admin()->findOrFail($m->userId, ['email', 'isActive']);
            if (! $fresh->isActive || mb_strtolower($fresh->email, 'UTF-8') !== $identity['email']) {
                throw new GoogleFlowError('convite-email');
            }
        });
        $this->audit->log(['action' => 'auth.google.link', 'entity' => 'User', 'entityId' => $m->userId, 'after' => ['googleEmail' => $identity['email'], 'via' => 'invite']]);

        return $r['redirectTo'];
    }

    /**
     * LINK: conecta a conta Google ao usuário da sessão que iniciou o fluxo (o e-mail do Google pode
     * ser diferente). Uma conta Google só pode estar ligada a um usuário. Encerra as demais sessões.
     *
     * @param  array{sub: string, email: string, name: string}  $identity
     */
    private function link(array $st, array $identity): string
    {
        $c = Ctx::get();
        if (! Js::truthy($st['userId'] ?? null) || ! Js::truthy($st['sessionId'] ?? null) || $c->userId !== $st['userId'] || $c->sessionId !== $st['sessionId']) {
            throw new GoogleFlowError('sessao-expirada');
        }
        Db::adminTx(function () use ($st, $identity) {
            $user = $this->auth->lockIdentity($st['userId']);
            $session = $this->auth->lockSession($user->id, $st['sessionId']);
            $now = Carbon::now();
            if (! $session || $session->kind !== 'APP' || $session->impersonatedBy) {
                throw new GoogleFlowError('sessao-expirada');
            }
            $other = User::admin()->where('googleSub', $identity['sub'])->first(['id']);
            if ($other && $other->id !== $st['userId']) {
                throw new GoogleFlowError('conta-ligada');
            }
            User::admin()->where('id', $user->id)->update(['googleSub' => $identity['sub'], 'googleEmail' => $identity['email'], 'googleLinkedAt' => $now, 'passwordChangedAt' => $user->passwordChangedAt ?? $now]);
            Session::admin()->where('userId', $user->id)->whereNull('revokedAt')->where('id', '!=', $session->id)->update(['revokedAt' => $now]);
        });
        $this->audit->log(['action' => 'auth.google.link', 'entity' => 'User', 'entityId' => $st['userId'], 'tenantId' => null, 'after' => ['googleEmail' => $identity['email']]]);

        return '/app/profile/security?google=conectada';
    }

    public function unlink(string $password): void
    {
        $c = Ctx::get();
        if ($c->impersonatedBy) {
            throw Errors::forbidden('Encerre a impersonação antes de desconectar a conta Google.');
        }
        $this->auth->limitPasswordCheck($c->userId);
        $user = User::admin()->findOrFail($c->userId);
        if (! $user->googleSub) {
            return;
        }
        if (! AuthService::verifyPassword($user->passwordHash, $password)) {
            throw Errors::field('password', $user->passwordChangedAt ? 'Senha incorreta.' : 'Sua conta ainda não tem senha. Defina uma em "Esqueceu a senha?" antes de desconectar o Google.');
        }
        $previousEmail = Db::adminTx(function () use ($user, $c) {
            $current = $this->auth->lockIdentity($user->id);
            $session = $this->auth->lockSession($user->id, $c->sessionId);
            if (! $session || $session->kind !== 'APP' || $session->impersonatedBy || $current->passwordHash !== $user->passwordHash) {
                throw Errors::unauthenticated();
            }
            if ($current->googleSub !== $user->googleSub) {
                throw Errors::conflict('GOOGLE_LINK_CHANGED', 'Sua conta Google foi alterada. Recarregue a página antes de desconectar.');
            }
            User::admin()->where('id', $user->id)->update(['googleSub' => null, 'googleEmail' => null, 'googleLinkedAt' => null]);
            // Como no vínculo: sessões abertas pelo Google não sobrevivem à desconexão.
            Session::admin()->where('userId', $user->id)->whereNull('revokedAt')->where('id', '!=', $session->id)->update(['revokedAt' => Carbon::now()]);

            return $current->googleEmail;
        });
        $this->audit->log(['action' => 'auth.google.unlink', 'entity' => 'User', 'entityId' => $user->id, 'tenantId' => null, 'before' => ['googleEmail' => $previousEmail]]);
    }

    /**
     * Identidade guardada entre o Google e a última etapa: no cookie (web) ou no `signupToken` que o app do iPhone
     * recebeu em `POST /auth/google/app/signup/start` (mesmo conteúdo cifrado e a mesma validade).
     *
     * @return array<string, mixed>|null
     */
    private function pendingSignup(Request $req, ?string $token = null): ?array
    {
        return $this->open($token ?? $req->cookies->get(self::GOOGLE_SIGNUP_COOKIE), self::SIGNUP_MAX_AGE_MS);
    }

    /** @return array{email: string, name: string} */
    public function signupInfo(Request $req): array
    {
        $p = $this->pendingSignup($req);
        if (! $p) {
            throw Errors::rule('GOOGLE_SIGNUP_EXPIRED', 'A confirmação do Google expirou. Clique em "Continuar com Google" novamente.');
        }

        return ['email' => $p['email'], 'name' => $p['name']];
    }

    /**
     * Conclui o cadastro com a identidade e o e-mail já verificados pelo Google. O celular é opcional (12/2026) e,
     * quando informado, não é confirmado: o escritório é criado na hora. `$token`: a identidade que o app do iPhone devolve no corpo
     * (`POST /auth/google/app/signup`); sem ele, a do cookie do web.
     *
     * @return array<string, mixed>
     */
    public function signup(Request $req, array $input, ?string $token = null): array
    {
        $this->auth->assertSignupOpen($req);
        $p = $this->pendingSignup($req, $token);
        if (! $p) {
            throw Errors::rule('GOOGLE_SIGNUP_EXPIRED', 'A confirmação do Google expirou. Clique em "Continuar com Google" novamente.');
        }
        $taken = User::admin()->where('email', $p['email'])->orWhere('googleSub', $p['sub'])->first();
        if ($taken && ! $this->auth->isUnclaimedInvitee($taken)) {
            throw Errors::conflict('GOOGLE_ACCOUNT_EXISTS', 'Já existe uma conta Orvya para este e-mail. Entre com sua senha e conecte o Google em Meu perfil.');
        }
        // Senha aleatória e descartada: o acesso é pelo Google até o usuário definir uma senha.
        $passwordHash = AuthService::hashPassword(Crypto::token(32));
        $officeName = Js::truthy($input['officeName'] ?? null) ? Js::trim($input['officeName']) : '';
        $name = Js::truthy($input['name'] ?? null) ? $input['name'] : $p['name'];
        $sources = $input['attribution']['sources'] ?? [];
        $user = [
            'email' => $p['email'],
            'name' => $input['name'],
            'phone' => $input['phone'] ?? null,
            'passwordHash' => $passwordHash,
            'signupSources' => $sources,
            'signupSourceOther' => isset($input['attribution']) && in_array('OTHER', $sources, true) ? $input['attribution']['other'] : null,
            'signupProcessVolume' => $input['processVolume'] ?? null,
            'googleSub' => $p['sub'],
            'googleEmail' => $p['email'],
            'googleLinkedAt' => Carbon::now(),
        ];
        $office = [
            'officeName' => $officeName !== '' ? $officeName : mb_substr('Escritório de '.$name, 0, 120),
            'user' => $user,
            // Origem guardada no servidor antes de sair para o Google; sem ela (popup, One Tap), a que a tela enviou.
            'origin' => $this->takeOrigin($p['originRef'] ?? null) ?: Origin::sanitize(is_array($input['origin'] ?? null) ? $input['origin'] : null),
            'channel' => 'GOOGLE',
        ];
        $r = $this->auth->completeProviderOfficeSignup($req, $office, 'GOOGLE', $token !== null);
        if ($token === null) {
            $this->clearCookie(self::GOOGLE_SIGNUP_COOKIE);
        }

        return $r;
    }

    /**
     * Cadastro ou entrada pelo Google com origem na URL (`/auth/google/start?purpose=SIGNUP&utm_source=…`): a origem
     * fica no servidor (Redis, 30 minutos) e só uma referência aleatória vai no estado do fluxo.
     *
     * @return array{originRef?: string}
     */
    private function keepOrigin(Request $req, string $purpose): array
    {
        $origin = Origin::sanitize($req->query());
        if (! in_array($purpose, ['SIGNUP', 'LOGIN'], true) || $origin === []) {
            return [];
        }
        try {
            $ref = Crypto::token(16);
            Redis::connection()->setex(self::ORIGIN_PREFIX.$ref, self::ORIGIN_TTL, json_encode($origin, JSON_UNESCAPED_SLASHES));

            return ['originRef' => $ref];
        } catch (Throwable $e) {
            report($e);

            return [];
        }
    }

    /** @return array<string, string> a origem guardada (uso único), ou vazio */
    private function takeOrigin(mixed $ref): array
    {
        if (! is_string($ref) || ! preg_match('/^[A-Za-z0-9_-]{8,64}$/D', $ref)) {
            return [];
        }
        try {
            $redis = Redis::connection();
            $raw = $redis->get(self::ORIGIN_PREFIX.$ref);
            $redis->del(self::ORIGIN_PREFIX.$ref);
            $data = is_string($raw) ? json_decode($raw, true) : null;

            return Origin::sanitize(is_array($data) ? $data : null);
        } catch (Throwable $e) {
            report($e);

            return [];
        }
    }
}
