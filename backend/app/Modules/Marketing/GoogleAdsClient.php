<?php

namespace App\Modules\Marketing;

use App\Core\Support\Crypto;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Throwable;

/**
 * Cliente da Data Manager API do Google (`https://datamanager.googleapis.com/v1`), o caminho que o Google exige desde
 * 15/06/2026 para conversões offline de clique e conversões otimizadas para leads em integrações novas: a
 * `UploadClickConversions` da Google Ads API recusa quem não enviava antes, com `CUSTOMER_NOT_ALLOWLISTED_FOR_THIS_FEATURE`.
 *
 * Autentica com a conta de serviço do Google Cloud (JWT assinado com RS256, sem verificação de app OAuth) ou com o
 * token de atualização de um cliente OAuth, no escopo `datamanager`. O token de acesso fica cifrado no cache até perto
 * de vencer. Nenhum segredo vai para os registros: as mensagens de erro saem resumidas, sem token nem dados da pessoa.
 */
class GoogleAdsClient
{
    public const BASE = 'https://datamanager.googleapis.com/v1';

    public const SCOPE = 'https://www.googleapis.com/auth/datamanager';

    public const TOKEN_URL = 'https://oauth2.googleapis.com/token';

    /** Erros gRPC que o Google manda repetir com espera crescente. */
    private const RETRYABLE_STATUS = ['UNAVAILABLE', 'DEADLINE_EXCEEDED', 'INTERNAL', 'UNKNOWN', 'ABORTED', 'RESOURCE_EXHAUSTED'];

    /**
     * Requisição de eventos (`events:ingest`). Aceita: devolve o `requestId` para consultar o processamento e os avisos
     * dos campos opcionais. Recusada: GoogleAdsException (com `validateOnly`, só valida, sem gravar nada no Google).
     *
     * @param  array<string, mixed>  $cfg  ConversionSettings::googleApi()
     * @param  array<string, mixed>  $body
     * @return array{requestId: string, warnings: list<array<string, mixed>>}
     */
    public function ingest(array $cfg, array $body): array
    {
        $json = $this->call($cfg, 'post', self::BASE.'/events:ingest', $body);

        return ['requestId' => (string) ($json['requestId'] ?? ''), 'warnings' => array_values(array_filter(is_array($json['fieldWarnings'] ?? null) ? $json['fieldWarnings'] : [], 'is_array'))];
    }

    /**
     * Situação do processamento de uma requisição aceita (`requestStatus:retrieve`).
     *
     * @param  array<string, mixed>  $cfg
     * @return array<string, mixed>
     */
    public function requestStatus(array $cfg, string $requestId): array
    {
        return $this->call($cfg, 'get', self::BASE.'/requestStatus:retrieve', ['requestId' => $requestId]);
    }

    /**
     * @param  array<string, mixed>  $cfg
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    private function call(array $cfg, string $method, string $url, array $data, bool $again = true): array
    {
        $token = $this->accessToken($cfg);
        try {
            $request = Http::timeout(20)->acceptJson()->withToken($token);
            $response = $method === 'get' ? $request->get($url, $data) : $request->asJson()->post($url, $data);
        } catch (Throwable $e) {
            throw new GoogleAdsException('Sem resposta da Data Manager API ('.self::clean($e->getMessage()).').', true);
        }
        if ($response->status() === 401 && $again) {
            // Token revogado antes da hora: pede outro uma vez.
            Cache::forget($this->tokenKey($cfg));

            return $this->call($cfg, $method, $url, $data, false);
        }
        if (! $response->successful()) {
            $status = (string) ($response->json('error.status') ?? '');
            $retryable = $response->serverError() || in_array($response->status(), [408, 429], true) || in_array($status, self::RETRYABLE_STATUS, true);
            throw new GoogleAdsException(self::errorSummary($response), $retryable, $response->status());
        }
        $json = $response->json();

        return is_array($json) ? $json : [];
    }

    /**
     * Token de acesso da credencial configurada, do cache (cifrado) ou novo.
     *
     * @param  array<string, mixed>  $cfg
     */
    public function accessToken(array $cfg): string
    {
        $key = $this->tokenKey($cfg);
        $cached = Cache::get($key);
        if (is_string($cached) && $cached !== '') {
            try {
                return Crypto::decrypt($cached);
            } catch (Throwable) {
                Cache::forget($key);
            }
        }
        [$token, $ttl] = ($cfg['authType'] ?? '') === 'OAUTH' ? $this->oauthToken((array) $cfg['oauth']) : $this->serviceAccountToken((array) $cfg['serviceAccount']);
        Cache::put($key, Crypto::encrypt($token), max(60, $ttl - 300));

        return $token;
    }

    /** @param array<string, mixed> $cfg */
    private function tokenKey(array $cfg): string
    {
        $who = ($cfg['authType'] ?? '') === 'OAUTH'
            ? 'oauth|'.($cfg['oauth']['clientId'] ?? '').'|'.hash('sha256', (string) ($cfg['oauth']['refreshToken'] ?? ''))
            : 'sa|'.($cfg['serviceAccount']['client_email'] ?? '').'|'.hash('sha256', (string) ($cfg['serviceAccount']['private_key'] ?? ''));

        return 'marketing:google-dm:token:'.hash('sha256', $who);
    }

