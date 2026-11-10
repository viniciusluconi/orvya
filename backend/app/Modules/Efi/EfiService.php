<?php

namespace App\Modules\Efi;

use App\Modules\Asaas\AsaasService;
use App\Modules\Asaas\SimulatedAsaasGateway;
use App\Modules\Charges\ChargeGateway;
use RuntimeException;

/**
 * Credenciais e gateways Efí das contas financeiras do escritório (A2). A cifra da conta (AES-256-GCM, AAD
 * `FinancialAccount:{id}:{tenantId}`, formato v1) é a do AsaasService, resolvido no uso, como em ChargeProviderRegistry.
 *
 * Conteúdo cifrado em `chargeCredentialsEnc` (EfiStoredCredentials): clientId?, clientSecret?, notificationToken
 * (o token da URL de notificação vai junto, pois é parte da URL).
 */
class EfiService
{
    public const CREDENTIALS_JSON = JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES;

    private function asaas(): AsaasService
    {
        return app(AsaasService::class);
    }

    /** Mesma cifra AES-256-GCM das contas (AAD = FinancialAccount:{id}:{tenantId}). */
    public function seal(string $accountId, string $tenantId, array $creds): string
    {
        return $this->asaas()->encryptAccountKey($accountId, $tenantId, (string) json_encode($creds, self::CREDENTIALS_JSON));
    }

    /** @return array{clientId?: string, clientSecret?: string, notificationToken: string} */
    public function credentialsOf(mixed $a): array
    {
        $enc = data_get($a, 'chargeCredentialsEnc');
        if (! is_string($enc) || $enc === '') {
            throw new RuntimeException('Conta sem credencial Efí');
        }
        $parsed = json_decode($this->asaas()->decryptAccountKey((string) data_get($a, 'id'), (string) data_get($a, 'tenantId'), $enc), true);
        if (! is_array($parsed) || ! is_string($parsed['notificationToken'] ?? null) || $parsed['notificationToken'] === '') {
            throw new RuntimeException('Credencial Efí inválida');
        }

        return $parsed;
    }

    public function notificationUrl(string $tenantId, string $token): string
    {
        return config('orvya.app_url')."/api/v1/webhooks/efi/tenant/$tenantId/$token";
    }

    /** Dados auxiliares por cobrança (Redis): o que a Efí não devolve na listagem. */
    public function meta(string $accountId): EfiMetaStore
    {
        return new RedisEfiMetaStore('efi:meta:'.$this->asaas()->ns().":$accountId");
    }

    private function daysToWriteOff(mixed $a): ?int
    {
        $v = data_get(data_get($a, 'chargeSettings'), 'daysToWriteOff');
        if (is_float($v) && floor($v) === $v) {
            $v = (int) $v;
        }

        return is_int($v) && $v >= 0 && $v <= 120 ? $v : null;
    }

    public function simulatedForAccount(string $accountId): SimulatedEfiGateway
    {
        return new SimulatedEfiGateway(new SimulatedAsaasGateway(null, $this->asaas()->ns().":efi:$accountId", config('orvya.app_url').'/app/financial'));
    }

    /** Gateway para testar credenciais antes de salvá-las (sem URL de notificação). */
    public function gatewayForCredentials(array $creds, string $env): RealEfiGateway
    {
        return new RealEfiGateway(EfiClient::forEnvironment($creds, $env), $env, ['notificationUrl' => null, 'meta' => $this->meta('test')]);
    }

    public function forAccount(mixed $a): ChargeGateway
    {
        $environment = data_get($a, 'chargeEnvironment');
        if ($environment === 'SIMULATED') {
            return $this->simulatedForAccount((string) data_get($a, 'id'));
        }
        if (! is_string(data_get($a, 'chargeCredentialsEnc')) || data_get($a, 'chargeCredentialsEnc') === '' || ! is_string($environment) || $environment === '') {
            throw new RuntimeException('Conta sem credencial Efí');
        }
        $creds = $this->credentialsOf($a);
        if (! ($creds['clientId'] ?? null) || ! ($creds['clientSecret'] ?? null)) {
            throw new RuntimeException('Conta sem credencial Efí');
        }

        return new RealEfiGateway(EfiClient::forEnvironment(['clientId' => $creds['clientId'], 'clientSecret' => $creds['clientSecret']], $environment), $environment, [
            'notificationUrl' => $this->notificationUrl((string) data_get($a, 'tenantId'), $creds['notificationToken']),
            'daysToWriteOff' => $this->daysToWriteOff($a),
            'meta' => $this->meta((string) data_get($a, 'id')),
        ]);
    }
}
