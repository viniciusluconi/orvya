<?php

namespace App\Modules\Asaas;

use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Services\SettingsService;
use App\Core\Support\Crypto;
use App\Core\Support\Js;
use Illuminate\Support\Facades\Redis;
use RuntimeException;

/** Resolve credenciais e instancia o gateway Asaas (plataforma A1 ou conta do escritório A2). */
class AsaasService
{
    private const PAYMENT_EVENTS = [
        'PAYMENT_CREATED', 'PAYMENT_UPDATED', 'PAYMENT_CONFIRMED', 'PAYMENT_RECEIVED', 'PAYMENT_OVERDUE', 'PAYMENT_DELETED', 'PAYMENT_RESTORED',
        'PAYMENT_AUTHORIZED', 'PAYMENT_AWAITING_RISK_ANALYSIS', 'PAYMENT_APPROVED_BY_RISK_ANALYSIS', 'PAYMENT_REPROVED_BY_RISK_ANALYSIS',
        'PAYMENT_CREDIT_CARD_CAPTURE_REFUSED', 'PAYMENT_REFUNDED', 'PAYMENT_PARTIALLY_REFUNDED', 'PAYMENT_REFUND_IN_PROGRESS', 'PAYMENT_REFUND_DENIED',
        'PAYMENT_RECEIVED_IN_CASH_UNDONE', 'PAYMENT_CHARGEBACK_REQUESTED', 'PAYMENT_CHARGEBACK_DISPUTE', 'PAYMENT_AWAITING_CHARGEBACK_REVERSAL',
        'PAYMENT_BANK_SLIP_VIEWED', 'PAYMENT_CHECKOUT_VIEWED',
    ];

    public const PLATFORM_WEBHOOK_EVENTS = [...self::PAYMENT_EVENTS, 'SUBSCRIPTION_CREATED', 'SUBSCRIPTION_UPDATED', 'SUBSCRIPTION_INACTIVATED', 'SUBSCRIPTION_DELETED'];

    /** Negativação (o cliente do escritório cobrado pelo Asaas): não existe na assinatura da plataforma. */
    public const TENANT_WEBHOOK_EVENTS = [...self::PAYMENT_EVENTS, 'PAYMENT_DUNNING_RECEIVED', 'PAYMENT_DUNNING_REQUESTED'];

    public function __construct(private SettingsService $settings) {}

    public function platformSetting(): mixed
    {
        return $this->settings->get('billing.asaas', null) ?? null;
    }

    /**
     * URL e ambiente da chave do servidor (ASAAS_API_KEY). Com ASAAS_API_URL vazia, o ambiente vem do prefixo da
     * chave (`$aact_prod_` → produção; as demais, Sandbox), em vez de mandar as requisições para um endereço vazio.
     *
     * @return array{0: string, 1: string}
     */
    private static function serverTarget(string $key): array
    {
        // Sem a barra final: os caminhos começam por "/" e "…/v3//customers" não é o recurso do Asaas.
        $url = rtrim(trim((string) config('orvya.asaas.api_url')), '/');
        if ($url === '') {
            $env = str_starts_with($key, '$aact_prod_') ? 'PRODUCTION' : 'SANDBOX';

            return [AsaasClient::ASAAS_URLS[$env], $env];
        }

        return [$url, AsaasClient::environmentOfUrl($url)];
    }

