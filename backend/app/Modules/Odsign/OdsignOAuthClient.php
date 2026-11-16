<?php

namespace App\Modules\Odsign;

use App\Core\Errors\AppError;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Facades\Http;

/**
 * Pontos do servidor de autorização do ODSign chamados pelo Orvya, servidor a servidor: troca do código, renovação
 * (refresh token rotativo) e revogação (RFC 7009). O aplicativo se autentica por HTTP Basic (client_secret_basic,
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
