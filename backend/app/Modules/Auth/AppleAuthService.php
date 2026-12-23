<?php

namespace App\Modules\Auth;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Http\Controller;
use App\Core\Http\ResponseCookies;
use App\Core\Services\AppleFlowError;
use App\Core\Services\AppleIdService;
use App\Core\Services\AuditService;
use App\Core\Services\RateLimitService;
use App\Core\Services\SessionService;
use App\Core\Services\SettingsService;
use App\Core\Shared\Origin;
use App\Core\Support\Crypto;
use App\Core\Support\Js;
use App\Models\Session;
use App\Models\User;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Redis;
use Symfony\Component\HttpFoundation\Cookie;
use Throwable;

/**
 * Iniciar sessão com a Apple no app do iPhone e no aplicativo web (popup do Apple JS, Services ID), no mesmo modelo do
 * Google: entra só a conta já ligada ao ID Apple (`appleSub`), e o vínculo é feito em Meu perfil › Identificação com a senha
 * atual. Um e-mail igual nunca liga as contas sozinho. O nonce é emitido pelo servidor (Redis, 10 minutos, uso único).
 * O Services ID é agrupado ao App ID do iPhone, então o mesmo ID Apple tem o mesmo `sub` nos dois.
 */
class AppleAuthService
{
    private const NONCE_PREFIX = 'apple:app:nonce:';

    private const NONCE_TTL = 600;

    /** Identidade verificada guardada (cifrada) entre o popup da Apple e a última etapa do cadastro. */
    private const SIGNUP_COOKIE = 'orvya_apple_signup';

    private const SIGNUP_COOKIE_PATH = '/api/v1/auth/apple';

    private const SIGNUP_MAX_AGE_MS = 30 * 60 * 1000;

    private const SIGNUP_EXPIRED = 'A confirmação da Apple expirou. Clique em "Cadastrar com a Apple" novamente.';

    private const MESSAGES = [
        'indisponivel' => 'O login com a Apple não está disponível no momento.',
        'sessao-expirada' => 'A tentativa de login com a Apple expirou. Tente novamente.',
        'vinculo-necessario' => 'Já existe uma conta Orvya com este e-mail. Entre com e-mail e senha e conecte a Apple em Meu perfil › Identificação.',
        'sem-conta' => 'Não há conta Orvya ligada a este ID Apple. Entre com e-mail e senha e conecte a Apple em Meu perfil › Identificação.',
        'desativado' => 'Sua conta está desativada. Procure o administrador do escritório.',
        'cadastro-desativado' => 'O cadastro de novos escritórios está desativado.',
        'sem-email' => 'A Apple não informou o e-mail desta conta. Cadastre-se com e-mail e senha.',
        'falhou' => 'Não foi possível entrar com a Apple. Tente novamente.',
    ];

    public function __construct(
        private AppleIdService $apple,
        private AuthService $auth,
        private RateLimitService $rate,
        private AuditService $audit,
        private SettingsService $settings,
    ) {}

    /** `POST /auth/apple/app/start`: nonce de uso único para o pedido ao ID Apple (login ou vínculo). */
    public function start(Request $req): array
    {
        // Um nonce a cada entrada, certa ou não: o mesmo limite do navegador.
        $this->rate->hit('apple:start:ip:'.$req->ip(), 60, 300);

        return ['nonce' => $this->issueNonce(), 'clientId' => $this->apple->clientId()];
    }

    private function issueNonce(): string
    {
        $nonce = Crypto::token(24);
        Redis::connection()->setex(self::NONCE_PREFIX.Crypto::sha256($nonce), self::NONCE_TTL, '1');

        return $nonce;
    }

    /**
     * `POST /auth/apple/web/start`: nonce de uso único e o Services ID para o popup da Apple no navegador (login ou
     * vínculo). Desligado sem o Services ID configurado.
     */
    public function startWeb(Request $req): array
    {
        $clientId = $this->apple->webClientId();
        if ($clientId === null) {
            throw Errors::rule('APPLE_DISABLED', self::MESSAGES['indisponivel']);
        }

        // A tela de login pede um nonce a cada abertura (o popup precisa dele já no clique): limite próprio e mais largo.
        $this->rate->hit('apple:web:start:ip:'.$req->ip(), 60, 300);

        return ['clientId' => $clientId, 'redirectUri' => $this->apple->webRedirectUri(), 'nonce' => $this->issueNonce()];
    }