    /**
     * Precedência: env ASAAS_API_KEY > GlobalSetting billing.asaas > modo simulado.
     *
     * @return array{mode: string, source: ?string, environment: ?string, baseUrl: ?string, keyLast4: ?string, webhookId: ?string, tokenConfigured: bool}
     */
    public function platformConfig(): array
    {
        $key = config('orvya.asaas.api_key');
        $s = $this->platformSetting();
        $webhookId = $s['webhookId'] ?? null;
        $tokenConfigured = Js::truthy(config('orvya.asaas.webhook_token')) || Js::truthy($s['webhookTokenEnc'] ?? null);
        if (Js::truthy($key)) {
            [$url, $env] = self::serverTarget((string) $key);

            return ['mode' => $env, 'source' => 'env', 'environment' => $env, 'baseUrl' => $url, 'keyLast4' => mb_substr((string) $key, -4), 'webhookId' => $webhookId, 'tokenConfigured' => $tokenConfigured];
        }
        if ($this->hasStoredKey($s)) {
            $env = $s['environment'];

            return ['mode' => $env, 'source' => 'db', 'environment' => $env, 'baseUrl' => AsaasClient::forEnvironment('x', $env)->baseUrl, 'keyLast4' => $s['keyLast4'] ?? null, 'webhookId' => $webhookId, 'tokenConfigured' => $tokenConfigured];
        }

        return ['mode' => $this->simulationAllowed() ? 'SIMULATED' : 'DISCONNECTED', 'source' => null, 'environment' => null, 'baseUrl' => null, 'keyLast4' => null, 'webhookId' => $webhookId, 'tokenConfigured' => $tokenConfigured];
    }

    private function hasStoredKey(mixed $s): bool
    {
        return Js::truthy($s['apiKeyEnc'] ?? null) && Js::truthy($s['environment'] ?? null) && $s['environment'] !== 'NONE';
    }

    private function simulationAllowed(): bool
    {
        return config('orvya.node_env') !== 'production' && (bool) config('orvya.asaas.simulation_enabled');
    }

    public function platform(?string $reference = null): AsaasGateway
    {
        $key = config('orvya.asaas.api_key');
        if (Js::truthy($key)) {
            [$url, $env] = self::serverTarget((string) $key);
            // Chave de um ambiente com a URL do outro: o Asaas só responderia "chave inválida", sem dizer a causa.
            try {
                AsaasClient::checkKeyEnvironment((string) $key, $env);
            } catch (AppError) {
                throw Errors::conflict('ASAAS_ENV_MISMATCH', 'A chave do Asaas definida no servidor (ASAAS_API_KEY) não é do ambiente de ASAAS_API_URL ('.($env === 'SANDBOX' ? 'Sandbox' : 'Produção').'). Ajuste as variáveis do servidor.');
            }

            return $this->forReference(new RealAsaasGateway(new AsaasClient((string) $key, $url), $env), $reference);
        }
        $s = $this->platformSetting();
        if ($this->hasStoredKey($s)) {
            $env = $s['environment'];

            return $this->forReference(new RealAsaasGateway(AsaasClient::forEnvironment(Crypto::decrypt($s['apiKeyEnc']), $env), $env), $reference);
        }

        return $this->forReference($this->simulatedPlatform(), $reference);
    }

    /** Identificador (cliente, assinatura ou cobrança) do mesmo ambiente do gateway: `sim_…` só existe no simulado. */
    public static function sameEnvironment(AsaasGateway $gateway, string $id): bool
    {
        return ($gateway->mode === 'SIMULATED') === str_starts_with($id, 'sim_');
    }

    private function forReference(AsaasGateway $gateway, ?string $reference): AsaasGateway
    {
        if (Js::truthy($reference) && ! self::sameEnvironment($gateway, (string) $reference)) {
            throw Errors::conflict('BILLING_ENVIRONMENT_MISMATCH', 'A cobrança pertence a outro ambiente. Reconecte a integração correspondente para atualizar o registro; o histórico foi preservado.');
        }

        return $gateway;
    }

    /** Namespace do armazenamento simulado por banco (isola desenvolvimento × testes no mesmo Redis). */
    public function ns(): string
    {
        $database = config('database.connections.pgsql.database');

        return Js::truthy($database) ? (string) $database : 'db';
    }

    public function simulatedPlatform(): SimulatedAsaasGateway
    {
        if (! $this->simulationAllowed()) {
            throw Errors::conflict('BILLING_DISCONNECTED', 'Cobrança não configurada. Conecte o Asaas da plataforma em Integrações para emitir cobranças.');
        }

        return new SimulatedAsaasGateway(Redis::connection(), $this->ns().':platform', config('orvya.app_url').'/app/plan');
    }

