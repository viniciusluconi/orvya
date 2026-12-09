<?php

namespace App\Modules\Odsign;

use App\Core\Errors\AppError;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Facades\Http;

/**
 * Pontos do servidor de autorização do ODSign chamados pelo Orvya, servidor a servidor: troca do código, renovação
 * (refresh token rotativo), revogação (RFC 7009) e a criação da conta junto com o cadastro do escritório (provision). O aplicativo se autentica por HTTP Basic (client_secret_basic,
 * com o form-urlencoded do RFC 6749 §2.3.1). Tokens, código e verificador nunca vão para log nem para mensagem de erro.
 */
final class OdsignOAuthClient
{
    private const TIMEOUT = 20;

    /** @param array{clientId: string, clientSecret: string} $credentials */
    public function __construct(private readonly array $credentials) {}

    /**
     * @return array{access_token: string, token_type: string, expires_in: int, refresh_token: string, scope: string, connection: array<string, mixed>}
     *
     * @throws AppError ODSIGN_INVALID_GRANT (código ou refresh token recusado), ODSIGN_INVALID_CLIENT (credenciais do
     *                  aplicativo recusadas) ou ODSIGN_UNAVAILABLE
     */
    public function token(array $params): array
    {
        $response = $this->post(OdsignPlatform::url('token'), $params);
        $json = $response->json();
        if ($response->successful() && is_array($json) && is_string($json['access_token'] ?? null) && is_string($json['refresh_token'] ?? null)) {
            return $json;
        }
        throw self::error($response);
    }

    public function exchange(string $code, string $verifier): array
    {
        return $this->token(['grant_type' => 'authorization_code', 'code' => $code, 'redirect_uri' => OdsignPlatform::redirectUri(), 'code_verifier' => $verifier]);
    }

    public function refresh(string $refreshToken): array
    {
        return $this->token(['grant_type' => 'refresh_token', 'refresh_token' => $refreshToken]);
    }

    /**
     * `POST /oauth/provision`: cria a conta no ODSign com os dados do cadastro do escritório e devolve os tokens da
     * conexão, sem a janela de consentimento. Só o aplicativo Orvya tem essa permissão no ODSign (`can_provision`).
     *
     * @param  array{email: string, name: string, company?: ?string, external_id: string}  $input
     * @return array{access_token: string, refresh_token: string, provisioned?: string, ...}
     *
     * @throws AppError ODSIGN_ACCOUNT_EXISTS (409: o e-mail já tem conta no ODSign, com o motivo em `details`),
     *                  ODSIGN_PROVISION_FORBIDDEN (o aplicativo não cria contas), ODSIGN_INVALID_CLIENT ou
     *                  ODSIGN_UNAVAILABLE
     */
    public function provision(array $input): array
    {
        $response = $this->post(OdsignPlatform::url('provision'), array_filter([
            'email' => $input['email'],
            'name' => $input['name'],
            'company' => $input['company'] ?? null,
            'external_id' => $input['external_id'],
            'scope' => implode(' ', OdsignPlatform::SCOPES),
        ], static fn ($v) => $v !== null && $v !== ''));
        $json = $response->json();
        if ($response->successful() && is_array($json) && is_string($json['access_token'] ?? null) && is_string($json['refresh_token'] ?? null)) {
            return $json;
        }
        $error = is_array($json) && is_string($json['error'] ?? null) ? $json['error'] : null;
        $description = is_array($json) && is_string($json['error_description'] ?? null) ? $json['error_description'] : null;
        if ($response->status() === 409 && $error === 'account_exists') {
            throw new AppError(409, 'ODSIGN_ACCOUNT_EXISTS', $description ?? 'Este e-mail já tem uma conta no ODSign.', [
                'reason' => is_array($json) && is_string($json['reason'] ?? null) ? $json['reason'] : 'consent',
            ]);
        }
        if ($error === 'unauthorized_client') {
            throw new AppError(502, 'ODSIGN_PROVISION_FORBIDDEN', 'O ODSign não autoriza o aplicativo Orvya a criar contas.');
        }

        throw self::error($response);
    }

    /** Revoga a conexão no ODSign. Devolve false se o ODSign não respondeu ou recusou (a desconexão local segue). */
    public function revoke(string $token, string $hint = 'refresh_token'): bool
    {
        try {
            return $this->post(OdsignPlatform::url('revoke'), ['token' => $token, 'token_type_hint' => $hint])->successful();
        } catch (AppError) {
            return false;
        }
    }

    private function post(string $url, array $params): Response
    {
        try {
            return Http::asForm()
                ->acceptJson()
                ->withBasicAuth(rawurlencode($this->credentials['clientId']), rawurlencode($this->credentials['clientSecret']))
                ->withUserAgent('Orvya/'.config('orvya.app_version'))
                ->connectTimeout(10)
                ->timeout(self::TIMEOUT)
                ->post($url, $params);
        } catch (ConnectionException) {
            throw OdsignClient::unavailable();
        }
    }

    /** Erro do RFC 6749 §5.2 no AppError do Orvya (nunca 401: encerraria a sessão do Orvya). */
    public static function error(Response $response): AppError
    {
        $json = $response->json();
        $error = is_array($json) && is_string($json['error'] ?? null) ? $json['error'] : null;
        $description = is_array($json) && is_string($json['error_description'] ?? null) ? $json['error_description'] : null;

        return match (true) {
            $error === 'invalid_grant' => new AppError(409, 'ODSIGN_INVALID_GRANT', $description ?? 'O ODSign não aceitou a autorização. Conecte de novo.'),
            $error === 'invalid_client' || $response->status() === 401 => new AppError(502, 'ODSIGN_INVALID_CLIENT', 'O ODSign recusou as credenciais do aplicativo Orvya. O Super Admin precisa conferir o Client ID e o Client Secret em Integrações › ODSign.'),
            $response->status() === 429 => new AppError(429, 'ODSIGN_RATE_LIMITED', 'O ODSign limitou as requisições por alguns instantes. Tente de novo em instantes.'),
            $response->serverError() || $response->status() === 0 => OdsignClient::unavailable(),
            default => new AppError(502, 'ODSIGN_OAUTH_ERROR', $description ?? 'O ODSign recusou o pedido de conexão.'),
        };
    }
}
