<?php

namespace App\Modules\Efi;

use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Support\Js;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use RuntimeException;
use Throwable;

/**
 * Cliente da API Pix da Efí (efi-pix.client.ts): OAuth2 client_credentials (`POST /oauth/token`, Basic) e Bearer nas
 * chamadas, sempre com o certificado da conta (mTLS). Mesmas regras do EfiClient: token em cache, um novo token em 401,
 * retentativa só em GET (rede/5xx), sem redirecionamentos e só o fingerprint do Client_Id nos logs.
 *
 * O .p12 é convertido em PEM (`openssl_pkcs12_read`) e entregue ao cliente HTTP pelas opções `cert`/`ssl_key` em
 * arquivos temporários de uso único, apagados ao fim de cada chamada.
 */
class EfiPixClient
{
    /** API Pix da Efí (saldo, Pix recebidos/enviados, comprovantes): exige o certificado .p12 da conta em toda chamada (mTLS). */
    public const EFI_PIX_URLS = [
        'SANDBOX' => 'https://pix-h.api.efipay.com.br',
        'PRODUCTION' => 'https://pix.api.efipay.com.br',
    ];

    /** Escopos consultados no teste do certificado; cada um vira um selo na tela de credenciamento. */
    public const EFI_PIX_PROBES = [
        ['scope' => 'gn.balance.read', 'label' => 'Saldo'],
        ['scope' => 'pix.read', 'label' => 'Pix recebidos'],
        ['scope' => 'gn.pix.send.read', 'label' => 'Pix enviados'],
    ];

    private const TIMEOUT_MS = 20_000;

    private const TOKEN_MARGIN_MS = 30_000;

    private const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

    private const TOKEN_NS = 'pix';

    /** @var list<int> */
    public static array $retryDelaysMs = [1000, 4000];

    /**
     * @param  array{clientId: string, clientSecret: string}  $credentials
     * @param  string  $pfx  conteúdo binário do .p12
     */
    public function __construct(
        private readonly array $credentials,
        private readonly string $pfx,
        public readonly string $baseUrl,
    ) {}

    /** @param array{clientId: string, clientSecret: string} $credentials */
    public static function forEnvironment(array $credentials, string $pfx, string $env): self
    {
        return new self($credentials, $pfx, self::EFI_PIX_URLS[$env]);
    }

    /** Esquece os tokens guardados (testes). */
    public static function reset(): void
    {
        EfiTokenCache::reset(self::TOKEN_NS);
    }

    /**
     * Confere que o arquivo é um PKCS#12 utilizável (a Efí emite sem senha) e lê validade e impressão digital.
     * Se o certificado não puder ser lido, a validade fica desconhecida.
     *
     * @return array{fingerprint: string, expiresAt: ?Carbon, subject: ?string}
     */
    public static function inspectCertificate(string $pfx): array
    {
        $certs = [];
        if ($pfx === '' || ! @openssl_pkcs12_read($pfx, $certs, '') || ! is_string($certs['pkey'] ?? null)) {
            self::drainOpensslErrors();
            throw Errors::field('certificate', 'Arquivo de certificado inválido. Envie o .p12 baixado na Efí (API › Meus certificados).');
        }
        $fingerprint = substr(hash('sha256', $pfx), 0, 16);
        try {
            $pem = $certs['cert'] ?? null;
            if (is_string($pem) && $pem !== '') {
                $print = openssl_x509_fingerprint($pem, 'sha256');
                $parsed = openssl_x509_parse($pem);
                if (is_string($print) && is_array($parsed) && isset($parsed['validTo_time_t'])) {
                    $cn = $parsed['subject']['CN'] ?? null;
                    $cn = is_array($cn) ? ($cn[0] ?? null) : $cn;

                    return [
                        'fingerprint' => strtolower(substr($print, 0, 16)),
                        'expiresAt' => Carbon::createFromTimestampUTC((int) $parsed['validTo_time_t']),
                        'subject' => is_string($cn) ? $cn : null,
                    ];
                }
            }
        } catch (Throwable) {
            // validade desconhecida
        }
        self::drainOpensslErrors();

        return ['fingerprint' => $fingerprint, 'expiresAt' => null, 'subject' => null];
    }

    private static function drainOpensslErrors(): void
    {
        while (openssl_error_string() !== false) {
            // descarta a fila de erros do OpenSSL
        }
    }

    public function fingerprint(): string
    {
        return EfiClient::keyFingerprint($this->credentials['clientId']);
    }

    private function certKey(): string
    {
        return hash('sha256', $this->pfx);
    }

    private function tokenKey(): string
    {
        return $this->baseUrl.'|'.EfiClient::keyFingerprint($this->credentials['clientId'].':'.$this->credentials['clientSecret']).'|'.substr($this->certKey(), 0, 16);
    }

