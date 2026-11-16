<?php

namespace App\Modules\Odsign;

use App\Core\Context\Ctx;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Services\FeatureAccess;
use App\Core\Services\RateLimitService;
use App\Core\Support\Crypto;
use App\Models\Membership;
use App\Models\OdsignConnection;
use App\Models\OdsignEnvelope;
use App\Models\OdsignOauthAttempt;
use App\Models\Session;
use App\Models\User;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * "Conectar com ODSign": Authorization Code com PKCE S256, no padrão do Login com Google (GoogleAuthService), com a
 * tentativa guardada no banco (OdsignOauthAttempt) para a janela de retorno e a tela que espera.
 *
 * 1. start(): um administrador do escritório (fora do "acessar como") cria a tentativa: `state` de uso único (só o
 *    sha256), `code_verifier` cifrado, presa à sessão, ao usuário e ao escritório, válida por ATTEMPT_MINUTES.
 * 2. A janela abre o /oauth/authorize do ODSign (login ou cadastro de lá, consentimento) e volta ao callback().
 * 3. callback(): confere o `state` em tempo constante (pelo hash), o uso único, a validade, a mesma sessão, usuário e
 *    escritório, se a pessoa ainda é administradora e o `iss` (RFC 9207); troca o código com o verificador e o segredo
 *    do aplicativo, lê a conta e grava a conexão. Conta ODSign diferente da anterior: espera a confirmação (CONFIRM).
 * 4. A página /app/odsign/conexao avisa a tela principal; ela também consulta attempt() a cada 2 s.
 */
class OdsignOAuthService
{
    public const ATTEMPT_MINUTES = 10;

    /** Tempo para confirmar a troca de conta ODSign depois da volta. */
    public const CONFIRM_MINUTES = 30;

    public const RESULT_PATH = '/app/odsign/conexao';

    /** Códigos do retorno (resultado na página de retorno e na tentativa), com a mensagem para a pessoa. */
    public const MESSAGES = [
        'conectado' => 'ODSign conectado.',
        'confirmar' => 'A conta ODSign é outra: confirme antes de continuar.',
        'cancelado' => 'A conexão foi cancelada no ODSign.',
        'expirado' => 'A tentativa de conexão venceu ou já foi usada. Comece de novo pelo botão Conectar com ODSign.',
        'sessao' => 'A conexão começou em outra sessão do Orvya. Comece de novo por aqui.',
        'sem-permissao' => 'Só um administrador do escritório conecta o ODSign.',
        'emissor' => 'A resposta não veio do ODSign. Por segurança, a conexão não foi feita.',
        'recusado' => 'O ODSign recusou a conexão.',
        'indisponivel' => 'A conexão com o ODSign não está disponível no momento. Fale com o suporte do Orvya.',
        'falhou' => 'Não foi possível concluir a conexão com o ODSign. Tente de novo em instantes.',
    ];

    public function __construct(
        private OdsignPlatform $platform,
        private OdsignConnectionService $connections,
        private RateLimitService $rate,
        private AuditService $audit,
    ) {}

