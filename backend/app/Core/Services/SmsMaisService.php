<?php

namespace App\Core\Services;

use App\Core\Support\Crypto;
use App\Core\Support\Js;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * SMS+ (smsmais.com): envio dos códigos de confirmação por SMS da plataforma.
 *
 * API pública (OpenAPI em https://smsmais.com/doc/openapi.yaml): `Authorization: Bearer <token>`, envio em
 * `POST /send` com `messages[].id` como identificador externo (reenvio com o mesmo id não duplica), saldo em
 * `GET /saldo` (usado no "Testar conexão") e status de entrega por webhook (lista JSON com `externalid` e
 * `delivery`), com o token do webhook em `Authorization: Bearer`. Tokens `sbx_` são do ambiente de homologação.
 *
 * Os tokens ficam cifrados em GlobalSetting ("sms.smsmais"); o texto do SMS nunca é registrado (contém o código).
 */
class SmsMaisService
{
    public const SETTING_KEY = 'sms.smsmais';

    /** Limite do SMS+ por mensagem: acima disso o envio é recusado (`chars_exceeded`). */
    public const MAX_LENGTH = 160;

    private const HTTP_TIMEOUT_S = 10;

    public function __construct(private SettingsService $settings) {}

    public static function baseUrl(): string
    {
        return rtrim((string) (config('orvya.smsmais.base_url') ?: 'https://smsmais.com'), '/');
    }

    /** @return array<string, mixed> */
    public function stored(): array
    {
        $value = $this->settings->get(self::SETTING_KEY, []);

        return is_array($value) ? $value : [];
    }

    /** Token da API salvo (decifrado), ativo ou não. */
    public function storedToken(): ?string
    {
        return $this->decrypt($this->stored()['apiTokenEnc'] ?? null);
    }

    /** Token da API em uso, ou null quando a integração está desligada ou incompleta. */
    public function token(): ?string
    {
        $s = $this->stored();

        return ! empty($s['enabled']) ? $this->storedToken() : null;
    }

    /** SMS+ ligado e com token: a confirmação do celular passa a ser exigida no aplicativo. */
    public function enabled(): bool
    {
        return $this->token() !== null;
    }

    public static function environment(?string $token): ?string
    {
        if (! Js::truthy($token)) {
            return null;
        }

        return str_starts_with((string) $token, 'sbx_') ? 'SANDBOX' : 'PRODUCTION';
    }

    /** Número brasileiro em dígitos para o SMS+ (DDI 55 + DDD + número). */
    public static function destination(string $phone): string
    {
        $digits = preg_replace('/\D/', '', $phone) ?? '';

        return str_starts_with($digits, '55') && strlen($digits) > 11 ? $digits : '55'.$digits;
    }

    /**
     * Envia um SMS. `externalId` identifica o envio no webhook e evita duplicidade em novas tentativas.
     *
     * @return array{ok: bool, providerId?: string|null, status?: string|null, error?: string, code?: string}
     */
    public function send(string $phone, string $text, string $externalId, ?string $token = null): array
    {
        $token ??= $this->token();
        if (! $token) {
            return ['ok' => false, 'code' => 'SMS_NOT_CONFIGURED', 'error' => 'O envio de SMS não está configurado.'];
        }
        if (mb_strlen($text) > self::MAX_LENGTH) {
            return ['ok' => false, 'code' => 'SMS_TOO_LONG', 'error' => 'A mensagem passa de 160 caracteres.'];
        }
        try {
            $res = Http::withToken($token)->acceptJson()->timeout(self::HTTP_TIMEOUT_S)
                ->withHeaders(['Idempotency-Key' => $externalId])
                ->post(self::baseUrl().'/send', ['messages' => [['id' => $externalId, 'destinations' => [['to' => self::destination($phone)]], 'msg' => $text]]]);
        } catch (ConnectionException) {
            return ['ok' => false, 'code' => 'SMS_UNAVAILABLE', 'error' => 'Não foi possível conectar ao SMS+.'];
        } catch (Throwable $e) {
            Log::warning('Falha ao enviar SMS pelo SMS+.', ['error' => $e->getMessage()]);

            return ['ok' => false, 'code' => 'SMS_UNAVAILABLE', 'error' => 'Não foi possível enviar o SMS.'];
        }
        $body = $res->json();
        if (! $res->successful()) {
            return ['ok' => false] + self::failure($res->status(), is_array($body) ? $body : []);
        }
        $item = is_array($body) && array_is_list($body) ? ($body[0] ?? []) : (is_array($body) ? $body : []);
        $status = is_array($item) ? ($item['status'] ?? null) : null;
        // Recusados sem cobrança pelo SMS+ (número inválido, descadastrado, texto longo): o código não chega.
        if (in_array($status, ['invalid_number', 'optout', 'chars_exceeded'], true)) {
            return ['ok' => false, 'status' => $status] + self::failure(422, ['error' => $status]);
        }

        return ['ok' => true, 'providerId' => isset($item['id']) ? (string) $item['id'] : null, 'status' => is_string($status) ? $status : 'queued'];
    }

    /**
     * Saldo da conta: valida o token (botão "Testar conexão").
     *
     * @return array{ok: bool, balance?: float|null, smsAvailable?: int|null, pricePerSms?: float|null, environment?: string|null, error?: string, code?: string}
     */
    public function testCredentials(?string $token): array
    {
        if (! Js::truthy($token)) {
            return ['ok' => false, 'code' => 'SMS_NOT_CONFIGURED', 'error' => 'Informe o token da API do SMS+.'];
        }
        try {
            $res = Http::withToken((string) $token)->acceptJson()->timeout(self::HTTP_TIMEOUT_S)->get(self::baseUrl().'/saldo');
        } catch (Throwable) {
            return ['ok' => false, 'code' => 'SMS_UNAVAILABLE', 'error' => 'Não foi possível conectar ao SMS+.'];
        }
        $body = $res->json();
        if (! $res->successful() || ! is_array($body)) {
            return ['ok' => false] + self::failure($res->status(), is_array($body) ? $body : []);
        }
        $data = is_array($body['data'] ?? null) ? $body['data'] : [];

        return [
            'ok' => true,
            'balance' => isset($data['saldo']) ? (float) $data['saldo'] : null,
            'smsAvailable' => isset($data['sms_equivalente']) ? (int) $data['sms_equivalente'] : null,
            'pricePerSms' => isset($data['preco_sms_atual']) ? (float) $data['preco_sms_atual'] : null,
            'environment' => self::environment((string) $token),
        ];
    }

    /** O webhook só é aceito com o token configurado no painel (`Authorization: Bearer <token>`). */
    public function webhookAuthorized(?string $authorization): bool
    {
        $expected = $this->decrypt($this->stored()['webhookTokenEnc'] ?? null);
        if (! $expected || ! is_string($authorization) || ! preg_match('/^Bearer\s+(\S+)$/i', trim($authorization), $m)) {
            return false;
        }

        return Crypto::safeEqual($expected, $m[1]);
    }

    /** @param array<string, mixed> $body @return array{code: string, error: string} */
    private static function failure(int $status, array $body): array
    {
        $error = is_string($body['error'] ?? null) ? $body['error'] : '';

        return match (true) {
            $status === 401 => ['code' => 'SMS_UNAUTHORIZED', 'error' => 'O SMS+ recusou o token da API. Confira o token no painel do SMS+.'],
            $status === 402 || $error === 'insufficient_balance' => ['code' => 'SMS_NO_BALANCE', 'error' => 'A conta do SMS+ está sem saldo para enviar SMS.'],
            $error === 'invalid_number' => ['code' => 'SMS_INVALID_NUMBER', 'error' => 'O número de celular não foi aceito pelo SMS+.'],
            $error === 'optout' => ['code' => 'SMS_OPT_OUT', 'error' => 'Este celular pediu para não receber SMS.'],
            $error === 'chars_exceeded' => ['code' => 'SMS_TOO_LONG', 'error' => 'A mensagem passa de 160 caracteres.'],
            $status === 429 => ['code' => 'SMS_RATE_LIMITED', 'error' => 'O SMS+ limitou os envios. Tente de novo em instantes.'],
            default => ['code' => 'SMS_FAILED', 'error' => 'O SMS+ não aceitou o envio'.($status ? " (HTTP $status)" : '').'.'],
        };
    }

    private function decrypt(mixed $payload): ?string
    {
        if (! is_string($payload) || $payload === '') {
            return null;
        }
        try {
            return Crypto::decrypt($payload);
        } catch (Throwable) {
            Log::warning('Token do SMS+ não pôde ser decifrado (ENCRYPTION_KEY trocada?).');

            return null;
        }
    }
}
