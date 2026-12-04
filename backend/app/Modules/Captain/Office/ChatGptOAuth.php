<?php

namespace App\Modules\Captain\Office;

use App\Core\Errors\Errors;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;

/**
 * "Continuar com ChatGPT" (Sign in with ChatGPT): OAuth 2.0 com authorization code, PKCE S256, `state` e `nonce`
 * (OIDC). O usuário entra na conta dele em auth.openai.com, autoriza o Orvya e o código volta para
 * `/app/config/captain/chatgpt`, que chama {@see finish()}; quando a OpenAI mostra o código na tela, a pessoa cola o
 * código no Orvya, e o fluxo é o mesmo.
 *
 * A tentativa fica 10 min no cache, presa ao escritório e ao usuário que começou. O client ID (`oaiapp_…`) vem da
 * aprovação do Orvya no programa da OpenAI (CAPTAIN_CHATGPT_CLIENT_ID). Sem ele, o fluxo usa o provedor simulado
 * ({@see SimulatedChatGptProvider}) quando CAPTAIN_CHATGPT_SIMULATED=true; o padrão é ligado fora de produção e
 * desligado em produção. Sem client ID e sem o simulado, a opção aparece como aguardando aprovação.
 */
class ChatGptOAuth
{
    private const TTL = 600;

    public function __construct(private SimulatedChatGptProvider $simulated) {}

    public static function configured(): bool
    {
        return self::clientId() !== '';
    }

    /** O client ID real sempre vence; o simulado entra quando configurado (em produção, só com a opção explícita). */
    public static function simulated(): bool
    {
        if (trim((string) config('orvya.captain.chatgpt_client_id')) !== '') {
            return false;
        }

        return (bool) config('orvya.captain.chatgpt_simulated');
    }

    public static function clientId(): string
    {
        $real = trim((string) config('orvya.captain.chatgpt_client_id'));

        return $real !== '' ? $real : (self::simulated() ? SimulatedChatGptProvider::CLIENT_ID : '');
    }

    public static function redirectUri(): string
    {
        return rtrim((string) config('orvya.app_url'), '/').'/app/config/captain/chatgpt';
    }

    private static function cacheKey(string $state): string
    {
        return 'captain:chatgpt:'.hash('sha256', $state);
    }

    private static function b64url(string $bin): string
    {
        return rtrim(strtr(base64_encode($bin), '+/', '-_'), '=');
    }

    /** @return array{url: string, redirectUri: string} */
    public function start(string $tenantId, string $userId): array
    {
        if (! self::configured()) {
            throw Errors::rule('CAPTAIN_CHATGPT_UNAVAILABLE', 'A conexão com o ChatGPT ainda aguarda a aprovação do Orvya pela OpenAI.');
        }
        $simulated = self::simulated();
        $clientId = self::clientId();
        $verifier = self::b64url(random_bytes(48));
        $state = Str::random(40);
        $nonce = Str::random(32);
        Cache::put(self::cacheKey($state), [
            'tenantId' => $tenantId,
            'userId' => $userId,
            'verifier' => $verifier,
            'nonce' => $nonce,
            'clientId' => $clientId,
            'simulated' => $simulated,
        ], self::TTL);
        $query = http_build_query([
            'response_type' => 'code',
            'client_id' => $clientId,
            'redirect_uri' => self::redirectUri(),
            'scope' => (string) config('orvya.captain.chatgpt_scopes'),
            'state' => $state,
            'nonce' => $nonce,
            'code_challenge' => self::b64url(hash('sha256', $verifier, true)),
            'code_challenge_method' => 'S256',
        ], '', '&', PHP_QUERY_RFC3986);
        $authorize = $simulated ? SimulatedChatGptProvider::authorizeUrl() : (string) config('orvya.captain.chatgpt_authorize_url');

        return ['url' => $authorize.(str_contains($authorize, '?') ? '&' : '?').$query, 'redirectUri' => self::redirectUri()];
    }