    /** @param array{mode: string} $input @return array{attemptId: string, authorizeUrl: string, expiresIn: int} */
    public function start(array $input): array
    {
        $c = Ctx::get();
        if ($c->impersonatedBy) {
            throw Errors::forbidden('Encerre o acesso como outra pessoa antes de conectar o ODSign.');
        }
        $this->rate->hit("odsign:oauth:start:{$c->userId}", 30, 600);
        $credentials = $this->platform->credentials() ?? throw Errors::rule('ODSIGN_OAUTH_UNAVAILABLE', self::MESSAGES['indisponivel']);
        $mode = ['signup' => 'SIGNUP', 'switch' => 'SWITCH'][$input['mode'] ?? 'connect'] ?? 'CONNECT';
        $state = Crypto::token(32);
        $verifier = Crypto::token(48);
        $attempt = OdsignOauthAttempt::query()->create([
            'tenantId' => Ctx::tenantId(), 'userId' => Ctx::userId(), 'sessionId' => (string) $c->sessionId,
            'stateHash' => Crypto::sha256($state), 'verifierEnc' => Crypto::encrypt($verifier), 'mode' => $mode, 'status' => 'PENDING',
        ]);
        $query = [
            'response_type' => 'code',
            'client_id' => $credentials['clientId'],
            'redirect_uri' => OdsignPlatform::redirectUri(),
            'scope' => implode(' ', OdsignPlatform::SCOPES),
            'state' => $state,
            'code_challenge' => rtrim(strtr(base64_encode(hash('sha256', $verifier, true)), '+/', '-_'), '='),
            'code_challenge_method' => 'S256',
        ];
        if ($mode === 'SIGNUP') {
            $query['screen_hint'] = 'signup';
        } elseif ($mode === 'SWITCH') {
            $query['prompt'] = 'login';
        } elseif ($email = User::admin()->where('id', Ctx::userId())->value('email')) {
            $query['login_hint'] = $email;
        }
        $this->audit->log(['action' => 'odsign.oauth.start', 'entity' => 'OdsignOauthAttempt', 'entityId' => $attempt->id, 'after' => ['mode' => $mode]]);

        return ['attemptId' => $attempt->id, 'authorizeUrl' => OdsignPlatform::url('authorize').'?'.http_build_query($query, '', '&', PHP_QUERY_RFC3986), 'expiresIn' => self::ATTEMPT_MINUTES * 60];
    }

    /** Caminho da página de retorno, com o resultado e a tentativa. */
    private static function result(string $code, ?OdsignOauthAttempt $attempt = null): string
    {
        return self::RESULT_PATH.'?'.http_build_query(array_filter(['resultado' => $code, 'tentativa' => $attempt?->id]));
    }

    /** Encerra a tentativa com a situação e o código (o resultado da janela). */
    private function finish(OdsignOauthAttempt $attempt, string $status, string $code, ?array $result = null): string
    {
        OdsignOauthAttempt::admin()->where('id', $attempt->id)->update(['status' => $status, 'errorCode' => $status === 'CONNECTED' ? null : $code, 'result' => $result, 'completedAt' => Carbon::now(), 'pendingEnc' => null]);

        return self::result($code, $attempt);
    }

