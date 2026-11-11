<?php

namespace App\Core\Services;

use App\Core\Support\Crypto;
use App\Core\Support\Js;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use RuntimeException;
use Throwable;

/**
 * Cliente OpenID Connect do Google para o Login com Google (Authorization Code + PKCE S256).
 * Credenciais: variáveis GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET > GlobalSetting `auth.google`
 * (segredo cifrado com AES-GCM), como SMTP e Asaas.
 */
class GoogleOidcService
{
    /** Endereços do Google (OpenID Connect). Fixos: nunca vêm de configuração editável. */
    public const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';

    public const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';

    public const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';

    /** Client ID público do botão Google Identity Services do Orvya. */
    public const GOOGLE_IDENTITY_CLIENT_ID = '486408974684-i2n80pn5ucerecka9qrsl1qi31s96672.apps.googleusercontent.com';

    /** Somente autenticação: nada de Agenda, Drive etc. */
    public const GOOGLE_LOGIN_SCOPES = 'openid email profile';

    public const GOOGLE_SETTING_KEY = 'auth.google';

    private const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];

    private const CLOCK_SKEW_S = 60;

    private const HTTP_TIMEOUT_S = 10;

    private const JWKS_CACHE_KEY = 'orvya:google:jwks';

    /** @var array{at: int, maxAgeMs: int, keys: list<array<string, mixed>>}|null */
    private ?array $jwks = null;

    public function __construct(private SettingsService $settings) {}

    /** URL de retorno cadastrada no Google Cloud (Authorized redirect URI). */
    public function redirectUri(): string
    {
        return rtrim((string) config('orvya.app_url'), '/').'/api/v1/auth/google/callback';
    }

    /** @return array<string, mixed> */
    public function stored(): array
    {
        $value = $this->settings->get(self::GOOGLE_SETTING_KEY, []);

        return is_array($value) ? $value : [];
    }

    /**
     * Credenciais ativas, ou null quando o Login com Google está desligado ou incompleto.
     *
     * @return array{clientId: string, clientSecret: string, source: string}|null
     */
    public function credentials(): ?array
    {
        $id = config('orvya.google.client_id');
        $secret = config('orvya.google.client_secret');
        if ($id && $secret) {
            return ['clientId' => $id, 'clientSecret' => $secret, 'source' => 'env'];
        }
        $s = $this->stored();
        if (empty($s['enabled']) || empty($s['clientId']) || empty($s['clientSecretEnc'])) {
            return null;
        }
        try {
            return ['clientId' => $s['clientId'], 'clientSecret' => Crypto::decrypt($s['clientSecretEnc']), 'source' => 'db'];
        } catch (Throwable) {
            Log::warning('Client Secret do Google não pôde ser decifrado (ENCRYPTION_KEY trocada?).');

            return null;
        }
    }

    public function enabled(): bool
    {
        return $this->credentials() !== null;
    }

    /** PKCE (RFC 7636) S256. @return array{verifier: string, challenge: string} */
    public function pkce(): array
    {
        $verifier = Crypto::token(48);

        return ['verifier' => $verifier, 'challenge' => self::base64Url(hash('sha256', $verifier, true))];
    }

    private static function base64Url(string $value): string
    {
        return rtrim(strtr(base64_encode($value), '+/', '-_'), '=');
    }

    /** @param array{state: string, nonce: string, challenge: string, loginHint?: ?string} $p */
    public function authorizationUrl(array $creds, array $p): string
    {
        $query = [
            'client_id' => $creds['clientId'],
            'redirect_uri' => $this->redirectUri(),
            'response_type' => 'code',
            'scope' => self::GOOGLE_LOGIN_SCOPES,
            'state' => $p['state'],
            'nonce' => $p['nonce'],
            'code_challenge' => $p['challenge'],
            'code_challenge_method' => 'S256',
            'prompt' => 'select_account',
            'include_granted_scopes' => 'false',
        ];
        if (! empty($p['loginHint'])) {
            $query['login_hint'] = $p['loginHint'];
        }

        return self::GOOGLE_AUTH_URL.'?'.http_build_query($query);
    }

    /**
     * @param  array{clientId: string, clientSecret: string}  $creds
     * @param  array<string, string>  $body
     * @return array{ok: bool, status: int, data: array<string, mixed>}
     */
    private function post(array $creds, array $body): array
    {
        $res = Http::asForm()->acceptJson()->timeout(self::HTTP_TIMEOUT_S)->withOptions(['allow_redirects' => false])
            ->post(self::GOOGLE_TOKEN_URL, ['client_id' => $creds['clientId'], 'client_secret' => $creds['clientSecret']] + $body);
        if ($res->redirect()) {
            throw new RuntimeException('Redirecionamento inesperado do Google.');
        }
        $raw = $res->json();

        return ['ok' => $res->successful(), 'status' => $res->status(), 'data' => is_array($raw) && ! array_is_list($raw) ? $raw : []];
    }

    /** Troca o `code` (com o `code_verifier`) e valida o ID token; devolve só a identidade. @return array{sub: string, email: string, name: string} */
    public function exchange(array $creds, string $code, string $verifier, string $nonce): array
    {
        try {
            $r = $this->post($creds, ['grant_type' => 'authorization_code', 'code' => $code, 'code_verifier' => $verifier, 'redirect_uri' => $this->redirectUri()]);
        } catch (Throwable $e) {
            Log::warning('Troca do código com o Google falhou: '.get_class($e));
            throw new GoogleFlowError('falhou');
        }
        if (! $r['ok'] || ! is_string($r['data']['id_token'] ?? null)) {
            // Só o código de erro do Google: nunca o corpo (pode conter tokens).
            Log::warning('Google recusou a troca do código: '.($r['data']['error'] ?? 'sem id_token'));
            throw new GoogleFlowError('falhou');
        }

        return $this->verifyIdToken($r['data']['id_token'], $creds['clientId'], $nonce);
    }

    /**
     * Validação do ID token (OpenID Connect Core §3.1.3.7): assinatura RS256 com a chave pública
     * do Google (JWKS por `kid`), `iss`, `aud`/`azp` = Client ID, `exp`/`iat` com folga de 60 s,
     * `nonce` do início do fluxo e `email_verified === true`.
     *
     * @return array{sub: string, email: string, name: string}
     */
    public function verifyIdToken(string $idToken, string $clientId, string $nonce): array
    {
        $parts = explode('.', $idToken);
        if (count($parts) !== 3) {
            throw new GoogleFlowError('falhou');
        }
        $header = self::decodeSegment($parts[0]);
        $payload = self::decodeSegment($parts[1]);
        if (($header['alg'] ?? null) !== 'RS256' || ! Js::truthy($header['kid'] ?? null)) {
            throw new GoogleFlowError('falhou');
        }
        $jwk = $this->key((string) $header['kid']);
        if (! $jwk) {
            throw new GoogleFlowError('falhou');
        }
        $pem = self::jwkToPem($jwk);
        $signature = (string) base64_decode(strtr($parts[2], '-_', '+/'));
        if (openssl_verify($parts[0].'.'.$parts[1], $signature, $pem, OPENSSL_ALGO_SHA256) !== 1) {
            throw new GoogleFlowError('falhou');
        }

        $now = time();
        $aud = $payload['aud'] ?? null;
        $hasAzp = array_key_exists('azp', $payload);
        $azp = $payload['azp'] ?? null;
        $audOk = is_array($aud) ? (in_array($clientId, $aud, true) && (count($aud) === 1 || $azp === $clientId)) : $aud === $clientId;
        if (! in_array(is_scalar($payload['iss'] ?? null) ? (string) $payload['iss'] : '', self::GOOGLE_ISSUERS, true) || ! $audOk) {
            throw new GoogleFlowError('falhou');
        }
        if ($hasAzp && $azp !== $clientId) {
            throw new GoogleFlowError('falhou');
        }
        $exp = $payload['exp'] ?? null;
        $iat = $payload['iat'] ?? null;
        if ((! is_int($exp) && ! is_float($exp)) || $exp + self::CLOCK_SKEW_S < $now) {
            throw new GoogleFlowError('falhou');
        }
        if ((! is_int($iat) && ! is_float($iat)) || $iat - self::CLOCK_SKEW_S > $now) {
            throw new GoogleFlowError('falhou');
        }
        $claimNonce = $payload['nonce'] ?? null;
        if (! is_string($claimNonce) || ! Crypto::safeEqual($claimNonce, $nonce)) {
            throw new GoogleFlowError('falhou');
        }
        $sub = $payload['sub'] ?? null;
        $mail = $payload['email'] ?? null;
        if (! is_string($sub) || $sub === '' || ! is_string($mail) || $mail === '') {
            throw new GoogleFlowError('falhou');
        }
        $verified = $payload['email_verified'] ?? null;
        if ($verified !== true && $verified !== 'true') {
            throw new GoogleFlowError('email-nao-verificado');
        }
        $email = mb_strtolower((string) preg_replace('/\s+/u', '', $mail), 'UTF-8');
        $name = is_string($payload['name'] ?? null) ? Js::trim($payload['name']) : '';
        if ($name === '') {
            $name = explode('@', $email)[0];
        }

        return ['sub' => $sub, 'email' => $email, 'name' => mb_substr($name, 0, 120)];
    }

    /** @return array<string, mixed> */
    private static function decodeSegment(string $segment): array
    {
        try {
            $decoded = json_decode((string) base64_decode(strtr($segment, '-_', '+/')), true, 512, JSON_THROW_ON_ERROR | JSON_BIGINT_AS_STRING);
        } catch (Throwable) {
            throw new GoogleFlowError('falhou');
        }
        if (! is_array($decoded)) {
            throw new GoogleFlowError('falhou');
        }

        return $decoded;
    }

    /** Chave pública do Google por `kid`, com cache pelo `Cache-Control: max-age` (recarrega se o `kid` for novo). */
    private function key(string $kid): ?array
    {
        $this->jwks ??= $this->cachedJwks();
        $fresh = $this->jwks && (int) (microtime(true) * 1000) - $this->jwks['at'] < $this->jwks['maxAgeMs'];
        $found = $fresh ? self::findKey($this->jwks['keys'], $kid) : null;
        if ($found) {
            return $found;
        }
        try {
            $res = Http::timeout(self::HTTP_TIMEOUT_S)->withOptions(['allow_redirects' => false])->get(self::GOOGLE_JWKS_URL);
            if (! $res->successful()) {
                throw new RuntimeException('HTTP '.$res->status());
            }
            $body = $res->json();
            $maxAge = preg_match('/max-age=(\d+)/', (string) $res->header('Cache-Control'), $m) ? (int) $m[1] : 3600;
            $keys = array_values(array_filter((array) ($body['keys'] ?? []), static fn ($k) => is_array($k) && ($k['kty'] ?? null) === 'RSA'));
            $this->jwks = ['at' => (int) (microtime(true) * 1000), 'maxAgeMs' => min(max($maxAge, 60), 86400) * 1000, 'keys' => $keys];
            $this->storeJwks($this->jwks);
        } catch (GoogleFlowError $e) {
            throw $e;
        } catch (Throwable $e) {
            Log::warning('Falha ao obter as chaves públicas do Google: '.$e->getMessage());
            throw new GoogleFlowError('falhou');
        }

        return self::findKey($this->jwks['keys'], $kid);
    }

    /** @param list<array<string, mixed>> $keys */
    private static function findKey(array $keys, string $kid): ?array
    {
        foreach ($keys as $key) {
            if (($key['kid'] ?? null) === $kid) {
                return $key;
            }
        }

        return null;
    }

    /** @return array{at: int, maxAgeMs: int, keys: list<array<string, mixed>>}|null */
    private function cachedJwks(): ?array
    {
        try {
            $cached = Cache::get(self::JWKS_CACHE_KEY);

            return is_array($cached) ? $cached : null;
        } catch (Throwable) {
            return null;
        }
    }

    private function storeJwks(array $jwks): void
    {
        try {
            Cache::put(self::JWKS_CACHE_KEY, $jwks, (int) ($jwks['maxAgeMs'] / 1000));
        } catch (Throwable) {
            // Sem cache, a próxima verificação busca as chaves novamente.
        }
    }

    /** Descarta o cache de chaves (testes). */
    public function resetKeys(): void
    {
        $this->jwks = null;
        try {
            Cache::forget(self::JWKS_CACHE_KEY);
        } catch (Throwable) {
            // Cache indisponível: nada a descartar.
        }
    }

    /** @param array<string, mixed> $jwk */
    private static function jwkToPem(array $jwk): string
    {
        $n = (string) base64_decode(strtr((string) ($jwk['n'] ?? ''), '-_', '+/'));
        $e = (string) base64_decode(strtr((string) ($jwk['e'] ?? ''), '-_', '+/'));
        if ($n === '' || $e === '') {
            throw new GoogleFlowError('falhou');
        }
        $length = static function (int $len): string {
            if ($len < 128) {
                return chr($len);
            }
            $bytes = ltrim(pack('N', $len), "\0");

            return chr(0x80 | strlen($bytes)).$bytes;
        };
        $integer = static function (string $bytes) use ($length): string {
            $bytes = ltrim($bytes, "\0");
            if ($bytes === '' || (ord($bytes[0]) & 0x80)) {
                $bytes = "\0".$bytes;
            }

            return "\x02".$length(strlen($bytes)).$bytes;
        };
        $inner = $integer($n).$integer($e);
        $rsa = "\x30".$length(strlen($inner)).$inner;
        $bitString = "\x03".$length(strlen($rsa) + 1)."\x00".$rsa;
        $algorithm = hex2bin('300d06092a864886f70d0101010500');
        $spki = $algorithm.$bitString;
        $der = "\x30".$length(strlen($spki)).$spki;

        return "-----BEGIN PUBLIC KEY-----\n".chunk_split(base64_encode($der), 64, "\n")."-----END PUBLIC KEY-----\n";
    }

    /**
     * Teste das credenciais sem navegador: troca um código falso. `invalid_grant` = Client ID e
     * Client Secret aceitos; `invalid_client`/`unauthorized_client` = credenciais incorretas.
     *
     * @return array{ok: bool, error?: string, code?: string}
     */
    public function testCredentials(array $creds): array
    {
        try {
            $r = $this->post($creds, ['grant_type' => 'authorization_code', 'code' => 'orvya-teste-de-credenciais', 'redirect_uri' => $this->redirectUri()]);
            $err = (string) ($r['data']['error'] ?? '');
            if ($r['status'] === 400 && $err === 'invalid_grant') {
                return ['ok' => true];
            }
            if (($r['status'] === 400 || $r['status'] === 401) && ($err === 'invalid_client' || $err === 'unauthorized_client')) {
                return ['ok' => false, 'error' => 'Client ID ou Client Secret incorretos.', 'code' => 'GOOGLE_INVALID_CLIENT'];
            }
            if ($r['status'] === 400 && $err === 'redirect_uri_mismatch') {
                return ['ok' => false, 'error' => 'URL de retorno não autorizada no Google Cloud: '.$this->redirectUri(), 'code' => 'GOOGLE_REDIRECT_MISMATCH'];
            }

            return ['ok' => false, 'error' => 'Resposta inesperada do Google.', 'code' => 'GOOGLE_ERROR'];
        } catch (Throwable) {
            return ['ok' => false, 'error' => 'Não foi possível falar com o Google. Tente novamente em alguns minutos.', 'code' => 'GOOGLE_NETWORK'];
        }
    }
}
