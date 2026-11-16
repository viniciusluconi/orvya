<?php

namespace App\Modules\Odsign;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Services\RateLimitService;
use App\Core\Services\SettingsService;
use App\Core\Support\Crypto;
use App\Core\Support\Js;
use App\Models\GlobalSetting;
use App\Models\OdsignConnection;
use App\Models\WebhookEvent;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Credenciais do aplicativo Orvya no ODSign ("Conectar com ODSign"): client_id, client_secret e o segredo dos eventos
 * do aplicativo, como o Login com Google (GoogleOidcService::credentials): as variáveis ODSIGN_OAUTH_CLIENT_ID,
 * ODSIGN_OAUTH_CLIENT_SECRET e ODSIGN_EVENTS_SECRET valem mais que o salvo em Super Admin › Integrações › ODSign
 * (`odsign.oauth`, segredos cifrados com Crypto). Endereços e redirect_uri vêm do config/orvya.php.
 */
class OdsignPlatform
{
    public const SETTING_KEY = 'odsign.oauth';

    /** Escopos pedidos ao ODSign (todos os que o módulo usa). */
    public const SCOPES = ['account:read', 'envelopes:read', 'envelopes:write', 'documents:read'];

    public function __construct(private SettingsService $settings) {}

    /** Authorized redirect URI cadastrado no ODSign: `<APP_URL>/api/v1/odsign/oauth/callback`. */
    public static function redirectUri(): string
    {
        return rtrim((string) config('orvya.app_url'), '/').'/api/v1/odsign/oauth/callback';
    }

    /** URL de eventos do aplicativo cadastrada no ODSign. */
    public static function eventsUrl(): string
    {
        return rtrim((string) config('orvya.app_url'), '/').'/api/v1/webhooks/odsign';
    }

    /** `iss` esperado na volta da autorização (RFC 9207): o endereço do app do ODSign. */
    public static function issuer(): string
    {
        return rtrim((string) config('orvya.odsign.app_url'), '/');
    }

    public static function url(string $key): string
    {
        return self::issuer().(string) config("orvya.odsign.{$key}_path");
    }

    public static function fromEnv(): bool
    {
        return (bool) (config('orvya.odsign.oauth.client_id') && config('orvya.odsign.oauth.client_secret'));
    }

    /** @return array<string, mixed> */
    public function stored(): array
    {
        $value = $this->settings->get(self::SETTING_KEY, []);

        return is_array($value) ? $value : [];
    }

    /**
     * Credenciais ativas, ou null sem aplicativo configurado (o botão Conectar fica indisponível).
     *
     * @return array{clientId: string, clientSecret: string, eventsSecret: ?string, source: string}|null
     */
    public function credentials(): ?array
    {
        if (self::fromEnv()) {
            return ['clientId' => (string) config('orvya.odsign.oauth.client_id'), 'clientSecret' => (string) config('orvya.odsign.oauth.client_secret'), 'eventsSecret' => config('orvya.odsign.oauth.events_secret') ?: null, 'source' => 'env'];
        }
        $s = $this->stored();
        if (empty($s['enabled']) || empty($s['clientId']) || empty($s['clientSecretEnc'])) {
            return null;
        }
        try {
            return [
                'clientId' => (string) $s['clientId'],
                'clientSecret' => Crypto::decrypt($s['clientSecretEnc']),
                'eventsSecret' => ! empty($s['eventsSecretEnc']) ? Crypto::decrypt($s['eventsSecretEnc']) : (config('orvya.odsign.oauth.events_secret') ?: null),
                'source' => 'db',
            ];
        } catch (Throwable) {
            Log::warning('[ODSign] Segredo do aplicativo não pôde ser decifrado (ENCRYPTION_KEY trocada?).');

            return null;
        }
    }

    public function configured(): bool
    {
        return $this->credentials() !== null;
    }

    /** Segredo dos eventos do aplicativo (assinatura do X-Signature). */
    public function eventsSecret(): ?string
    {
        if (config('orvya.odsign.oauth.events_secret')) {
            return (string) config('orvya.odsign.oauth.events_secret');
        }

        return $this->credentials()['eventsSecret'] ?? null;
    }

    // ------------------------------------------------------------------ Super Admin › Integrações › ODSign

