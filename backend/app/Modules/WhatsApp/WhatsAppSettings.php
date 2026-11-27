<?php

namespace App\Modules\WhatsApp;

use App\Core\Services\SettingsService;
use App\Core\Support\Crypto;
use Illuminate\Support\Carbon;
use Throwable;

/**
 * Credenciais e estado do WhatsApp da plataforma (Super Admin › Atendimento › WhatsApp), em GlobalSetting:
 *
 * - `whatsapp.cloud`: token permanente de usuário do sistema, IDs da conta (WABA), do número e do app, segredo do app,
 *   token de verificação do webhook (gerado pelo Orvya), versão da Graph API e a chave "ligada". Segredos cifrados
 *   (`*Enc`) com o final (`*Last4`) para a tela. Cada variável `WHATSAPP_*` do servidor vale mais que o campo salvo.
 * - `whatsapp.cloud.lastTest`: resultado do último "Testar conexão".
 * - `whatsapp.snapshot`: retrato da conta, dos números, do token e da inscrição do app, e o aviso "há mudanças na Meta".
 * - `whatsapp.webhook`: última entrega recebida e as últimas falhas por item (campo, wamid e erro, sem o conteúdo).
 */
class WhatsAppSettings
{
    public const SETTING = 'whatsapp.cloud';

    public const LAST_TEST = 'whatsapp.cloud.lastTest';

    public const SNAPSHOT = 'whatsapp.snapshot';

    public const WEBHOOK = 'whatsapp.webhook';

    /** Campo salvo => [variável de configuração (config/orvya.php), nome no servidor, é segredo]. */
    public const FIELDS = [
        'token' => ['token', 'WHATSAPP_TOKEN', true],
        'wabaId' => ['waba_id', 'WHATSAPP_WABA_ID', false],
        'phoneNumberId' => ['phone_number_id', 'WHATSAPP_PHONE_NUMBER_ID', false],
        'appId' => ['app_id', 'WHATSAPP_APP_ID', false],
        'appSecret' => ['app_secret', 'WHATSAPP_APP_SECRET', true],
        'verifyToken' => ['verify_token', 'WHATSAPP_VERIFY_TOKEN', true],
        'apiVersion' => ['api_version', 'WHATSAPP_API_VERSION', false],
    ];

    /** Falhas guardadas para o painel (as mais recentes). */
    private const MAX_FAILURES = 20;

    public function __construct(private SettingsService $settings) {}

    /** @return array<string, mixed> */
    public function stored(): array
    {
        $value = $this->settings->get(self::SETTING, []);

        return is_array($value) ? $value : [];
    }

    public static function env(string $field): ?string
    {
        $value = config('orvya.whatsapp.'.self::FIELDS[$field][0]);

        return is_string($value) && trim($value) !== '' ? trim($value) : null;
    }

    /** Origem de cada campo: env (servidor), db (painel) ou null (não informado). @return array<string, string|null> */
    public function sources(): array
    {
        $s = $this->stored();
        $out = [];
        foreach (self::FIELDS as $field => [, , $secret]) {
            $out[$field] = self::env($field) !== null ? 'env' : (! empty($s[$secret ? $field.'Enc' : $field]) ? 'db' : null);
        }

        return $out;
    }

    /** Valor salvo no painel (decifrado), ignorando o servidor. */
    public function storedValue(string $field): ?string
    {
        $s = $this->stored();
        if (self::FIELDS[$field][2]) {
            $enc = $s[$field.'Enc'] ?? null;
            if (! is_string($enc) || $enc === '') {
                return null;
            }
            try {
                return Crypto::decrypt($enc);
            } catch (Throwable) {
                return null; // chave de cifra trocada sem ENCRYPTION_KEY_PREVIOUS: o campo precisa ser salvo de novo
            }
        }
        $value = $s[$field] ?? null;

        return is_string($value) && $value !== '' ? $value : null;
    }

    public function value(string $field): ?string
    {
        return self::env($field) ?? $this->storedValue($field);
    }

    /** @return array<string, string|null> credenciais em uso (servidor > painel), mesmo com a integração desligada */
    public function credentials(): array
    {
        $out = [];
        foreach (array_keys(self::FIELDS) as $field) {
            $out[$field] = $this->value($field);
        }

        return $out;
    }

    /** @param  array<string, string|null>|null  $credentials */
    public function client(?array $credentials = null): MetaClient
    {
        return MetaClient::fromCredentials($credentials ?? $this->credentials());
    }

    /** Token, conta e número informados. */
    public function configured(): bool
    {
        return $this->client()->configured();
    }

    /** Ligada no painel (padrão: ligada). Desligada, nada sai pelo WhatsApp; o webhook continua recebendo. */
    public function enabled(): bool
    {
        return (bool) ($this->stored()['enabled'] ?? true);
    }

    /** Pronta para enviar: ligada e configurada. */
    public function ready(): bool
    {
        return $this->enabled() && $this->configured();
    }