    /**
     * `POST /auth/apple/app/token` (iPhone) e `POST /auth/apple/web/token` (navegador): identity token de conta já
     * ligada vira a sessão (cookies na resposta). Cada rota aceita só o próprio cliente na audiência.
     */
    public function signIn(Request $req, string $identityToken, bool $web = false, bool $remember = true): array
    {
        $this->rate->hit('apple:verify:ip:'.$req->ip(), 20, 300);
        try {
            if ($web && $this->apple->webClientId() === null) {
                throw new AppleFlowError('indisponivel');
            }
            $identity = $this->verify($identityToken, [$web ? (string) $this->apple->webClientId() : $this->apple->clientId()]);
            $user = User::admin()->where('appleSub', $identity['sub'])->first();
            if (! $user) {
                $sameEmail = $identity['email'] ? User::admin()->where('email', $identity['email'])->first() : null;
                throw new AppleFlowError($sameEmail && ! $this->auth->isUnclaimedInvitee($sameEmail) ? 'vinculo-necessario' : 'sem-conta');
            }
            if (! $user->isActive) {
                throw new AppleFlowError('desativado');
            }
        } catch (AppleFlowError $e) {
            throw self::failure($e);
        }

        // O iPhone mantém a sessão (como "Lembrar de mim"); no navegador vale a caixa "Manter conectado". Expiração e
        // revogação seguem no servidor.
        $started = $this->auth->startSession($req, $user, $web ? $remember : true, 'APPLE');
        $this->rate->refund('apple:verify:ip:'.$req->ip());

        return $started;
    }

    /**
     * `POST /auth/apple/web/signup/start`: "Cadastrar com a Apple". Conta já ligada ao ID Apple entra direto (como no
     * login). Sem conta e com o cadastro aberto, a identidade verificada fica num cookie cifrado (30 minutos) e a tela
     * segue para `/signup?apple=1`. Um e-mail já cadastrado nunca é ligado sozinho.
     *
     * @return array{redirectTo: string}
     */
    public function signupStart(Request $req, string $identityToken, ?string $name): array
    {
        $this->rate->hit('apple:verify:ip:'.$req->ip(), 20, 300);
        try {
            if ($this->apple->webClientId() === null) {
                throw new AppleFlowError('indisponivel');
            }
            $identity = $this->verify($identityToken, [(string) $this->apple->webClientId()]);
            $user = User::admin()->where('appleSub', $identity['sub'])->first();
            if ($user) {
                if (! $user->isActive) {
                    throw new AppleFlowError('desativado');
                }

                $started = $this->auth->startSession($req, $user, false, 'APPLE');
                $this->rate->refund('apple:verify:ip:'.$req->ip());

                return $started;
            }
            $email = $identity['email'] ? mb_strtolower($identity['email'], 'UTF-8') : null;
            if ($email === null) {
                throw new AppleFlowError('sem-email');
            }
            $sameEmail = User::admin()->where('email', $email)->first();
            if ($sameEmail && ! $this->auth->isUnclaimedInvitee($sameEmail)) {
                throw new AppleFlowError('vinculo-necessario');
            }
            if (! Js::truthy($this->settings->get('signup.enabled', false))) {
                throw new AppleFlowError('cadastro-desativado');
            }
        } catch (AppleFlowError $e) {
            throw self::failure($e);
        }
        $pending = ['v' => 1, 'iat' => Js::now(), 'sub' => $identity['sub'], 'email' => $email, 'name' => $name !== null ? mb_substr(trim($name), 0, 120) : ''];
        ResponseCookies::queue(new Cookie(self::SIGNUP_COOKIE, Crypto::encrypt(json_encode($pending, Controller::JSON_FLAGS)), time() + (int) (self::SIGNUP_MAX_AGE_MS / 1000), self::SIGNUP_COOKIE_PATH, null, SessionService::secureCookies(), true, false, Cookie::SAMESITE_LAX));

        return ['redirectTo' => '/signup?apple=1'];
    }