    /**
     * Certificado e chave do .p12 em arquivos PEM temporários (0600), para as opções `cert` e `ssl_key`.
     *
     * @return array{0: string, 1: string} caminhos do certificado (com a cadeia) e da chave
     */
    private function pemFiles(): array
    {
        $certs = [];
        if (! @openssl_pkcs12_read($this->pfx, $certs, '') || ! is_string($certs['cert'] ?? null) || ! is_string($certs['pkey'] ?? null)) {
            self::drainOpensslErrors();
            throw new RuntimeException('Certificado inválido');
        }
        $chain = $certs['cert'].implode('', array_filter((array) ($certs['extracerts'] ?? []), 'is_string'));
        $paths = [];
        try {
            foreach ([$chain, $certs['pkey']] as $content) {
                $path = tempnam(sys_get_temp_dir(), 'efi');
                if ($path === false) {
                    throw new RuntimeException('Sem área temporária para o certificado');
                }
                $paths[] = $path;
                @chmod($path, 0600);
                if (file_put_contents($path, $content) === false) {
                    throw new RuntimeException('Sem área temporária para o certificado');
                }
            }
        } catch (Throwable $e) {
            self::removeFiles($paths);
            throw $e;
        }

        return [$paths[0], $paths[1]];
    }

    /** @param list<string> $paths */
    private static function removeFiles(array $paths): void
    {
        foreach ($paths as $path) {
            if (is_file($path)) {
                @unlink($path);
            }
        }
    }

    /**
     * Requisição HTTPS crua com o certificado; nunca segue redirecionamentos.
     *
     * @param  array<string, string>  $headers
     * @return array{status: int, text: string}
     */
    protected function send(string $method, string $url, array $headers, ?string $body = null): array
    {
        $files = $this->pemFiles();
        try {
            $request = Http::withHeaders($headers)
                ->withOptions(['cert' => $files[0], 'ssl_key' => $files[1], 'crypto_method' => STREAM_CRYPTO_METHOD_TLSv1_2_CLIENT])
                ->timeout((int) ceil(self::TIMEOUT_MS / 1000))
                ->connectTimeout(10)
                ->withoutRedirecting();
            if ($body !== null && $body !== '') {
                $request = $request->withBody($body, 'application/json');
            }
            $response = $request->send($method, $url);
            $text = $response->body();
            if (strlen($text) > self::MAX_RESPONSE_BYTES) {
                throw new RuntimeException('Resposta grande demais');
            }

            return ['status' => $response->status(), 'text' => $text];
        } finally {
            self::removeFiles($files);
        }
    }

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

    /**
     * O certificado da conta pode ter sido recusado no TLS? Falha de rede, prazo esgotado e erro nosso ao montar a
     * chamada não podem mandar a pessoa trocar um certificado que está certo. No TLS 1.3 a recusa chega depois do
     * handshake, e o cURL a conta ora como alerta do TLS, ora só como conexão encerrada (52, 55 e 56).
     */
    private static function certificateRefused(Throwable $e): bool
    {
        // 28 = prazo esgotado, 60 e 77 = o certificado do servidor (não o do cliente) não pôde ser conferido.
        return $e instanceof ConnectionException && ! preg_match('/cURL error (28|60|77)\b/', $e->getMessage())
            && preg_match('/cURL error (52|55|56)\b|ssl|tls|certificate/i', $e->getMessage()) === 1;
    }

    /** @return array{token: string, ttl: int|float} */
    private function authorize(): array
    {
        $basic = base64_encode($this->credentials['clientId'].':'.$this->credentials['clientSecret']);
        try {
            $res = $this->send('POST', $this->baseUrl.'/oauth/token', ['Authorization' => "Basic $basic", 'Accept' => 'application/json', 'User-Agent' => EfiClient::userAgent()], '{"grant_type":"client_credentials"}');
        } catch (Throwable $e) {
            Log::warning('[EfiPix] POST /oauth/token falhou (rede/TLS: '.$e->getMessage().') key='.$this->fingerprint());
            if (! self::certificateRefused($e)) {
                throw EfiUpstreamError::upstream('Não foi possível falar com a API Pix da Efí agora. Tente novamente em alguns minutos.', null, network: true);
            }
            $error = new EfiUpstreamError(422, 'EFI_PIX_TLS', 'A Efí encerrou a conexão com este certificado. Confira se ele é do mesmo ambiente (homologação ou produção) da conta; se for, tente novamente em alguns minutos.');
            $error->network = true;
            throw $error;
        }
        $status = $res['status'];
        Log::debug("[EfiPix] POST /oauth/token $status key=".$this->fingerprint());
        $json = $res['text'] !== '' ? json_decode($res['text'], true) : [];
        $json = is_array($json) ? $json : [];
        if (in_array($status, [400, 401, 403], true)) {
            throw new AppError(422, 'EFI_INVALID_CREDENTIALS', 'Client_Id, Client_Secret ou certificado recusados pela API Pix da Efí.');
        }
        if ($status === 429) {
            throw new AppError(429, 'EFI_RATE_LIMITED', 'Limite de requisições da Efí atingido. Tente mais tarde.', ['retryAfter' => 60]);
        }
        if ($status < 200 || $status >= 300) {
            throw Errors::upstream("Erro $status ao autenticar na API Pix da Efí", ['status' => $status]);
        }
        if (! is_string($json['access_token'] ?? null) || $json['access_token'] === '') {
            throw Errors::upstream('A Efí não devolveu o token de acesso da API Pix.');
        }
        $expires = Js::number($json['expires_in'] ?? null);

        return ['token' => $json['access_token'], 'ttl' => ! is_nan((float) $expires) && $expires > 0 ? $expires : 3600];
    }

