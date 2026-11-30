<?php

namespace App\Core\Services;

use App\Core\Support\Crypto;
use App\Modules\Alerts\ApnsClient;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use OpenSSLAsymmetricKey;
use Throwable;

/**
 * Iniciar sessão com a Apple: verificação do identity token emitido para o app do iPhone ou para o aplicativo web
 * (assinatura pelas chaves públicas da Apple, emissor, audiência = bundle ou Services ID, validade e nonce) e, com a chave
 * do Sign in with Apple configurada, a troca do authorization code pelo refresh token e a revogação dele (desconexão e
 * exclusão da conta), sempre pelo mesmo cliente que emitiu o token.
 */
class AppleIdService
{
    public const ISSUER = 'https://appleid.apple.com';

    public const JWKS_URL = 'https://appleid.apple.com/auth/keys';

    public const TOKEN_URL = 'https://appleid.apple.com/auth/token';

    public const REVOKE_URL = 'https://appleid.apple.com/auth/revoke';

    private const JWKS_CACHE_KEY = 'orvya:apple:jwks';

    private const CLOCK_SKEW_S = 60;

    private const HTTP_TIMEOUT_S = 10;

    /** Cliente do app do iPhone (bundle). */
    public function clientId(): string
    {
        return (string) config('orvya.apple.client_id');
    }

    /** Services ID do aplicativo web; null quando o login da Apple no web está desligado. */
    public function webClientId(): ?string
    {
        $id = trim((string) config('orvya.apple.web_client_id'));

        return $id !== '' ? $id : null;
    }

    /** Return URL cadastrado no Services ID. No popup a Apple responde por `postMessage`, sem navegar até ele. */
    public function webRedirectUri(): string
    {
        return rtrim((string) config('orvya.app_url'), '/').'/login';
    }

    /** @return list<string> clientes aceitos na audiência do identity token */
    public function audiences(): array
    {
        return array_values(array_filter([$this->clientId(), $this->webClientId()]));
    }

    /** Chave do Sign in with Apple presente: troca de código e revogação ligadas. */
    public function canRevoke(): bool
    {
        return (bool) config('orvya.apple.key_id') && $this->privateKey() !== false;
    }

    /**
     * @param  list<string>|null  $audiences  clientes aceitos (padrão: o app do iPhone)
     * @return array{sub: string, email: ?string, privateEmail: bool, aud: string}
     *
     * @throws AppleFlowError
     */
    public function verifyIdentityToken(string $token, string $nonce, ?array $audiences = null): array
    {
        $audiences ??= [$this->clientId()];
        $parts = explode('.', $token);
        if (count($parts) !== 3) {
            throw new AppleFlowError('falhou');
        }
        $header = self::decodeSegment($parts[0]);
        $payload = self::decodeSegment($parts[1]);
        $kid = $header['kid'] ?? null;
        if (($header['alg'] ?? null) !== 'RS256' || ! is_string($kid) || $kid === '') {
            throw new AppleFlowError('falhou');
        }
        $jwk = $this->key($kid);
        if (! $jwk) {
            throw new AppleFlowError('falhou');
        }
        $signature = (string) base64_decode(strtr($parts[2], '-_', '+/'));
        if (openssl_verify($parts[0].'.'.$parts[1], $signature, self::jwkToPem($jwk), OPENSSL_ALGO_SHA256) !== 1) {
            throw new AppleFlowError('falhou');
        }
        $now = time();
        $aud = $payload['aud'] ?? null;
        $matched = null;
        foreach ($audiences as $candidate) {
            if ($candidate !== '' && (is_array($aud) ? in_array($candidate, $aud, true) : $aud === $candidate)) {
                $matched = $candidate;
                break;
            }
        }
        if (($payload['iss'] ?? null) !== self::ISSUER || $matched === null) {
            throw new AppleFlowError('falhou');
        }
        $exp = $payload['exp'] ?? null;
        $iat = $payload['iat'] ?? null;
        if (! is_numeric($exp) || $exp + self::CLOCK_SKEW_S < $now || ! is_numeric($iat) || $iat - self::CLOCK_SKEW_S > $now) {
            throw new AppleFlowError('falhou');
        }
        $claimNonce = $payload['nonce'] ?? null;
        if (! is_string($claimNonce) || ! Crypto::safeEqual($claimNonce, $nonce)) {
            throw new AppleFlowError('falhou');
        }
        $sub = $payload['sub'] ?? null;
        if (! is_string($sub) || $sub === '' || strlen($sub) > 255) {
            throw new AppleFlowError('falhou');
        }
        $mail = $payload['email'] ?? null;
        $verified = $payload['email_verified'] ?? null;
        $email = is_string($mail) && $mail !== '' && ($verified === true || $verified === 'true')
            ? mb_strtolower((string) preg_replace('/\s+/u', '', $mail), 'UTF-8')
            : null;
        $private = $payload['is_private_email'] ?? null;

        return ['sub' => $sub, 'email' => $email, 'privateEmail' => $private === true || $private === 'true', 'aud' => $matched];
    }