    /**
     * `POST /auth/apple/app/signup/start`: "Continuar com a Apple" do app do iPhone, com o identity token do bundle do
     * app e o nonce de `POST /auth/apple/app/start`. Conta já ligada ao ID Apple entra direto. Sem conta e com o
     * cadastro aberto, a identidade verificada volta cifrada no corpo (o app não guarda cookies além da sessão), e o app
     * a devolve em `POST /auth/apple/app/signup` com o nome e o celular, como a segunda etapa do cadastro pela Apple no
     * web. Com o cadastro fechado, "sem-conta". Um e-mail já cadastrado nunca é ligado sozinho.
     *
     * @return array<string, mixed> a sessão (`redirectTo`) ou `signup` com `token`, `email` e `name`
     */
    public function appSignupStart(Request $req, string $identityToken, ?string $name): array
    {
        $this->rate->hit('apple:verify:ip:'.$req->ip(), 20, 300);
        $email = null;
        try {
            $identity = $this->verify($identityToken, [$this->apple->clientId()]);
            $user = User::admin()->where('appleSub', $identity['sub'])->first();
            if ($user) {
                if (! $user->isActive) {
                    throw new AppleFlowError('desativado');
                }
            } else {
                $email = $identity['email'] ? mb_strtolower($identity['email'], 'UTF-8') : null;
                if ($email === null) {
                    throw new AppleFlowError('sem-email');
                }
                $sameEmail = User::admin()->where('email', $email)->first();
                if ($sameEmail && ! $this->auth->isUnclaimedInvitee($sameEmail)) {
                    throw new AppleFlowError('vinculo-necessario');
                }
                if (! Js::truthy($this->settings->get('signup.enabled', false))) {
                    throw new AppleFlowError('sem-conta');
                }
            }
        } catch (AppleFlowError $e) {
            throw self::failure($e);
        }
        if ($user) {
            // O iPhone mantém a sessão (como "Lembrar de mim"), como no login pelo app.
            $started = $this->auth->startSession($req, $user, true, 'APPLE');
            $this->rate->refund('apple:verify:ip:'.$req->ip());

            return $started;
        }
        $pending = ['v' => 1, 'iat' => Js::now(), 'sub' => $identity['sub'], 'email' => $email, 'name' => $name !== null ? mb_substr(trim($name), 0, 120) : ''];

        return ['signup' => ['token' => Crypto::encrypt(json_encode($pending, Controller::JSON_FLAGS)), 'email' => $email, 'name' => $pending['name']]];
    }

    /**
     * Identidade guardada entre a Apple e a última etapa: no cookie (web) ou no `signupToken` que o app do iPhone
     * recebeu em `POST /auth/apple/app/signup/start` (mesmo conteúdo cifrado e a mesma validade).
     *
     * @return array{sub: string, email: string, name: string}|null
     */
    private function pendingSignup(Request $req, ?string $token = null): ?array
    {
        $raw = $token ?? $req->cookies->get(self::SIGNUP_COOKIE);
        if (! is_string($raw) || Js::length($raw) > 4096) {
            return null;
        }
        try {
            $v = json_decode(Crypto::decrypt($raw), true, 512, JSON_THROW_ON_ERROR);
        } catch (Throwable) {
            return null;
        }
        if (! is_array($v) || ($v['v'] ?? null) !== 1 || ! is_numeric($v['iat'] ?? null) || Js::now() - $v['iat'] > self::SIGNUP_MAX_AGE_MS || $v['iat'] > Js::now() + 60000
            || ! is_string($v['sub'] ?? null) || ! is_string($v['email'] ?? null)) {
            return null;
        }

        return ['sub' => $v['sub'], 'email' => $v['email'], 'name' => is_string($v['name'] ?? null) ? $v['name'] : ''];
    }

    /** `GET /auth/apple/signup`: e-mail e nome da identidade guardada, para a tela do cadastro. */
    public function signupInfo(Request $req): array
    {
        $p = $this->pendingSignup($req);
        if (! $p) {
            throw Errors::rule('APPLE_SIGNUP_EXPIRED', self::SIGNUP_EXPIRED);
        }

        return ['email' => $p['email'], 'name' => $p['name']];
    }