    /** Situação para o Super Admin: credenciais (sem os segredos), endereços para cadastrar no ODSign e os eventos. */
    public function view(): array
    {
        $s = $this->stored();
        $fromEnv = self::fromEnv();
        $eventsEnv = (bool) config('orvya.odsign.oauth.events_secret');
        $lastEnvelopeEvent = WebhookEvent::admin()->where('provider', OdsignWebhooksService::PROVIDER)->max('receivedAt');
        $lastAny = OdsignConnection::admin()->max('lastWebhookAt');
        $last = collect([$lastEnvelopeEvent, $lastAny])->filter()->map(fn ($d) => Carbon::parse($d))->sortDesc()->first();

        return [
            'source' => $fromEnv ? 'env' : (! empty($s['clientId']) ? 'db' : null),
            'enabled' => $fromEnv || ! empty($s['enabled']),
            'active' => $this->configured(),
            'clientId' => $fromEnv ? config('orvya.odsign.oauth.client_id') : ($s['clientId'] ?? null),
            'secretMasked' => $fromEnv ? 'Definido por variável de ambiente' : (! empty($s['clientSecretEnc']) ? '••••'.($s['secretLast4'] ?? '') : null),
            'eventsSecretMasked' => $eventsEnv ? 'Definido por variável de ambiente' : (! empty($s['eventsSecretEnc']) ? '••••'.($s['eventsLast4'] ?? '') : null),
            'redirectUri' => self::redirectUri(),
            'eventsUrl' => self::eventsUrl(),
            'odsignUrl' => self::issuer(),
            'scopes' => self::SCOPES,
            'lastTest' => $this->settings->get(self::SETTING_KEY.'.lastTest'),
            'events' => [
                'lastReceivedAt' => $last?->toIso8601String(),
                'failed24h' => WebhookEvent::admin()->where('provider', OdsignWebhooksService::PROVIDER)->where('status', 'FAILED')->where('receivedAt', '>=', Carbon::now()->subDay())->count(),
            ],
            'connections' => [
                'active' => OdsignConnection::admin()->whereIn('status', OdsignConnectionService::LIVE)->whereNotNull('refreshTokenEnc')->count(),
                'reconnect' => OdsignConnection::admin()->whereIn('status', ['RECONNECT_REQUIRED', 'REVOKED'])->count(),
            ],
        ];
    }

    /**
     * Salva as credenciais (segredos cifrados; vazios mantêm os salvos). Com um segredo novo e ligado, confere no ODSign
     * antes de gravar.
     *
     * @param  array{enabled: bool, clientId: string, clientSecret?: ?string, eventsSecret?: ?string}  $input
     */
    public function save(array $input): array
    {
        if (self::fromEnv()) {
            throw Errors::conflict('SETTING_FROM_ENV', 'O aplicativo do ODSign está definido por variável de ambiente.');
        }
        app(RateLimitService::class)->hit('sa:sensitive:'.Ctx::get()->userId, 10, 600);
        $cur = $this->stored();
        $secret = Js::trim((string) ($input['clientSecret'] ?? '')) ?: null;
        $events = Js::trim((string) ($input['eventsSecret'] ?? '')) ?: null;
        if (! $secret && empty($cur['clientSecretEnc'])) {
            throw Errors::field('clientSecret', 'Informe o Client Secret.');
        }
        if ($secret && $input['enabled']) {
            $t = $this->testCredentials(['clientId' => $input['clientId'], 'clientSecret' => $secret]);
            if (! $t['ok'] && ($t['code'] ?? null) === 'ODSIGN_INVALID_CLIENT') {
                throw Errors::field('clientSecret', $t['error']);
            }
        }
        $value = [
            'enabled' => (bool) $input['enabled'],
            'clientId' => $input['clientId'],
            'clientSecretEnc' => $secret ? Crypto::encrypt($secret) : ($cur['clientSecretEnc'] ?? null),
            'secretLast4' => $secret ? substr($secret, -4) : ($cur['secretLast4'] ?? null),
            'eventsSecretEnc' => $events ? Crypto::encrypt($events) : ($cur['eventsSecretEnc'] ?? null),
            'eventsLast4' => $events ? substr($events, -4) : ($cur['eventsLast4'] ?? null),
        ];
        $this->settings->set(self::SETTING_KEY, $value, Ctx::get()->userId);
        app(AuditService::class)->log(['action' => 'integration.update', 'entity' => 'GlobalSetting', 'entityId' => self::SETTING_KEY, 'tenantId' => null,
            'before' => ['enabled' => $cur['enabled'] ?? false, 'clientId' => $cur['clientId'] ?? null],
            'after' => ['enabled' => $value['enabled'], 'clientId' => $value['clientId']] + ($secret ? ['clientSecret' => '[REDACTED]'] : []) + ($events ? ['eventsSecret' => '[REDACTED]'] : [])]);

        return $this->view();
    }