    public function simulatedForAccount(string $accountId): SimulatedAsaasGateway
    {
        if (! $this->simulationAllowed()) {
            throw Errors::conflict('SIMULATION_DISABLED', 'Simulação financeira disponível somente em ambiente de testes explicitamente habilitado.');
        }

        return new SimulatedAsaasGateway(Redis::connection(), $this->ns().":acct:$accountId", config('orvya.app_url').'/app/financial');
    }

    /** Gateway da conta financeira do escritório (A2). SIMULATED usa o armazenamento local por conta. Aceita Model, array ou objeto. */
    public function forAccount(mixed $a): AsaasGateway
    {
        $environment = data_get($a, 'chargeEnvironment');
        if ($environment === 'SIMULATED') {
            return $this->simulatedForAccount((string) data_get($a, 'id'));
        }
        $credentials = data_get($a, 'chargeCredentialsEnc');
        if (! Js::truthy($credentials) || ! Js::truthy($environment)) {
            throw new RuntimeException('Conta sem credencial Asaas');
        }

        return new RealAsaasGateway(AsaasClient::forEnvironment($this->decryptAccountKey((string) data_get($a, 'id'), (string) data_get($a, 'tenantId'), $credentials), $environment), $environment);
    }

    public function gatewayForKey(string $apiKey, string $env): AsaasGateway
    {
        return new RealAsaasGateway(AsaasClient::forEnvironment($apiKey, $env), $env);
    }

    /** Hash (sha256 hex) do token do webhook da plataforma; null se não configurado. */
    public function platformWebhookTokenHash(): ?string
    {
        $token = $this->platformWebhookToken();

        return $token === null ? null : Crypto::sha256($token);
    }

    public function platformWebhookToken(): ?string
    {
        $token = config('orvya.asaas.webhook_token');
        if (Js::truthy($token)) {
            return (string) $token;
        }
        $s = $this->platformSetting();

        return Js::truthy($s['webhookTokenEnc'] ?? null) ? Crypto::decrypt($s['webhookTokenEnc']) : null;
    }

    /** Token aleatório de 48 caracteres base62 (doc 06 §A.6.1). */
    public function newWebhookToken(): string
    {
        $alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
        $out = '';
        foreach (str_split(random_bytes(48)) as $byte) {
            $out .= $alphabet[ord($byte) % 62];
        }

        return $out;
    }

    // --- Cifra AES-256-GCM com AAD = FinancialAccount:{id}:{tenantId} (doc 06 §A.11.2); serve a qualquer provedor ---

    private static function keyOf(string $raw): string
    {
        return hash('sha256', (string) base64_decode(strtr($raw, '-_', '+/')), true);
    }

    public function encryptAccountKey(string $accountId, string $tenantId, string $plain): string
    {
        $iv = random_bytes(12);
        $tag = '';
        $cipher = openssl_encrypt($plain, 'aes-256-gcm', self::keyOf((string) config('orvya.encryption_key')), OPENSSL_RAW_DATA, $iv, $tag, "FinancialAccount:$accountId:$tenantId", 16);

        return implode(':', ['v1', base64_encode($iv), base64_encode($tag), base64_encode((string) $cipher)]);
    }

    public function decryptAccountKey(string $accountId, string $tenantId, string $payload): string
    {
        $parts = explode(':', $payload);
        if (count($parts) >= 4) {
            [, $iv, $tag, $data] = $parts;
            foreach (array_filter([config('orvya.encryption_key'), config('orvya.encryption_key_previous')]) as $key) {
                $plain = openssl_decrypt((string) base64_decode($data), 'aes-256-gcm', self::keyOf((string) $key), OPENSSL_RAW_DATA, (string) base64_decode($iv), (string) base64_decode($tag), "FinancialAccount:$accountId:$tenantId");
                if ($plain !== false) {
                    return $plain;
                }
            }
        }
        throw new RuntimeException('Falha ao decifrar a credencial de cobrança da conta');
    }

    public function webhookUrlForTenant(string $tenantId): string
    {
        return config('orvya.app_url')."/api/v1/webhooks/asaas/tenant/$tenantId";
    }

    public function platformWebhookUrl(): string
    {
        return config('orvya.app_url').'/api/v1/webhooks/asaas/platform';
    }
}