    /**
     * `POST /auth/apple/signup` (web) e `POST /auth/apple/app/signup` (iPhone, com `$token`): conclui o cadastro com a
     * identidade e o e-mail verificados pela Apple (o e-mail pode ser o de retransmissão privada). O celular é
     * opcional (12/2026); o escritório é criado na hora, como no Google.
     *
     * @return array{redirectTo: string}
     */
    public function signup(Request $req, array $input, ?string $token = null): array
    {
        $this->auth->assertSignupOpen($req);
        $p = $this->pendingSignup($req, $token);
        if (! $p) {
            throw Errors::rule('APPLE_SIGNUP_EXPIRED', self::SIGNUP_EXPIRED);
        }
        $taken = User::admin()->where('email', $p['email'])->orWhere('appleSub', $p['sub'])->first();
        if ($taken && ! $this->auth->isUnclaimedInvitee($taken)) {
            throw Errors::conflict('APPLE_ACCOUNT_EXISTS', 'Já existe uma conta Orvya para este e-mail. Entre com sua senha e conecte a Apple em Meu perfil.');
        }
        $officeName = Js::truthy($input['officeName'] ?? null) ? Js::trim($input['officeName']) : '';
        $sources = $input['attribution']['sources'] ?? [];
        $office = [
            'officeName' => $officeName !== '' ? $officeName : mb_substr('Escritório de '.$input['name'], 0, 120),
            'user' => [
                'email' => $p['email'],
                'name' => $input['name'],
                'phone' => $input['phone'] ?? null,
                // Senha aleatória e descartada: o acesso é pela Apple até a pessoa definir uma senha.
                'passwordHash' => AuthService::hashPassword(Crypto::token(32)),
                'signupSources' => $sources,
                'signupSourceOther' => isset($input['attribution']) && in_array('OTHER', $sources, true) ? $input['attribution']['other'] : null,
                'signupProcessVolume' => $input['processVolume'] ?? null,
                'appleSub' => $p['sub'],
                'appleEmail' => $p['email'],
                'appleLinkedAt' => Carbon::now(),
            ],
            'origin' => Origin::sanitize(is_array($input['origin'] ?? null) ? $input['origin'] : null),
        ];
        $r = $this->auth->completeProviderOfficeSignup($req, $office, 'APPLE', $token !== null);
        if ($token === null) {
            ResponseCookies::queue(Cookie::create(self::SIGNUP_COOKIE)->withValue('')->withExpires(1)->withPath(self::SIGNUP_COOKIE_PATH)->withSecure(SessionService::secureCookies())->withHttpOnly(true)->withSameSite(Cookie::SAMESITE_LAX));
        }

        return $r;
    }

    /**
     * Meu perfil › Identificação › Conectar ID Apple: exige a senha atual (como o Google) e encerra as outras sessões. Com a
     * chave configurada, guarda o refresh token cifrado para revogar o acesso na desconexão e na exclusão da conta.
     */
    public function link(string $identityToken, ?string $authorizationCode, string $password): array
    {
        $c = Ctx::get();
        if ($c->impersonatedBy) {
            throw Errors::forbidden('Encerre a impersonação antes de conectar um ID Apple.');
        }
        // Mesma chave da troca de senha e do Google: somadas, as rotas não viram um oráculo maior.
        $this->auth->limitPasswordCheck($c->userId);
        $user = User::admin()->findOrFail($c->userId);
        if (! AuthService::verifyPassword($user->passwordHash, $password)) {
            throw Errors::field('password', AuthService::hasOwnPassword($user) ? 'Senha incorreta.' : 'Sua conta ainda não tem senha. Defina uma em "Esqueceu a senha?" antes de conectar a Apple.');
        }
        try {
            // Vale o token do iPhone ou o do navegador; o código é trocado pelo mesmo cliente que o emitiu.
            $identity = $this->verify($identityToken, $this->apple->audiences());
        } catch (AppleFlowError $e) {
            throw self::failure($e);
        }
        $other = User::admin()->where('appleSub', $identity['sub'])->first(['id']);
        if ($other && $other->id !== $user->id) {
            throw Errors::conflict('APPLE_ALREADY_LINKED', 'Este ID Apple já está ligado a outro usuário do Orvya.');
        }
        $refresh = $authorizationCode ? $this->apple->refreshToken($authorizationCode, $identity['aud']) : null;
        $previous = Db::adminTx(function () use ($user, $c, $identity, $refresh) {
            $current = $this->auth->lockIdentity($user->id);
            $session = $this->auth->lockSession($user->id, $c->sessionId);
            if (! $session || $session->kind !== 'APP' || $session->impersonatedBy || $current->passwordHash !== $user->passwordHash) {
                throw Errors::unauthenticated();
            }
            $now = Carbon::now();
            $sameApple = $current->appleSub === $identity['sub'];
            User::admin()->where('id', $user->id)->update([
                'appleSub' => $identity['sub'],
                'appleEmail' => $identity['email'] ?? ($sameApple ? $current->appleEmail : null),
                'appleLinkedAt' => $sameApple ? ($current->appleLinkedAt ?? $now) : $now,
                'appleRefreshTokenEnc' => $refresh !== null ? $this->apple->sealRefreshToken($refresh, $identity['aud']) : ($sameApple ? $current->appleRefreshTokenEnc : null),
                // Como no Google: a senha acabou de ser conferida, e a data distingue esta conta do cadastro só com a Apple.
                'passwordChangedAt' => $current->passwordChangedAt ?? $now,
            ]);
            // Como no Google: as outras sessões não sobrevivem a um novo meio de entrar na conta.
            Session::admin()->where('userId', $user->id)->whereNull('revokedAt')->where('id', '!=', $session->id)->update(['revokedAt' => $now]);

            return $sameApple ? null : $current->appleRefreshTokenEnc;
        });
        // Trocou de ID Apple: o acesso do anterior é revogado.
        $this->apple->revokeEncrypted($previous);
        $this->audit->log(['action' => 'auth.apple.link', 'entity' => 'User', 'entityId' => $user->id, 'tenantId' => null, 'after' => ['appleEmail' => $identity['email'], 'privateEmail' => $identity['privateEmail']]]);
        $fresh = User::admin()->findOrFail($user->id);

        return ['apple' => ['email' => $fresh->appleEmail, 'linkedAt' => $fresh->appleLinkedAt]];
    }