    /** Mensagem legível dos erros da API Pix (RFC 7807: `{ title, detail, violacoes }`) ou do OAuth. */
    private static function pixErrorMessage(array $json, int $status): string
    {
        $v = '';
        if (is_array($json['violacoes'] ?? null)) {
            $reasons = [];
            foreach ($json['violacoes'] as $x) {
                $reason = is_array($x) ? ($x['razao'] ?? null) : null;
                if (Js::truthy($reason)) {
                    $reasons[] = is_scalar($reason) ? (string) $reason : (string) json_encode($reason);
                }
            }
            $v = implode('; ', $reasons);
        }
        $head = $json['detail'] ?? $json['error_description'] ?? $json['mensagem'] ?? $json['title'] ?? null;
        $parts = array_values(array_filter([is_scalar($head) ? (string) $head : null, $v], static fn ($p) => $p !== null && $p !== ''));
        $message = implode(' — ', $parts);

        return $message !== '' ? $message : "Erro $status na API Pix da Efí";
    }

    /**
     * @param  'GET'|'POST'|'PUT'  $method
     * @param  array<string, mixed>|null  $body
     * @param  array<string, string|int|float|bool|null>  $query
     * @return array<string|int, mixed>
     */
    public function request(string $method, string $path, ?array $body = null, array $query = []): array
    {
        $url = $this->baseUrl.$path.EfiClient::queryString($query);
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
                    ['Authorization' => "Bearer $token", 'Accept' => 'application/json', 'User-Agent' => EfiClient::userAgent()] + ($method === 'GET' || $body === null ? ['Content-Type' => 'application/json'] : []),
                    $method === 'GET' || $body === null ? null : EfiClient::encode($body),
                );
            } catch (Throwable $e) {
                $lastErr = EfiUpstreamError::upstream('Não foi possível completar a resposta da API Pix da Efí.', null, network: true);
                Log::warning("[EfiPix] $method $pathname falhou (rede: ".$e->getMessage().') key='.$this->fingerprint());

                continue;
            }
            $status = $res['status'];
            $json = [];
            $validJson = true;
            if ($res['text'] !== '') {
                $decoded = json_decode($res['text'], true);
                if (json_last_error() !== JSON_ERROR_NONE) {
                    $validJson = false;
                } else {
                    // Objeto ou lista JSON, como no original (`typeof json === 'object'`, não nulo).
                    $validJson = is_array($decoded);
                    $json = is_array($decoded) ? $decoded : [];
                }
            }
            Log::debug("[EfiPix] $method $pathname $status ".(Js::now() - $started).'ms key='.$this->fingerprint());
            if ($status === 401 && ! $reauthorized) {
                $reauthorized = true;
                $this->token(true);
                $i--;

                continue;
            }
            if ($status === 401) {
                throw new AppError(422, 'EFI_INVALID_CREDENTIALS', 'Credenciais da API Pix da Efí recusadas.');
            }
            // Escopo não liberado na aplicação da Efí.
            if ($status === 403) {
                throw new AppError(403, 'EFI_PIX_SCOPE', 'A aplicação da Efí não tem permissão para esta consulta ('.self::pixErrorMessage($json, $status).'). Ative o escopo em API › Aplicações.', ['status' => 403]);
            }
            if ($status === 429) {
                throw new AppError(429, 'EFI_RATE_LIMITED', 'Limite de requisições da Efí atingido. Tente mais tarde.', ['retryAfter' => 60]);
            }
            if ($status === 404) {
                throw new AppError(404, 'EFI_NOT_FOUND', 'Registro não encontrado na Efí.', ['status' => 404]);
            }
            if ($status >= 500) {
                $lastErr = Errors::upstream("Erro $status na API Pix da Efí", ['status' => $status]);

                continue;
            }
            if ($status < 200 || $status >= 300) {
                throw new AppError(422, 'EFI_PIX_ERROR', self::pixErrorMessage($json, $status), ['status' => $status]);
            }
            if (! $validJson) {
                throw Errors::upstream('Resposta inválida da API Pix da Efí.', ['status' => $status]);
            }

            return $json;
        }
        throw $lastErr ?? Errors::upstream('API Pix da Efí indisponível');
    }
}