    /** Nonce declarado no token (ainda sem verificar): só para achar o nonce emitido pelo servidor. */
    public static function claimedNonce(string $token): ?string
    {
        $parts = explode('.', $token);
        if (count($parts) !== 3) {
            return null;
        }
        $payload = json_decode((string) base64_decode(strtr($parts[1], '-_', '+/')), true);
        $nonce = is_array($payload) ? ($payload['nonce'] ?? null) : null;

        return is_string($nonce) && $nonce !== '' && strlen($nonce) <= 128 ? $nonce : null;
    }

    /**
     * Troca o authorization code (uso único, 5 minutos) pelo refresh token, pelo cliente que emitiu o código (`aud` do
     * identity token). Sem a chave, ou com falha, devolve null.
     */
    public function refreshToken(string $authorizationCode, ?string $clientId = null): ?string
    {
        $clientId ??= $this->clientId();
        if (! $this->canRevoke() || $authorizationCode === '') {
            return null;
        }
        try {
            $r = Http::asForm()->timeout(self::HTTP_TIMEOUT_S)->post(self::TOKEN_URL, [
                'client_id' => $clientId,
                'client_secret' => $this->clientSecret($clientId),
                'code' => $authorizationCode,
                'grant_type' => 'authorization_code',
            ]);
            $token = $r->successful() ? $r->json('refresh_token') : null;
            if (! is_string($token) || $token === '') {
                Log::warning('Apple recusou a troca do código: '.($r->json('error') ?? $r->status()));

                return null;
            }

            return $token;
        } catch (Throwable $e) {
            Log::warning('Troca do código da Apple falhou: '.$e->getMessage());

            return null;
        }
    }

    /**
     * Refresh token cifrado para guardar em `appleRefreshTokenEnc`. O do app do iPhone vai puro (formato de sempre); o de
     * outro cliente leva o cliente na frente (`<clientId>|<token>`), porque a revogação precisa do mesmo cliente.
     */
    public function sealRefreshToken(string $refreshToken, string $clientId): string
    {
        return Crypto::encrypt($clientId === $this->clientId() ? $refreshToken : $clientId.'|'.$refreshToken);
    }

    /** @return array{0: string, 1: string} cliente e refresh token guardados */
    private function openRefreshToken(string $refreshTokenEnc): array
    {
        $raw = Crypto::decrypt($refreshTokenEnc);
        $bar = strpos($raw, '|');

        return $bar === false ? [$this->clientId(), $raw] : [substr($raw, 0, $bar), substr($raw, $bar + 1)];
    }

    /** Revoga o acesso do app ao ID Apple (refresh token cifrado). Melhor esforço: falha só gera log. */
    public function revokeEncrypted(?string $refreshTokenEnc): bool
    {
        if (! $refreshTokenEnc || ! $this->canRevoke()) {
            return false;
        }
        try {
            [$clientId, $token] = $this->openRefreshToken($refreshTokenEnc);
            $r = Http::asForm()->timeout(self::HTTP_TIMEOUT_S)->post(self::REVOKE_URL, [
                'client_id' => $clientId,
                'client_secret' => $this->clientSecret($clientId),
                'token' => $token,
                'token_type_hint' => 'refresh_token',
            ]);
            if (! $r->successful()) {
                Log::warning('Apple recusou a revogação: '.($r->json('error') ?? $r->status()));
            }

            return $r->successful();
        } catch (Throwable $e) {
            Log::warning('Revogação na Apple falhou: '.$e->getMessage());

            return false;
        }
    }