    /** Desconectar o ID Apple: senha atual, revogação na Apple e encerramento das outras sessões. */
    public function unlink(string $password): void
    {
        $c = Ctx::get();
        if ($c->impersonatedBy) {
            throw Errors::forbidden('Encerre a impersonação antes de desconectar o ID Apple.');
        }
        $this->auth->limitPasswordCheck($c->userId);
        $user = User::admin()->findOrFail($c->userId);
        if (! $user->appleSub) {
            return;
        }
        if (! AuthService::verifyPassword($user->passwordHash, $password)) {
            throw Errors::field('password', AuthService::hasOwnPassword($user) ? 'Senha incorreta.' : 'Sua conta ainda não tem senha. Defina uma em "Esqueceu a senha?" antes de desconectar a Apple.');
        }
        [$email, $refresh] = Db::adminTx(function () use ($user, $c) {
            $current = $this->auth->lockIdentity($user->id);
            $session = $this->auth->lockSession($user->id, $c->sessionId);
            if (! $session || $session->kind !== 'APP' || $session->impersonatedBy || $current->passwordHash !== $user->passwordHash) {
                throw Errors::unauthenticated();
            }
            if ($current->appleSub !== $user->appleSub) {
                throw Errors::conflict('APPLE_LINK_CHANGED', 'Seu ID Apple foi alterado. Atualize a tela antes de desconectar.');
            }
            User::admin()->where('id', $user->id)->update(['appleSub' => null, 'appleEmail' => null, 'appleLinkedAt' => null, 'appleRefreshTokenEnc' => null]);
            Session::admin()->where('userId', $user->id)->whereNull('revokedAt')->where('id', '!=', $session->id)->update(['revokedAt' => Carbon::now()]);

            return [$current->appleEmail, $current->appleRefreshTokenEnc];
        });
        $this->apple->revokeEncrypted($refresh);
        $this->audit->log(['action' => 'auth.apple.unlink', 'entity' => 'User', 'entityId' => $user->id, 'tenantId' => null, 'before' => ['appleEmail' => $email]]);
    }

    /**
     * @param  list<string>  $audiences
     * @return array{sub: string, email: ?string, privateEmail: bool, aud: string}
     */
    private function verify(string $identityToken, array $audiences): array
    {
        $nonce = AppleIdService::claimedNonce($identityToken);
        // Uso único: só quem apaga o nonce segue, mesmo com dois envios simultâneos do mesmo token.
        if ($nonce === null || (int) Redis::connection()->del(self::NONCE_PREFIX.Crypto::sha256($nonce)) !== 1) {
            throw new AppleFlowError('sessao-expirada');
        }

        return $this->apple->verifyIdentityToken($identityToken, $nonce, $audiences);
    }

    private static function failure(AppleFlowError $e): AppError
    {
        $reason = array_key_exists($e->flowCode, self::MESSAGES) ? $e->flowCode : 'falhou';

        return new AppError(422, 'APPLE_LOGIN_FAILED', self::MESSAGES[$reason], ['reason' => $reason]);
    }
}