    /**
     * Troca o código pelos tokens. O `state` precisa ser de uma tentativa deste escritório e deste usuário.
     *
     * @return array{accessToken: string, refreshToken: ?string, expiresAt: int, accountId: ?string, email: ?string, plan: ?string}
     */
    public function finish(string $tenantId, string $userId, string $code, string $state): array
    {
        $attempt = Cache::pull(self::cacheKey($state));
        if (! is_array($attempt) || ($attempt['tenantId'] ?? null) !== $tenantId || ($attempt['userId'] ?? null) !== $userId) {
            throw Errors::rule('CAPTAIN_CHATGPT_STATE', 'Esta autorização expirou ou não foi iniciada por você. Clique em Continuar com ChatGPT de novo.');
        }
        $form = [
            'grant_type' => 'authorization_code',
            'code' => $code,
            'redirect_uri' => self::redirectUri(),
            'client_id' => (string) ($attempt['clientId'] ?? self::clientId()),
            'code_verifier' => (string) ($attempt['verifier'] ?? ''),
        ];
        $tokens = ($attempt['simulated'] ?? false) ? $this->simulated->token($form) : $this->token($form);
        $claims = self::claims((string) ($tokens['id_token'] ?? ''));
        if (isset($claims['nonce']) && $claims['nonce'] !== ($attempt['nonce'] ?? null)) {
            throw Errors::rule('CAPTAIN_CHATGPT_STATE', 'A resposta da OpenAI não corresponde a esta autorização. Tente de novo.');
        }

        return self::result($tokens, $claims);
    }

    /**
     * Renova o access token.
     *
     * @return array{accessToken: string, refreshToken: ?string, expiresAt: int, accountId: ?string, email: ?string, plan: ?string}
     */
    public function refresh(string $refreshToken): array
    {
        if (str_starts_with($refreshToken, SimulatedChatGptProvider::REFRESH_PREFIX)) {
            if (! self::simulated()) {
                throw new OfficeLlmException('AUTH', 'A conexão simulada com o ChatGPT não vale mais neste ambiente. Conecte de novo.');
            }
            $tokens = $this->simulated->refresh($refreshToken);
        } else {
            $tokens = $this->token(['grant_type' => 'refresh_token', 'refresh_token' => $refreshToken, 'client_id' => self::clientId()]);
        }

        return self::result($tokens, self::claims((string) ($tokens['id_token'] ?? '')));
    }

    /**
     * @param  array<string, string>  $form
     * @return array<string, mixed>
     */
    private function token(array $form): array
    {
        try {
            $r = Http::asForm()->timeout(20)->post((string) config('orvya.captain.chatgpt_token_url'), $form);
        } catch (ConnectionException) {
            throw new OfficeLlmException('UPSTREAM', 'Não foi possível falar com a OpenAI. Tente de novo.');
        }
        if ($r->status() === 400 || $r->status() === 401) {
            throw new OfficeLlmException('AUTH', 'A OpenAI recusou a autorização (código expirado, já usado ou revogado). Conecte de novo.');
        }
        if (! $r->successful() || ! is_string($r->json('access_token'))) {
            throw new OfficeLlmException('UPSTREAM', 'A OpenAI não concluiu a autorização (HTTP '.$r->status().'). Tente de novo.');
        }

        return (array) $r->json();
    }

    /**
     * Declarações do id_token (recebido direto do endpoint de token, por TLS): e-mail, conta e plano do ChatGPT. O
     * e-mail pode faltar ou não estar verificado: só aparece na tela, nunca identifica ninguém no Orvya.
     *
     * @return array<string, mixed>
     */
    private static function claims(string $idToken): array
    {
        $parts = explode('.', $idToken);
        if (count($parts) < 2) {
            return [];
        }
        $json = json_decode((string) base64_decode(strtr($parts[1], '-_', '+/')), true);

        return is_array($json) ? $json : [];
    }

    /**
     * @param  array<string, mixed>  $tokens
     * @param  array<string, mixed>  $claims
     * @return array{accessToken: string, refreshToken: ?string, expiresAt: int, accountId: ?string, email: ?string, plan: ?string}
     */
    private static function result(array $tokens, array $claims): array
    {
        $auth = is_array($claims['https://api.openai.com/auth'] ?? null) ? $claims['https://api.openai.com/auth'] : [];

        return [
            'accessToken' => (string) $tokens['access_token'],
            'refreshToken' => is_string($tokens['refresh_token'] ?? null) ? $tokens['refresh_token'] : null,
            'expiresAt' => time() + max(60, (int) ($tokens['expires_in'] ?? 3600)),
            'accountId' => is_string($auth['chatgpt_account_id'] ?? null) ? $auth['chatgpt_account_id'] : null,
            'email' => is_string($claims['email'] ?? null) ? mb_substr($claims['email'], 0, 200) : null,
            'plan' => is_string($auth['chatgpt_plan_type'] ?? null) ? mb_substr($auth['chatgpt_plan_type'], 0, 40) : null,
        ];
    }
}