    /**
     * Conta de serviço: JWT (RS256) com o escopo da Data Manager API trocado pelo token de acesso.
     *
     * @param  array<string, mixed>  $sa  client_email, private_key, token_uri
     * @return array{0: string, 1: int}
     */
    private function serviceAccountToken(array $sa): array
    {
        $now = time();
        $b64 = static fn (string $s) => rtrim(strtr(base64_encode($s), '+/', '-_'), '=');
        $audience = (string) ($sa['token_uri'] ?? self::TOKEN_URL);
        $unsigned = $b64((string) json_encode(['alg' => 'RS256', 'typ' => 'JWT'])).'.'.$b64((string) json_encode([
            'iss' => (string) ($sa['client_email'] ?? ''), 'scope' => self::SCOPE, 'aud' => $audience, 'iat' => $now, 'exp' => $now + 3600,
        ], JSON_UNESCAPED_SLASHES));
        $key = openssl_pkey_get_private((string) ($sa['private_key'] ?? ''));
        $signature = '';
        if ($key === false || ! openssl_sign($unsigned, $signature, $key, OPENSSL_ALGO_SHA256)) {
            throw new GoogleAdsException('A chave da conta de serviço não assina: cole de novo o JSON baixado do Google Cloud.', false);
        }

        return $this->token($audience, ['grant_type' => 'urn:ietf:params:oauth:grant-type:jwt-bearer', 'assertion' => $unsigned.'.'.$b64($signature)]);
    }

    /**
     * Cliente OAuth: troca o token de atualização pelo de acesso.
     *
     * @param  array<string, mixed>  $o  clientId, clientSecret, refreshToken
     * @return array{0: string, 1: int}
     */
    private function oauthToken(array $o): array
    {
        return $this->token(self::TOKEN_URL, ['grant_type' => 'refresh_token', 'client_id' => (string) ($o['clientId'] ?? ''), 'client_secret' => (string) ($o['clientSecret'] ?? ''), 'refresh_token' => (string) ($o['refreshToken'] ?? '')]);
    }

    /**
     * @param  array<string, string>  $form
     * @return array{0: string, 1: int}
     */
    private function token(string $url, array $form): array
    {
        try {
            $response = Http::timeout(15)->acceptJson()->asForm()->post($url, $form);
        } catch (Throwable $e) {
            throw new GoogleAdsException('Sem resposta do Google ao pedir o token de acesso ('.self::clean($e->getMessage()).').', true);
        }
        $json = $response->json();
        if (! $response->successful() || ! is_array($json) || ! is_string($json['access_token'] ?? null) || $json['access_token'] === '') {
            $code = is_array($json) && is_string($json['error'] ?? null) ? $json['error'] : 'HTTP '.$response->status();
            $hint = match ($code) {
                'invalid_grant' => 'A credencial foi revogada, venceu ou a conta de serviço não existe mais. Gere outra e salve de novo.',
                'invalid_client', 'unauthorized_client' => 'Confira o ID e o segredo do cliente OAuth.',
                default => 'Confira a credencial salva.',
            };
            throw new GoogleAdsException("O Google recusou a credencial ($code). $hint", $response->serverError() || $response->status() === 429);
        }

        return [$json['access_token'], (int) ($json['expires_in'] ?? 3600)];
    }

    /** Resumo do erro da API para a tela: situação, mensagem e campos recusados, sem o corpo inteiro. */
    public static function errorSummary(Response $response): string
    {
        $error = $response->json('error');
        if (! is_array($error)) {
            return 'HTTP '.$response->status().': '.self::clean((string) $response->body());
        }
        $parts = [trim(($error['status'] ?? 'HTTP '.$response->status()).': '.($error['message'] ?? ''))];
        foreach (is_array($error['details'] ?? null) ? $error['details'] : [] as $detail) {
            foreach (is_array($detail['fieldViolations'] ?? null) ? $detail['fieldViolations'] : [] as $v) {
                $parts[] = trim(($v['field'] ?? '').' '.($v['reason'] ?? '').' '.($v['description'] ?? ''));
            }
            if (($detail['@type'] ?? '') === 'type.googleapis.com/google.rpc.ErrorInfo' && ! empty($detail['reason']) && $detail['reason'] !== ($error['status'] ?? '')) {
                $parts[] = (string) $detail['reason'];
            }
        }

        return self::clean(implode(' · ', array_filter($parts)));
    }

    /** Texto de erro sem tokens nem quebras, até 500 caracteres. */
    public static function clean(string $text): string
    {
        $text = (string) preg_replace('/(ya29\.|Bearer\s+)[A-Za-z0-9._\-]+/', '$1…', $text);
        $text = (string) preg_replace('/\s+/', ' ', $text);

        return mb_substr(trim($text), 0, 500);
    }
}
