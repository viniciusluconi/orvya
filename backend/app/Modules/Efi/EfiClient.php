<?php

namespace App\Modules\Efi;

use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Support\Js;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use RuntimeException;
use Throwable;

/**
 * Cliente HTTP da API Cobranças da Efí Bank (efi.client.ts): OAuth2 client_credentials (`POST /v1/authorize`, Basic),
 * Bearer nas chamadas, timeout de 20s (leitura) e 60s (escrita), retentativa só em GET (rede/5xx), um novo token em 401
 * e nenhum segredo nos logs (somente o fingerprint do Client_Id). Respostas vêm como `{ code, data }`.
 * Não exige certificado (mTLS só na API Pix).
 */
class EfiClient
{
    /** API Cobranças da Efí (boleto/Bolix, link de pagamento, notificações). */
    public const EFI_URLS = [
        'SANDBOX' => 'https://cobrancas-h.api.efipay.com.br',
        'PRODUCTION' => 'https://cobrancas.api.efipay.com.br',
    ];

    /** A emissão de boleto/Bolix na Efí leva ~17s em homologação: escritas têm prazo maior que leituras. */
    private const READ_TIMEOUT_MS = 20_000;

    private const WRITE_TIMEOUT_MS = 60_000;

    /** Renova o token antes de expirar (a Efí emite tokens de 600s). */
    private const TOKEN_MARGIN_MS = 30_000;

    private const TOKEN_NS = 'charges';

    /** @var list<int> */
    public static array $retryDelaysMs = [1000, 4000, 10000];

    /** @param array{clientId: string, clientSecret: string} $credentials */
    public function __construct(
        private readonly array $credentials,
        public readonly string $baseUrl,
    ) {}

    /** @param array{clientId: string, clientSecret: string} $credentials */
    public static function forEnvironment(array $credentials, string $env): self
    {
        return new self($credentials, self::EFI_URLS[$env]);
    }

    /** Esquece os tokens guardados (testes). */
    public static function resetTokens(): void
    {
        EfiTokenCache::reset(self::TOKEN_NS);
    }

    /** `keyFingerprint` de asaas.client.ts: identifica a credencial nos logs sem expor o valor. */
    public static function keyFingerprint(string $key): string
    {
        return substr(hash('sha256', $key), 0, 8);
    }

    public function fingerprint(): string
    {
        return self::keyFingerprint($this->credentials['clientId']);
    }

    private function tokenKey(): string
    {
        return $this->baseUrl.'|'.self::keyFingerprint($this->credentials['clientId'].':'.$this->credentials['clientSecret']);
    }

    public static function userAgent(): string
    {
        return 'Orvya/'.config('orvya.app_version').' (+'.config('orvya.app_url').')';
    }

    /** Mensagem legível do corpo de erro da Efí: `{ code, error, error_description: string | { property, message } }`. */
    private static function errorMessage(array $json, int $status): string
    {
        $d = $json['error_description'] ?? null;
        if (is_array($d) && is_string($d['message'] ?? null)) {
            return Js::truthy($d['property'] ?? null) ? $d['message'].' ('.self::text($d['property']).')' : $d['message'];
        }
        if (is_string($d) && $d !== '') {
            return $d;
        }
        if (is_string($json['error'] ?? null) && $json['error'] !== '') {
            return $json['error'];
        }

        return "Erro $status na Efí";
    }

