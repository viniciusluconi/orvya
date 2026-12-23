<?php

namespace App\Modules\Asaas;

use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Support\Js;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use stdClass;
use Throwable;

/**
 * Cliente HTTP da API Asaas v3 (doc 06 §A.1–A.2): header `access_token`, User-Agent fixo, timeout 15s,
 * retentativa só em GET (rede/5xx, até 3 retentativas), 429 sem retry imediato (retryAfter = RateLimit-Reset ou 60s).
 * Nunca envia corpo em GET e nunca registra a chave nos logs (somente o fingerprint).
 */
class AsaasClient
{
    public const ASAAS_URLS = [
        'SANDBOX' => 'https://api-sandbox.asaas.com/v3',
        'PRODUCTION' => 'https://api.asaas.com/v3',
    ];

    private const KNOWN_MESSAGES = [
        'invalid_cpfCnpj' => 'CPF/CNPJ recusado pelo provedor de cobrança.',
        'invalid_object' => 'Dados recusados pelo provedor de cobrança.',
        'invalid_value' => 'Valor inválido.',
        'invalid_dueDate' => 'Data de vencimento inválida.',
        'insufficient_balance' => 'Saldo insuficiente na conta de cobrança para o estorno.',
    ];

    /** @var list<int> */
    public static array $retryDelaysMs = [1000, 4000, 10000];

    public function __construct(private string $apiKey, public string $baseUrl = '') {}

    /** Primeiros 8 hex de sha256(chave), usado em logs e métricas no lugar da chave (doc 06 §A.2). */
    public static function keyFingerprint(string $key): string
    {
        return substr(hash('sha256', $key), 0, 8);
    }

    public static function forEnvironment(string $apiKey, string $env): self
    {
        return new self($apiKey, self::ASAAS_URLS[$env] ?? '');
    }

    public static function environmentOfUrl(string $url): string
    {
        return str_contains($url, 'sandbox') ? 'SANDBOX' : 'PRODUCTION';
    }

    public static function checkKeyEnvironment(string $apiKey, string $env): void
    {
        if ($env === 'SANDBOX' && str_starts_with($apiKey, '$aact_prod_')) {
            throw new AppError(422, 'ASAAS_ENV_MISMATCH', 'Chave de produção usada no ambiente Sandbox');
        }
        if ($env === 'PRODUCTION' && str_starts_with($apiKey, '$aact_hmlg_')) {
            throw new AppError(422, 'ASAAS_ENV_MISMATCH', 'Chave de Sandbox usada no ambiente de Produção');
        }
    }

    public function fingerprint(): string
    {
        return self::keyFingerprint($this->apiKey);
    }

