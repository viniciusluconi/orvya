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
 * aprovação do Orvya no programa da OpenAI (CAPTAIN_CHATGPT_CLIENT_ID). Sem ele, o "Continuar com ChatGPT" não aparece
 * e a conexão é pelo login do Codex ({@see fromCodexAuth()}).
 */
class ChatGptOAuth
{
    private const TTL = 600;

    /** Marca, no refresh token guardado, a conexão feita pelo login do Codex CLI (renova com o client ID do Codex). */
    public const CODEX_REFRESH_PREFIX = 'codex:';

    /** "Conectar com o Codex": o auth.json do `codex login` colado na tela (CAPTAIN_CHATGPT_CODEX). */
    public static function codexEnabled(): bool
    {
        return (bool) config('orvya.captain.chatgpt_codex');
    }

    /**
     * Conexão pelo login do Codex CLI: lê o ~/.codex/auth.json colado (`tokens.access_token`, `refresh_token`,
     * `id_token` e `account_id`). A validade vem do `exp` do access token; e-mail e plano, do id_token.
     *
     * @return array{accessToken: string, refreshToken: ?string, expiresAt: int, accountId: ?string, email: ?string, plan: ?string}
     */
    public function fromCodexAuth(string $json): array
    {
        $data = json_decode($json, true);
        $tokens = is_array($data) && is_array($data['tokens'] ?? null) ? $data['tokens'] : null;
        if ($tokens === null || ! is_string($tokens['access_token'] ?? null) || $tokens['access_token'] === '') {
            throw Errors::field('auth', 'Cole o conteúdo inteiro do auth.json do Codex: ele tem um bloco "tokens" depois do codex login com a conta do ChatGPT.');
        }
        $exp = (int) (self::claims($tokens['access_token'])['exp'] ?? 0);
        $refresh = is_string($tokens['refresh_token'] ?? null) && $tokens['refresh_token'] !== '' ? $tokens['refresh_token'] : null;
        if ($exp > 0 && $exp <= time() && $refresh === null) {
            throw Errors::field('auth', 'Este login do Codex já expirou. Rode codex login de novo e cole o auth.json novo.');
        }
        $r = self::result(['access_token' => $tokens['access_token'], 'refresh_token' => $refresh, 'expires_in' => $exp > 0 ? $exp - time() : 3600], self::claims((string) ($tokens['id_token'] ?? '')));
        if (is_string($tokens['account_id'] ?? null) && $tokens['account_id'] !== '') {
            $r['accountId'] = $tokens['account_id'];
        }
        if ($r['accountId'] === null) {
            throw Errors::field('auth', 'O auth.json não traz a conta do ChatGPT. Rode codex login entrando com a conta do ChatGPT (não com chave de API).');
        }
        $r['refreshToken'] = $refresh !== null ? self::CODEX_REFRESH_PREFIX.$refresh : null;

        return $r;
    }

    public static function configured(): bool
    {
        return self::clientId() !== '';
    }

    public static function clientId(): string
    {
        return trim((string) config('orvya.captain.chatgpt_client_id'));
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
        $authorize = (string) config('orvya.captain.chatgpt_authorize_url');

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
        $tokens = $this->token($form);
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
        if (str_starts_with($refreshToken, self::CODEX_REFRESH_PREFIX)) {
            $codexClient = trim((string) config('orvya.captain.codex_client_id'));
            if ($codexClient === '') {
                throw new OfficeLlmException('AUTH', 'O login do Codex venceu. Rode codex login de novo e cole o auth.json em Configurações › Amicus.');
            }
            $tokens = $this->token(['grant_type' => 'refresh_token', 'refresh_token' => substr($refreshToken, strlen(self::CODEX_REFRESH_PREFIX)), 'client_id' => $codexClient]);
            $r = self::result($tokens, self::claims((string) ($tokens['id_token'] ?? '')));
            $r['refreshToken'] = $r['refreshToken'] !== null ? self::CODEX_REFRESH_PREFIX.$r['refreshToken'] : null;

            return $r;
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