    /** Motivo de não estar pronta, para a tela e para a caixa de mensagem. */
    public function unavailableReason(): ?string
    {
        if (! $this->configured()) {
            return 'Conecte o WhatsApp em Atendimento › WhatsApp.';
        }

        return $this->enabled() ? null : 'O WhatsApp está desligado em Atendimento › WhatsApp.';
    }

    /** Segredo do app (assinatura do webhook) e token de verificação: valem mesmo com a integração desligada. */
    public function appSecret(): ?string
    {
        return $this->value('appSecret');
    }

    public function verifyToken(): ?string
    {
        return $this->value('verifyToken');
    }

    public function apiVersion(): string
    {
        $version = $this->value('apiVersion');

        return MetaClient::validVersion($version) ? (string) $version : MetaClient::DEFAULT_VERSION;
    }

    /** @param  array<string, mixed>  $value */
    public function store(array $value, ?string $by = null): void
    {
        $this->settings->set(self::SETTING, $value === [] ? new \stdClass : $value, $by);
    }

    public static function webhookUrl(): string
    {
        return rtrim((string) config('orvya.app_url'), '/').'/api/v1/webhooks/whatsapp';
    }

    // ---------------------------------------------------------------- retrato e webhook

    /** @return array<string, mixed> */
    public function snapshot(): array
    {
        $value = $this->settings->get(self::SNAPSHOT);

        return is_array($value) ? $value : ['fetchedAt' => null, 'error' => null, 'waba' => null, 'numbers' => [], 'subscribed' => null, 'token' => null, 'events' => [], 'stale' => false];
    }

    /** @param  array<string, mixed>  $snapshot */
    public function saveSnapshot(array $snapshot): void
    {
        $this->settings->set(self::SNAPSHOT, $snapshot);
    }

    /** Número da conta como está no retrato (null: não encontrado ou retrato vazio). @return array<string, mixed>|null */
    public function number(?string $id): ?array
    {
        if (! $id) {
            return null;
        }
        foreach ((array) ($this->snapshot()['numbers'] ?? []) as $n) {
            if (is_array($n) && (string) ($n['id'] ?? '') === $id) {
                return $n;
            }
        }

        return null;
    }

    /**
     * Mudança na conta ou num número (qualidade, limite, nome): guarda o evento e marca o retrato como desatualizado.
     * A releitura na Meta fica para o "Atualizar" e para a sincronização de hora em hora: o webhook responde rápido.
     *
     * @param  array<string, mixed>  $value
     */
    public function snapshotChanged(string $field, array $value): void
    {
        $snapshot = $this->snapshot();
        $events = is_array($snapshot['events'] ?? null) ? $snapshot['events'] : [];
        $events[$field] = ['at' => self::now(), 'value' => self::scalars($value)];
        $snapshot['events'] = $events;
        $snapshot['stale'] = true;
        $this->saveSnapshot($snapshot);
    }

    /** @return array{lastAt: string|null, lastField: string|null, failures: list<array{at: string, field: string|null, wamid: string|null, error: string}>} */
    public function webhookState(): array
    {
        $value = $this->settings->get(self::WEBHOOK);
        $value = is_array($value) ? $value : [];

        return ['lastAt' => $value['lastAt'] ?? null, 'lastField' => $value['lastField'] ?? null, 'failures' => array_values((array) ($value['failures'] ?? []))];
    }

    public function recordDelivery(?string $field): void
    {
        $state = $this->webhookState();
        $this->settings->set(self::WEBHOOK, ['lastAt' => self::now(), 'lastField' => $field ?? $state['lastField']] + ['failures' => $state['failures']]);
    }

    /** Item do webhook que falhou: só o campo, o wamid e o erro (sem texto nem celular das pessoas). */
    public function recordFailure(?string $field, ?string $wamid, string $error): void
    {
        $state = $this->webhookState();
        array_unshift($state['failures'], ['at' => self::now(), 'field' => $field, 'wamid' => $wamid !== null ? mb_substr($wamid, 0, 120) : null, 'error' => mb_substr($error, 0, 300)]);
        $this->settings->set(self::WEBHOOK, ['lastAt' => $state['lastAt'], 'lastField' => $state['lastField'], 'failures' => array_slice($state['failures'], 0, self::MAX_FAILURES)]);
    }

    public static function now(): string
    {
        return Carbon::now()->utc()->format('Y-m-d\TH:i:s.v\Z');
    }

    /**
     * Só textos, números e booleanos (até 2 níveis): o valor de um evento da Meta não pode levar estruturas grandes
     * para a configuração.
     *
     * @param  array<string|int, mixed>  $value
     * @return array<string|int, mixed>
     */
    private static function scalars(array $value, int $depth = 0): array
    {
        $out = [];
        foreach (array_slice($value, 0, 30, true) as $k => $v) {
            if (is_scalar($v) || $v === null) {
                $out[$k] = is_string($v) ? mb_substr($v, 0, 200) : $v;
            } elseif (is_array($v) && $depth < 2) {
                $out[$k] = self::scalars($v, $depth + 1);
            }
        }

        return $out;
    }
}