    /**
     * `GET /odsign/oauth/callback` (volta da janela do ODSign). Devolve o caminho da página de retorno; nunca expõe
     * código, verificador ou token.
     *
     * @param  array<string, mixed>  $q
     */
    public function callback(array $q): string
    {
        $state = is_string($q['state'] ?? null) ? $q['state'] : '';
        $attempt = $state !== '' && strlen($state) <= 255 ? OdsignOauthAttempt::admin()->where('stateHash', Crypto::sha256($state))->first() : null;
        if (! $attempt) {
            return self::result('expirado');
        }
        // Uso único: só um retorno consome a tentativa, e só enquanto ela espera.
        if (! OdsignOauthAttempt::admin()->where('id', $attempt->id)->where('status', 'PENDING')->whereNull('usedAt')->update(['usedAt' => Carbon::now()])) {
            return self::result('expirado', $attempt);
        }
        if ($attempt->createdAt->lt(Carbon::now()->subMinutes(self::ATTEMPT_MINUTES))) {
            return $this->finish($attempt, 'FAILED', 'expirado');
        }
        // Rota pública: a sessão (cookie Lax, que segue na volta do ODSign) precisa ser a mesma que começou, do aplicativo
        // e fora do "acessar como" (o contexto da rota pública não traz a impersonação: ela vem da própria sessão).
        $c = Ctx::get();
        $session = $c->sessionId ? Session::admin()->where('id', $c->sessionId)->first(['id', 'kind', 'impersonatedBy', 'revokedAt']) : null;
        if (! $c->userId || $c->userId !== $attempt->userId || $c->sessionId !== $attempt->sessionId || ! $session || $session->kind !== 'APP' || $session->impersonatedBy || $session->revokedAt) {
            return $this->finish($attempt, 'FAILED', 'sessao');
        }
        $member = Membership::admin()->where('tenantId', $attempt->tenantId)->where('userId', $attempt->userId)->where('status', 'ACTIVE')->first(['isAdmin', 'isCustomerPortal']);
        if (! $member || ! $member->isAdmin || $member->isCustomerPortal || ! FeatureAccess::enabled('odsign', $attempt->tenantId)) {
            return $this->finish($attempt, 'FAILED', 'sem-permissao');
        }
        // RFC 9207: o ODSign declara o `iss` em toda volta (também nos erros); sem ele, ou outro, recusa.
        if (! is_string($q['iss'] ?? null) || ! Crypto::safeEqual(OdsignPlatform::issuer(), $q['iss'])) {
            return $this->finish($attempt, 'FAILED', 'emissor');
        }
        if (array_key_exists('error', $q)) {
            return $q['error'] === 'access_denied' ? $this->finish($attempt, 'CANCELED', 'cancelado') : $this->finish($attempt, 'FAILED', 'recusado');
        }
        $code = $q['code'] ?? null;
        $credentials = $this->platform->credentials();
        if (! is_string($code) || $code === '' || strlen($code) > 512) {
            return $this->finish($attempt, 'FAILED', 'falhou');
        }
        if (! $credentials) {
            return $this->finish($attempt, 'FAILED', 'indisponivel');
        }
        try {
            $tokens = (new OdsignOAuthClient($credentials))->exchange($code, Crypto::decrypt($attempt->verifierEnc));
            $account = (new OdsignClient($tokens['access_token']))->account();
        } catch (AppError $e) {
            Log::info('[ODSign] Troca do código recusada: '.$e->errorCode);

            return $this->finish($attempt, 'FAILED', $e->errorCode === 'ODSIGN_INVALID_GRANT' ? 'expirado' : ($e->errorCode === 'ODSIGN_INVALID_CLIENT' ? 'indisponivel' : 'falhou'));
        }

        try {
            return Ctx::runAsTenant($attempt->tenantId, function () use ($attempt, $tokens, $account) {
                $current = $this->connections->connection();
                if ($previous = $this->otherAccount($current, $tokens['access_token'], $account)) {
                    // Outra conta ODSign: os envelopes antigos podem não abrir. A tela do Orvya pede a confirmação.
                    OdsignOauthAttempt::query()->where('id', $attempt->id)->update([
                        'status' => 'CONFIRM', 'pendingEnc' => Crypto::encrypt(json_encode(['tokens' => $tokens, 'account' => $account], JSON_UNESCAPED_UNICODE)),
                        'result' => self::summary($account) + ['previousAccountName' => $previous['name']],
                    ]);

                    return self::result('confirmar', $attempt);
                }
                $this->connections->connect($tokens, $account, $attempt->userId);

                return $this->finish($attempt, 'CONNECTED', 'conectado', self::summary($account));
            });
        } catch (Throwable $e) {
            Log::error('[ODSign] Conexão não gravada: '.$e->getMessage());

            return $this->finish($attempt, 'FAILED', 'falhou');
        }
    }

    /** @return array{accountName: ?string, planName: ?string, userName: ?string} */
    private static function summary(array $account): array
    {
        return ['accountName' => $account['account']['name'] ?? null, 'planName' => $account['plan']['name'] ?? null, 'userName' => $account['user']['name'] ?? null];
    }

