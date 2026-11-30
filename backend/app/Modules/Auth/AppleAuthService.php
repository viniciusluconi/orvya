<?php

namespace App\Modules\Auth;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Services\AppleFlowError;
use App\Core\Services\AppleIdService;
use App\Core\Services\AuditService;
use App\Core\Services\RateLimitService;
use App\Core\Support\Crypto;
use App\Models\Session;
use App\Models\User;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Redis;

/**
 * Iniciar sessão com a Apple no app do iPhone e no aplicativo web (popup do Apple JS, Services ID), no mesmo modelo do
 * Google: entra só a conta já ligada ao ID Apple (`appleSub`), e o vínculo é feito em Meu perfil › Segurança com a senha
 * atual. Um e-mail igual nunca liga as contas sozinho. O nonce é emitido pelo servidor (Redis, 10 minutos, uso único).
 * O Services ID é agrupado ao App ID do iPhone, então o mesmo ID Apple tem o mesmo `sub` nos dois.
 */
class AppleAuthService
{
    private const NONCE_PREFIX = 'apple:app:nonce:';

    private const NONCE_TTL = 600;

    private const MESSAGES = [
        'indisponivel' => 'O login com a Apple não está disponível no momento.',
        'sessao-expirada' => 'A tentativa de login com a Apple expirou. Tente novamente.',
        'vinculo-necessario' => 'Já existe uma conta Orvya com este e-mail. Entre com e-mail e senha e conecte a Apple em Meu perfil › Segurança.',
        'sem-conta' => 'Não há conta Orvya ligada a este ID Apple. Entre com e-mail e senha e conecte a Apple em Meu perfil › Segurança.',
        'desativado' => 'Sua conta está desativada. Procure o administrador do escritório.',
        'falhou' => 'Não foi possível entrar com a Apple. Tente novamente.',
    ];

    public function __construct(
        private AppleIdService $apple,
        private AuthService $auth,
        private RateLimitService $rate,
        private AuditService $audit,
    ) {}

    /** `POST /auth/apple/app/start`: nonce de uso único para o pedido ao ID Apple (login ou vínculo). */
    public function start(Request $req): array
    {
        $this->rate->hit('apple:start:ip:'.$req->ip(), 20, 300);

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
        return $this->auth->startSession($req, $user, $web ? $remember : true, 'APPLE');
    }

    /**
     * Meu perfil › Segurança › Conectar ID Apple: exige a senha atual (como o Google) e encerra as outras sessões. Com a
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
            throw Errors::field('password', $user->passwordChangedAt ? 'Senha incorreta.' : 'Sua conta ainda não tem senha. Defina uma em "Esqueci minha senha" antes de conectar a Apple.');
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
            throw Errors::field('password', $user->passwordChangedAt ? 'Senha incorreta.' : 'Sua conta ainda não tem senha. Defina uma em "Esqueci minha senha" antes de desconectar a Apple.');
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