    /** Client secret do Sign in with Apple: JWT ES256 de 5 minutos assinado com a chave da equipe, para o cliente dado. */
    private function clientSecret(string $clientId): string
    {
        $key = $this->privateKey();
        if ($key === false) {
            throw new AppleFlowError('indisponivel');
        }
        $b64 = static fn (string $v) => rtrim(strtr(base64_encode($v), '+/', '-_'), '=');
        $now = time();
        $input = $b64(json_encode(['alg' => 'ES256', 'kid' => (string) config('orvya.apple.key_id')]))
            .'.'.$b64(json_encode(['iss' => (string) config('orvya.apple.team_id'), 'iat' => $now, 'exp' => $now + 300, 'aud' => self::ISSUER, 'sub' => $clientId]));
        if (! openssl_sign($input, $der, $key, OPENSSL_ALGO_SHA256)) {
            throw new AppleFlowError('indisponivel');
        }

        return $input.'.'.$b64(ApnsClient::derToRaw($der));
    }

    private function privateKey(): OpenSSLAsymmetricKey|false
    {
        $raw = trim((string) config('orvya.apple.key_p8'));
        if ($raw === '') {
            return false;
        }
        if (! str_contains($raw, '-----BEGIN')) {
            $raw = (string) base64_decode($raw, true);
        }

        return openssl_pkey_get_private(str_replace('\n', "\n", $raw));
    }

    /** @return array<string, mixed>|null chave pública pelo `kid`, com uma nova busca se a Apple trocou as chaves */
    private function key(string $kid): ?array
    {
        foreach ([false, true] as $refresh) {
            if ($refresh) {
                Cache::forget(self::JWKS_CACHE_KEY);
            }
            $keys = Cache::remember(self::JWKS_CACHE_KEY, 3600, function () {
                $r = Http::timeout(self::HTTP_TIMEOUT_S)->get(self::JWKS_URL);
                $keys = $r->successful() ? $r->json('keys') : null;
                if (! is_array($keys)) {
                    throw new AppleFlowError('indisponivel');
                }

                return $keys;
            });
            foreach ($keys as $k) {
                if (is_array($k) && ($k['kid'] ?? null) === $kid && ($k['kty'] ?? null) === 'RSA') {
                    return $k;
                }
            }
        }

        return null;
    }

    /** @return array<string, mixed> */
    private static function decodeSegment(string $segment): array
    {
        $decoded = json_decode((string) base64_decode(strtr($segment, '-_', '+/')), true);
        if (! is_array($decoded)) {
            throw new AppleFlowError('falhou');
        }

        return $decoded;
    }

    /** @param array<string, mixed> $jwk */
    private static function jwkToPem(array $jwk): string
    {
        $n = (string) base64_decode(strtr((string) ($jwk['n'] ?? ''), '-_', '+/'));
        $e = (string) base64_decode(strtr((string) ($jwk['e'] ?? ''), '-_', '+/'));
        $int = static function (string $v): string {
            if ($v !== '' && ord($v[0]) > 0x7F) {
                $v = "\x00".$v;
            }

            return "\x02".self::len(strlen($v)).$v;
        };
        $rsa = $int($n).$int($e);
        $rsa = "\x30".self::len(strlen($rsa)).$rsa;
        $bit = "\x03".self::len(strlen($rsa) + 1)."\x00".$rsa;
        $alg = "\x30\x0d\x06\x09\x2a\x86\x48\x86\xf7\x0d\x01\x01\x01\x05\x00";
        $spki = "\x30".self::len(strlen($alg) + strlen($bit)).$alg.$bit;

        return "-----BEGIN PUBLIC KEY-----\n".chunk_split(base64_encode($spki), 64, "\n")."-----END PUBLIC KEY-----\n";
    }

    private static function len(int $n): string
    {
        if ($n < 0x80) {
            return chr($n);
        }
        $bytes = ltrim(pack('N', $n), "\x00");

        return chr(0x80 | strlen($bytes)).$bytes;
    }
}