    private static function text(mixed $v): string
    {
        return is_scalar($v) ? (string) $v : (string) json_encode($v, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    }

    /**
     * Requisição HTTP crua. Redirecionamento é erro (`redirect: 'error'` no original).
     *
     * @param  array<string, string>  $headers
     * @return array{status: int, text: string}
     */
    protected function send(string $method, string $url, array $headers, ?string $body, int $timeoutMs): array
    {
        $request = Http::withHeaders($headers)->timeout((int) ceil($timeoutMs / 1000))->connectTimeout(10)->withoutRedirecting();
        if ($body !== null) {
            $request = $request->withBody($body, 'application/json');
        }
        $response = $request->send($method, $url);
        if ($response->status() >= 300 && $response->status() < 400) {
            throw new RuntimeException('Redirecionamento inesperado da Efí');
        }

        return ['status' => $response->status(), 'text' => $response->body()];
    }

    /** Token Bearer em cache; `force` autoriza de novo. */
    public function token(bool $force = false): string
    {
        $key = $this->tokenKey();
        if (! $force) {
            $cached = EfiTokenCache::get(self::TOKEN_NS, $key);
            if ($cached !== null) {
                return $cached;
            }
        }
        ['token' => $token, 'ttl' => $ttl] = $this->authorize();
        EfiTokenCache::put(self::TOKEN_NS, $key, $token, Js::now() + (int) max($ttl * 1000 - self::TOKEN_MARGIN_MS, 5_000));

        return $token;
    }

    /** @return array{token: string, ttl: int|float} */
    private function authorize(): array
    {
        $basic = base64_encode($this->credentials['clientId'].':'.$this->credentials['clientSecret']);
        try {
            $res = $this->send('POST', $this->baseUrl.'/v1/authorize', ['Authorization' => "Basic $basic", 'Accept' => 'application/json', 'User-Agent' => self::userAgent()], '{"grant_type":"client_credentials"}', self::READ_TIMEOUT_MS);
            $json = $res['text'] !== '' ? json_decode($res['text'], true, 512, JSON_THROW_ON_ERROR) : [];
        } catch (Throwable) {
            Log::warning('[Efi] POST /v1/authorize falhou (rede) key='.$this->fingerprint());
            throw EfiUpstreamError::upstream('Não foi possível autenticar na Efí.', null, network: true);
        }
        $status = $res['status'];
        Log::debug("[Efi] POST /v1/authorize $status key=".$this->fingerprint());
        if ($status === 401 || $status === 403 || $status === 400) {
            throw new AppError(422, 'EFI_INVALID_CREDENTIALS', 'Client_Id ou Client_Secret inválidos para este ambiente da Efí.');
        }
        if ($status === 429) {
            throw new AppError(429, 'EFI_RATE_LIMITED', 'Limite de requisições da Efí atingido. Tente mais tarde.', ['retryAfter' => 60]);
        }
        if ($status < 200 || $status >= 300) {
            throw Errors::upstream("Erro $status ao autenticar na Efí", ['status' => $status]);
        }
        $token = is_array($json) ? ($json['access_token'] ?? null) : null;
        if (! is_string($token) || $token === '') {
            throw Errors::upstream('A Efí não devolveu o token de acesso.');
        }
        $expires = Js::number($json['expires_in'] ?? null);

        return ['token' => $token, 'ttl' => ! is_nan((float) $expires) && $expires > 0 ? $expires : 600];
    }

    /**
     * @param  'GET'|'POST'|'PUT'  $method
     * @param  array<string, mixed>|null  $body  ausente (null) = sem corpo
     * @param  array<string, string|int|float|bool|null>  $query
     * @return array<string, mixed>
     */
    public function request(string $method, string $path, ?array $body = null, array $query = []): array
    {
        $url = $this->baseUrl.$path.self::queryString($query);
        $pathname = (string) (parse_url($this->baseUrl.$path, PHP_URL_PATH) ?? $path);
        $attempts = $method === 'GET' ? count(self::$retryDelaysMs) + 1 : 1;
        $lastErr = null;
        $reauthorized = false;
        for ($i = 0; $i < $attempts; $i++) {
            if ($i > 0) {
                usleep((int) (self::$retryDelaysMs[$i - 1] * (0.8 + (mt_rand() / mt_getrandmax()) * 0.4) * 1000));
            }
            $token = $this->token();
            $started = Js::now();
            try {
                $res = $this->send(
                    $method,
                    $url,
                    ['Authorization' => "Bearer $token", 'Accept' => 'application/json', 'User-Agent' => self::userAgent()] + ($method === 'GET' || $body === null ? ['Content-Type' => 'application/json'] : []),
                    $method === 'GET' || $body === null ? null : self::encode($body),
                    $method === 'GET' ? self::READ_TIMEOUT_MS : self::WRITE_TIMEOUT_MS,
                );
            } catch (Throwable) {
                $lastErr = EfiUpstreamError::upstream('Não foi possível completar a resposta da Efí.', null, network: true);
                Log::warning("[Efi] $method $pathname falhou (rede) key=".$this->fingerprint());

                continue;
            }
            $status = $res['status'];
            $json = [];
            $validJson = true;
            if ($res['text'] !== '') {
                $decoded = json_decode($res['text']);
                if (json_last_error() !== JSON_ERROR_NONE) {
                    $validJson = false;
                } else {
                    // Objeto JSON (não lista, não escalar), como no original.
                    $validJson = $decoded instanceof \stdClass;
                    $assoc = json_decode($res['text'], true);
                    $json = is_array($assoc) && $validJson ? $assoc : [];
                }
            }
            Log::debug("[Efi] $method $pathname $status ".(Js::now() - $started).'ms key='.$this->fingerprint());
            if ($status === 401 && ! $reauthorized) {
                // Token revogado ou expirado antes do previsto: uma nova autorização e a mesma chamada.
                $reauthorized = true;
                $this->token(true);
                $i--;

                continue;
            }
            if ($status === 401) {
                throw new AppError(422, 'EFI_INVALID_CREDENTIALS', 'Credenciais da Efí recusadas.');
            }
            if ($status === 429) {
                throw new AppError(429, 'EFI_RATE_LIMITED', 'Limite de requisições da Efí atingido. Tente mais tarde.', ['retryAfter' => 60]);
            }
            if ($status === 404) {
                throw new AppError(404, 'EFI_NOT_FOUND', 'Registro não encontrado na Efí.', ['status' => 404]);
            }
            // A Efí responde erros de validação com HTTP 500 (`validation_error`, códigos 35xxxxx): recusa definitiva, nada foi criado.
            if ($status >= 500 && $validJson && (($json['error'] ?? null) === 'validation_error' || preg_match('/^35\d{5}$/D', self::text($json['code'] ?? '')))) {
                throw new AppError(422, 'EFI_'.self::text($json['error'] ?? 'validation_error'), self::errorMessage($json, $status), ['status' => $status]);
            }
            if ($status >= 500) {
                $lastErr = EfiUpstreamError::upstream("Erro $status na Efí", ['status' => $status], ambiguous: $method !== 'GET');

                continue;
            }
            if ($status < 200 || $status >= 300) {
                $code = is_string($json['error'] ?? null) && preg_match('/^[a-z_]+$/iD', $json['error']) ? 'EFI_'.$json['error'] : 'EFI_ERROR';
                throw new AppError(422, $code, self::errorMessage($json, $status), ['status' => $status]);
            }
            if (! $validJson) {
                throw EfiUpstreamError::upstream('Resposta inválida da Efí.', ['status' => $status], ambiguous: $method !== 'GET');
            }

            return $json;
        }
        throw $lastErr ?? Errors::upstream('Efí indisponível');
    }

    /** Teste de conexão: autoriza com as credenciais informadas (sem cache). */
    public function test(): array
    {
        $this->token(true);

        return ['ok' => true];
    }

    /** Corpo JSON como `JSON.stringify`: o objeto vazio é `{}`. */
    public static function encode(array $body): string
    {
        return (string) json_encode($body === [] ? new \stdClass : $body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    }

    /**
     * Query string como `URLSearchParams`: valores nulos ficam de fora e booleanos viram `true`/`false`.
     *
     * @param  array<string, string|int|float|bool|null>  $query
     */
    public static function queryString(array $query): string
    {
        $pairs = [];
        foreach ($query as $k => $v) {
            if ($v === null) {
                continue;
            }
            $pairs[$k] = is_bool($v) ? ($v ? 'true' : 'false') : (string) $v;
        }

        return $pairs === [] ? '' : '?'.http_build_query($pairs);
    }
}