    /**
     * A conta ODSign autorizada é outra que a do espelho? Com a conta guardada, pela id; na conexão antiga (por token,
     * sem a conta guardada), um envelope do espelho que não abre na conta nova.
     *
     * @return array{name: ?string}|null
     */
    private function otherAccount(?OdsignConnection $current, string $accessToken, array $account): ?array
    {
        $newId = isset($account['account']['id']) ? (string) $account['account']['id'] : null;
        if (! $current) {
            return null;
        }
        if ($current->odsignAccountId) {
            return $newId !== null && $current->odsignAccountId !== $newId ? ['name' => $current->odsignAccountName] : null;
        }
        $sample = OdsignEnvelope::query()->whereNull('deletedAt')->orderByDesc('updatedAt')->first(['odsignId']);
        if (! $sample) {
            return null;
        }
        try {
            (new OdsignClient($accessToken))->getEnvelope($sample->odsignId);

            return null;
        } catch (AppError $e) {
            return $e->errorCode === 'ODSIGN_NOT_FOUND' ? ['name' => null] : null;
        }
    }

    /** Tentativa de quem pergunta (a tela que espera), com a mensagem do resultado. */
    public function attempt(string $id): array
    {
        $a = $this->mine($id);
        if ($a->status === 'PENDING' && $a->createdAt->lt(Carbon::now()->subMinutes(self::ATTEMPT_MINUTES))) {
            $this->finish($a, 'FAILED', 'expirado');
            $a = $this->mine($id);
        }

        return self::view($a);
    }

    /** Confirma a troca de conta ODSign (o espelho é de outra conta). */
    public function confirm(string $id): array
    {
        $a = $this->mine($id);
        if ($a->status !== 'CONFIRM' || ! $a->pendingEnc || $a->updatedAt->lt(Carbon::now()->subMinutes(self::CONFIRM_MINUTES))) {
            throw Errors::conflict('ODSIGN_ATTEMPT_EXPIRED', self::MESSAGES['expirado']);
        }
        $pending = json_decode(Crypto::decrypt($a->pendingEnc), true);
        $this->connections->connect($pending['tokens'], $pending['account'], Ctx::userId());
        $this->audit->log(['action' => 'odsign.connection.switchAccount', 'entity' => 'OdsignOauthAttempt', 'entityId' => $a->id, 'after' => ['odsignAccount' => $pending['account']['account']['name'] ?? null]]);
        $this->finish($a, 'CONNECTED', 'conectado', self::summary($pending['account']));

        return self::view($this->mine($id));
    }

    /** Cancela a tentativa (Cancelar na espera ou na confirmação): os tokens recebidos à espera são revogados no ODSign. */
    public function cancel(string $id): array
    {
        $a = $this->mine($id);
        if (! in_array($a->status, ['PENDING', 'CONFIRM'], true)) {
            return self::view($a);
        }
        if ($a->status === 'CONFIRM' && $a->pendingEnc && ($credentials = $this->platform->credentials())) {
            $pending = json_decode(Crypto::decrypt($a->pendingEnc), true);
            (new OdsignOAuthClient($credentials))->revoke((string) ($pending['tokens']['refresh_token'] ?? ''));
        }
        $this->finish($a, 'CANCELED', 'cancelado');

        return self::view($this->mine($id));
    }

    private function mine(string $id): OdsignOauthAttempt
    {
        return OdsignOauthAttempt::query()->where('id', $id)->where('userId', Ctx::userId())->first() ?? throw Errors::notFound('Tentativa de conexão não encontrada.');
    }

    /** @return array<string, mixed> */
    private static function view(OdsignOauthAttempt $a): array
    {
        $code = $a->status === 'CONNECTED' ? 'conectado' : ($a->status === 'CONFIRM' ? 'confirmar' : $a->errorCode);

        return [
            'id' => $a->id,
            'status' => $a->status,
            'mode' => $a->mode,
            'code' => $code,
            'message' => $code !== null ? (self::MESSAGES[$code] ?? self::MESSAGES['falhou']) : null,
            'result' => is_array($a->result) ? $a->result : null,
            'createdAt' => $a->createdAt,
            'completedAt' => $a->completedAt,
        ];
    }
}