    /**
     * `$body` nulo equivale a `undefined` (nenhum corpo); `[]` envia `{}`. Em `$query`, valor nulo é omitido.
     * `$timeout` (segundos) troca os 15 s padrão: o Asaas pede no mínimo 60 s nas operações com cartão.
     * O corpo nunca entra em log nem em rastro de exceção (pode levar dados de cartão).
     *
     * @param  array<string, mixed>|null  $query
     * @return array<string, mixed>
     */
    public function request(string $method, string $path, #[\SensitiveParameter] mixed $body = null, ?array $query = null, ?int $timeout = null): array
    {
        $params = [];
        foreach ($query ?? [] as $k => $v) {
            if ($v !== null) {
                $params[$k] = is_bool($v) ? ($v ? 'true' : 'false') : (string) $v;
            }
        }
        $url = $this->baseUrl.$path.($params !== [] ? '?'.http_build_query($params) : '');
        $pathname = (string) (parse_url($this->baseUrl.$path, PHP_URL_PATH) ?: $path);
        $attempts = $method === 'GET' ? count(self::$retryDelaysMs) + 1 : 1;
        $lastErr = null;
        for ($i = 0; $i < $attempts; $i++) {
            if ($i > 0) {
                usleep((int) (self::$retryDelaysMs[$i - 1] * (0.8 + (mt_rand() / mt_getrandmax()) * 0.4) * 1000));
            }
            $started = Js::now();
            try {
                $pending = Http::withHeaders([
                    'access_token' => $this->apiKey,
                    'Content-Type' => 'application/json',
                    'Accept' => 'application/json',
                    'User-Agent' => 'Orvya/'.config('orvya.app_version').' (+'.config('orvya.app_url').')',
                ])->timeout($timeout ?? 15)->connectTimeout(15)
                    // access_token é um header próprio e seria preservado para outra origem.
                    ->withoutRedirecting();
                if ($method !== 'GET' && $body !== null) {
                    $pending = $pending->withBody((string) json_encode($body === [] ? new stdClass : $body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), 'application/json');
                }
                $res = $pending->send($method, $url);
                $status = $res->status();
                // A resposta só está completa após o body: quedas aqui também deixam um POST inconclusivo.
                $text = $res->body();
                if ($status >= 300 && $status < 400) {
                    throw new \RuntimeException('redirect');
                }
            } catch (Throwable) {
                $lastErr = AsaasUpstreamError::make('O provedor de cobrança não respondeu. Tente novamente em alguns minutos.', null, network: true);
                Log::warning("[Asaas] $method $pathname falhou (rede) key={$this->fingerprint()}");

                continue;
            }
            $json = [];
            $validJson = true;
            if ($text === '' && $status !== 204) {
                $validJson = false;
            }
            if ($text !== '') {
                $raw = json_decode($text);
                if (json_last_error() !== JSON_ERROR_NONE) {
                    $validJson = false;
                } else {
                    $json = json_decode($text, true);
                    $validJson = $validJson && is_object($raw);
                }
            }
            Log::debug("[Asaas] $method $pathname $status ".(Js::now() - $started)."ms key={$this->fingerprint()}");
            $errors = is_array($json) ? ($json['errors'] ?? null) : null;
            if ($status === 401) {
                throw new AppError(422, 'ASAAS_INVALID_KEY', 'Chave inválida ou desabilitada', ['asaas' => $errors]);
            }
            if ($status === 429) {
                $reset = Js::number($res->header('RateLimit-Reset'));
                throw new AppError(429, 'ASAAS_RATE_LIMITED', 'O provedor de cobrança está recebendo pedidos demais. Tente novamente em alguns minutos.', ['retryAfter' => is_finite((float) $reset) && $reset > 0 ? $reset : 60]);
            }
            if ($status === 404) {
                throw new AppError(404, 'ASAAS_NOT_FOUND', 'Registro não encontrado no provedor de cobrança.', ['status' => 404]);
            }
            if ($status >= 500) {
                $lastErr = AsaasUpstreamError::make('O provedor de cobrança está instável. Tente novamente em alguns minutos.', ['status' => $status], ambiguous: $method !== 'GET');
                Log::warning("[Asaas] $method $pathname respondeu $status key={$this->fingerprint()}");

                continue;
            }
            if ($status < 200 || $status > 299) {
                $errs = is_array($errors) ? array_values(array_filter($errors, static fn ($e) => is_array($e))) : [];
                $code = $errs[0]['code'] ?? null;
                $parts = [];
                foreach ($errs as $e) {
                    $c = $e['code'] ?? null;
                    $known = Js::truthy($c) && is_string($c) ? (self::KNOWN_MESSAGES[$c] ?? null) : null;
                    $m = Js::truthy($known) ? $known : ($e['description'] ?? null);
                    if (Js::truthy($m)) {
                        $parts[] = is_scalar($m) ? (string) $m : (string) json_encode($m, JSON_UNESCAPED_UNICODE);
                    }
                }
                $msg = implode('; ', $parts);
                throw new AppError(422, Js::truthy($code) ? 'ASAAS_'.(is_scalar($code) ? $code : 'ERROR') : 'ASAAS_ERROR', $msg !== '' ? $msg : 'O provedor de cobrança recusou a operação. Confira os dados e tente novamente.', ['status' => $status]);
            }
            if (! $validJson) {
                throw AsaasUpstreamError::make('O provedor de cobrança devolveu uma resposta inválida. Tente novamente em alguns minutos.', ['status' => $status], ambiguous: $method !== 'GET');
            }

            return $json;
        }
        if ($lastErr instanceof Throwable) {
            throw $lastErr;
        }
        throw Errors::upstream('O provedor de cobrança não respondeu. Tente novamente em alguns minutos.');
    }

    /**
     * Teste de conexão: saldo + wallet (doc 06 §A.11.2).
     *
     * @return array{ok: true, balance: int|float, walletId: ?string}
     */
    public function test(): array
    {
        $balance = $this->request('GET', '/finance/balance');
        $value = $balance['balance'] ?? null;
        if (! (is_int($value) || is_float($value)) || ! is_finite((float) $value)) {
            throw Errors::upstream('O provedor de cobrança devolveu uma resposta inválida ao consultar o saldo.');
        }
        try {
            $wallets = $this->request('GET', '/wallets/');
        } catch (Throwable) {
            $wallets = ['data' => []];
        }
        $first = is_array($wallets['data'] ?? null) ? ($wallets['data'][0] ?? null) : null;

        return ['ok' => true, 'balance' => $value, 'walletId' => is_array($first) ? ($first['id'] ?? null) : null];
    }
}
