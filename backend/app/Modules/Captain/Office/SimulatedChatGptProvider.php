<?php

namespace App\Modules\Captain\Office;

use App\Core\Support\Crypto;
use Illuminate\Support\Facades\Cache;

/**
 * Provedor OAuth 2.0 simulado do "Continuar com ChatGPT" (Authorization Code + PKCE S256 + state).
 *
 * Usado quando não há um client ID real aprovado pela OpenAI e o ambiente não é produção
 * (CAPTAIN_CHATGPT_SIMULATED). O consentimento acontece no próprio Orvya: a rota de autorização confere o client ID,
 * o redirect_uri e o PKCE, emite um código de uso único e devolve para a tela. O token é trocado internamente, sem
 * chamada externa, com access token e refresh token fictícios. Nada aqui serve para a API real do ChatGPT.
 */
final class SimulatedChatGptProvider
{
    /** Client ID público do modo simulado. */
    public const CLIENT_ID = 'orvya-captain-simulado';

    /** Prefixo dos refresh tokens simulados: distingue a renovação local da renovação na OpenAI. */
    public const REFRESH_PREFIX = 'sim_rt_';

    /** Prefixo dos access tokens simulados: nunca são enviados à API real do ChatGPT. */
    public const ACCESS_PREFIX = 'sim_at_';

    public const AUTHORIZE_PATH = '/api/v1/captain/chatgpt/simulado/authorize';

    public const TOKEN_PATH = '/api/v1/captain/chatgpt/simulado/token';

    public const ACCOUNT_ID = 'acc_simulado';

    public const EMAIL = 'chatgpt.simulado@orvya.test';

    public const PLAN = 'plus';

    private const CODE_TTL = 300;

    private const REFRESH_TTL = 2_592_000;

    private const ACCESS_TTL = 3600;

    public static function authorizeUrl(): string
    {
        return rtrim((string) config('orvya.app_url'), '/').self::AUTHORIZE_PATH;
    }

    public static function tokenUrl(): string
    {
        return rtrim((string) config('orvya.app_url'), '/').self::TOKEN_PATH;
    }

    /**
     * Valida o pedido de autorização e devolve o endereço de volta com `code` e `state`.
     *
     * @param  array<string, mixed>  $query
     */
    public function authorize(array $query): string
    {
        if (self::text($query['client_id'] ?? null) !== self::CLIENT_ID) {
            throw self::error('client_id inválido para o provedor simulado.');
        }
        if (self::text($query['response_type'] ?? null) !== 'code') {
            throw self::error('response_type precisa ser code.');
        }
        $redirect = self::text($query['redirect_uri'] ?? null);
        if (! hash_equals(ChatGptOAuth::redirectUri(), $redirect)) {
            throw self::error('redirect_uri não confere com o cadastrado no Orvya.');
        }
        if (self::text($query['code_challenge_method'] ?? null) !== 'S256') {
            throw self::error('O PKCE precisa usar S256.');
        }
        $challenge = self::text($query['code_challenge'] ?? null);
        if (! preg_match('/^[A-Za-z0-9\-._~]{43,128}$/', $challenge)) {
            throw self::error('code_challenge inválido.');
        }
        $state = self::text($query['state'] ?? null);
        if (strlen($state) < 10 || strlen($state) > 200) {
            throw self::error('state inválido.');
        }

        $code = Crypto::token(32);
        Cache::put(self::codeKey($code), [
            'clientId' => self::CLIENT_ID,
            'redirectUri' => $redirect,
            'challenge' => $challenge,
            'state' => $state,
            'scope' => self::text($query['scope'] ?? null),
            'nonce' => self::text($query['nonce'] ?? null) ?: null,
        ], self::CODE_TTL);

        return $redirect.'?'.http_build_query(['code' => $code, 'state' => $state], '', '&', PHP_QUERY_RFC3986);
    }