    public function remove(): array
    {
        if (self::fromEnv()) {
            throw Errors::conflict('SETTING_FROM_ENV', 'O aplicativo do ODSign está definido por variável de ambiente.');
        }
        $cur = $this->stored();
        GlobalSetting::admin()->where('key', self::SETTING_KEY.'.lastTest')->delete();
        $this->settings->set(self::SETTING_KEY, new \stdClass, Ctx::get()->userId);
        app(AuditService::class)->log(['action' => 'integration.update', 'entity' => 'GlobalSetting', 'entityId' => self::SETTING_KEY, 'tenantId' => null, 'before' => ['enabled' => $cur['enabled'] ?? false, 'clientId' => $cur['clientId'] ?? null], 'after' => ['enabled' => false]]);

        return $this->view();
    }

    /** Liga ou desliga o "Conectar com ODSign" sem apagar as credenciais (as conexões existentes param de renovar). */
    public function setEnabled(bool $enabled): array
    {
        if (self::fromEnv()) {
            throw Errors::conflict('SETTING_FROM_ENV', 'O aplicativo do ODSign está definido por variável de ambiente.');
        }
        $cur = $this->stored();
        if ($enabled && (empty($cur['clientId']) || empty($cur['clientSecretEnc']))) {
            throw Errors::rule('ODSIGN_NOT_CONFIGURED', 'Informe o Client ID e o Client Secret antes de ligar a conexão com o ODSign.');
        }
        $this->settings->set(self::SETTING_KEY, array_merge($cur, ['enabled' => $enabled]), Ctx::get()->userId);
        app(AuditService::class)->log(['action' => 'integration.toggle', 'entity' => 'GlobalSetting', 'entityId' => self::SETTING_KEY, 'tenantId' => null, 'before' => ['enabled' => (bool) ($cur['enabled'] ?? false)], 'after' => ['enabled' => $enabled]]);

        return $this->view();
    }

    /** Testa as credenciais ativas (ou as salvas, desligadas) e guarda o resultado. */
    public function test(): array
    {
        $creds = $this->credentials();
        $s = $this->stored();
        if (! $creds && ! empty($s['clientId']) && ! empty($s['clientSecretEnc'])) {
            try {
                $creds = ['clientId' => $s['clientId'], 'clientSecret' => Crypto::decrypt($s['clientSecretEnc'])];
            } catch (Throwable) {
                return ['ok' => false, 'error' => 'Não foi possível decifrar o Client Secret salvo. Informe-o novamente.', 'code' => 'ODSIGN_SECRET_UNREADABLE'];
            }
        }
        if (! $creds) {
            return ['ok' => false, 'error' => 'Aplicativo do ODSign não configurado.', 'code' => 'ODSIGN_NOT_CONFIGURED'];
        }
        $r = $this->testCredentials($creds);
        $this->settings->set(self::SETTING_KEY.'.lastTest', ['ok' => $r['ok'], 'at' => Carbon::now()->toIso8601String()] + ($r['ok'] ? [] : ['error' => $r['error'] ?? null]));

        return $r;
    }

    /**
     * Troca um código inválido no /oauth/token do ODSign: `invalid_grant` = credenciais aceitas; `invalid_client` =
     * recusadas (o ODSign autentica o aplicativo antes de olhar o código).
     *
     * @param  array{clientId: string, clientSecret: string}  $creds
     * @return array{ok: bool, error?: string, code?: string}
     */
    public function testCredentials(array $creds): array
    {
        try {
            $r = Http::asForm()->acceptJson()->withBasicAuth(rawurlencode($creds['clientId']), rawurlencode($creds['clientSecret']))->connectTimeout(10)->timeout(15)
                ->post(self::url('token'), ['grant_type' => 'authorization_code', 'code' => 'orvya-teste-de-credenciais', 'redirect_uri' => self::redirectUri(), 'code_verifier' => str_repeat('t', 43)]);
            $error = (string) ($r->json('error') ?? '');
            if ($r->status() === 400 && $error === 'invalid_grant') {
                return ['ok' => true];
            }
            if ($r->status() === 401 || $error === 'invalid_client') {
                return ['ok' => false, 'error' => 'Client ID ou Client Secret incorretos (ou o aplicativo está desativado no ODSign).', 'code' => 'ODSIGN_INVALID_CLIENT'];
            }

            return ['ok' => false, 'error' => 'Resposta inesperada do ODSign.', 'code' => 'ODSIGN_ERROR'];
        } catch (Throwable) {
            return ['ok' => false, 'error' => 'Não foi possível falar com o ODSign. Tente novamente em alguns minutos.', 'code' => 'ODSIGN_NETWORK'];
        }
    }
}