    /**
     * Troca o código (ou o refresh token) por tokens simulados, conferindo PKCE e client ID.
     *
     * @param  array<string, mixed>  $form
     * @return array<string, mixed>
     */
    public function token(array $form): array
    {
        $grant = self::text($form['grant_type'] ?? null);
        if ($grant === 'refresh_token') {
            if (self::text($form['client_id'] ?? null) !== self::CLIENT_ID) {
                throw self::error('client_id inválido para o provedor simulado.');
            }

            return $this->refresh(self::text($form['refresh_token'] ?? null));
        }
        if ($grant !== 'authorization_code') {
            throw self::error('grant_type não suportado.');
        }

        if (self::text($form['client_id'] ?? null) !== self::CLIENT_ID) {
            throw self::error('client_id inválido para o provedor simulado.');
        }
        $code = self::text($form['code'] ?? null);
        if ($code === '' || strlen($code) > 200) {
            throw self::error('Código de autorização inválido.');
        }
        $record = Cache::pull(self::codeKey($code));
        if (! is_array($record)) {
            throw self::error('O código expirou ou já foi usado. Conecte de novo.');
        }
        if (! hash_equals((string) ($record['redirectUri'] ?? ''), self::text($form['redirect_uri'] ?? null))) {
            throw self::error('redirect_uri não confere com o usado na autorização.');
        }
        $verifier = self::text($form['code_verifier'] ?? null);
        if (! preg_match('/^[A-Za-z0-9\-._~]{43,128}$/', $verifier)) {
            throw self::error('code_verifier inválido.');
        }
        $challenge = rtrim(strtr(base64_encode(hash('sha256', $verifier, true)), '+/', '-_'), '=');
        if (! hash_equals((string) ($record['challenge'] ?? ''), $challenge)) {
            throw self::error('O PKCE não confere com a autorização.');
        }

        return $this->issue((string) ($record['nonce'] ?? ''), (string) ($record['scope'] ?? ''));
    }

    /** @return array<string, mixed> */
    public function refresh(string $refreshToken): array
    {
        if (! str_starts_with($refreshToken, self::REFRESH_PREFIX)) {
            throw self::error('Refresh token simulado inválido.');
        }
        $record = Cache::pull(self::refreshKey($refreshToken));
        if (! is_array($record)) {
            throw self::error('A conexão simulada com o ChatGPT expirou. Conecte de novo.');
        }

        return $this->issue(null, (string) ($record['scope'] ?? ''));
    }

    /**
     * @return array<string, mixed>
     */
    private function issue(?string $nonce, string $scope): array
    {
        $access = self::ACCESS_PREFIX.Crypto::token(32);
        $refresh = self::REFRESH_PREFIX.Crypto::token(48);
        Cache::put(self::refreshKey($refresh), ['scope' => $scope], self::REFRESH_TTL);

        $claims = [
            'iss' => rtrim((string) config('orvya.app_url'), '/').'/simulado/chatgpt',
            'aud' => self::CLIENT_ID,
            'sub' => self::ACCOUNT_ID,
            'email' => self::EMAIL,
            'email_verified' => true,
            'iat' => time(),
            'exp' => time() + self::ACCESS_TTL,
            'https://api.openai.com/auth' => [
                'chatgpt_account_id' => self::ACCOUNT_ID,
                'chatgpt_plan_type' => self::PLAN,
            ],
        ];
        if ($nonce !== null && $nonce !== '') {
            $claims['nonce'] = $nonce;
        }

        return [
            'access_token' => $access,
            'token_type' => 'Bearer',
            'expires_in' => self::ACCESS_TTL,
            'refresh_token' => $refresh,
            'scope' => $scope,
            'id_token' => self::jwt($claims),
        ];
    }

    /** @param array<string, mixed> $claims */
    private static function jwt(array $claims): string
    {
        $enc = static fn (array $value): string => rtrim(strtr(base64_encode((string) json_encode($value, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)), '+/', '-_'), '=');

        return $enc(['alg' => 'none', 'typ' => 'JWT']).'.'.$enc($claims).'.simulado';
    }

    private static function codeKey(string $code): string
    {
        return 'captain:chatgpt:sim:code:'.hash('sha256', $code);
    }

    private static function refreshKey(string $refresh): string
    {
        return 'captain:chatgpt:sim:refresh:'.hash('sha256', $refresh);
    }

    private static function text(mixed $value): string
    {
        return is_string($value) ? trim($value) : '';
    }

    private static function error(string $message): OfficeLlmException
    {
        return new OfficeLlmException('AUTH', $message);
    }
}
