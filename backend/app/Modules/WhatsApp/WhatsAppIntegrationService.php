<?php

namespace App\Modules\WhatsApp;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Services\RateLimitService;
use App\Core\Services\SettingsService;
use App\Core\Support\Crypto;
use App\Models\WhatsAppTemplate;
use Throwable;

/**
 * Super Admin › Integrações › WhatsApp: conexão com a Cloud API da Meta do mesmo jeito do ODSign (token permanente de
 * usuário do sistema, WABA, número, app e segredo do app, token de verificação gerado pelo Orvya e versão da Graph API),
 * no padrão das integrações Anthropic e SMS+ (GlobalSetting, `*Enc` e `*Last4`, `.env` valendo mais), e o painel do
 * WhatsApp (Visão geral: primeiros passos, números, conta e webhook).
 */
class WhatsAppIntegrationService
{
    /** Permissões que o token precisa ter (debug_token). */
    public const SCOPES = ['whatsapp_business_management', 'whatsapp_business_messaging'];

    /** Onde configurar o webhook: desvio só no número, desvio na conta (WABA) ou o endereço do próprio app. */
    public const WEBHOOK_MODES = ['phone', 'waba', 'app'];

    public function __construct(
        private WhatsAppSettings $settings,
        private WhatsAppTemplatesService $templates,
        private SettingsService $globals,
        private AuditService $audit,
        private RateLimitService $rate,
    ) {}

    private static function mask(?string $last4): ?string
    {
        return $last4 ? '••••'.$last4 : null;
    }

    /**
     * Falta registrar o número na Cloud API (POST /{número}/register com o PIN): verificado, mas sem o registro a Meta
     * não entrega ao Orvya as mensagens enviadas para ele nem aceita os envios (situação PENDING, erro 141000 na saúde).
     * A Meta só informa `platform_type` CLOUD_API depois do registro; sem o campo, vale a situação. Banido, excluído ou
     * migrado para outra conta não se resolve registrando.
     *
     * @param  array<string, mixed>  $n  número como a Meta devolve
     */
    public static function needsRegistration(array $n): bool
    {
        $status = $n['status'] ?? null;
        if (in_array($status, ['BANNED', 'DELETED', 'MIGRATED'], true)) {
            return false;
        }

        return is_string($n['platform_type'] ?? null) ? $n['platform_type'] !== 'CLOUD_API' : $status !== 'CONNECTED';
    }

    /** @return array<string, mixed> configuração para a aba Conexão (segredos só mascarados) */
    public function get(): array
    {
        $s = $this->settings->stored();
        $sources = $this->settings->sources();
        $fields = [];
        foreach (WhatsAppSettings::FIELDS as $field => [, $env, $secret]) {
            $source = $sources[$field];
            $fields[$field] = ['source' => $source, 'env' => $env] + ($secret
                ? ['masked' => $source === 'env' ? 'Definido no servidor' : self::mask($s[$field.'Last4'] ?? null)]
                : ['value' => $this->settings->value($field)]);
        }

        return [
            'enabled' => $this->settings->enabled(),
            'configured' => $this->settings->configured(),
            'ready' => $this->settings->ready(),
            'apiVersion' => $this->settings->apiVersion(),
            'defaultVersion' => MetaClient::DEFAULT_VERSION,
            'fields' => $fields,
            'appReady' => (bool) ($this->settings->value('appId') && $this->settings->appSecret()),
            'webhookUrl' => WhatsAppSettings::webhookUrl(),
            'lastTest' => $this->globals->get(WhatsAppSettings::LAST_TEST),
        ];
    }

    /**
     * Salva os campos informados (os vazios mantêm o atual). Campo definido no servidor não pode ser salvo por cima.
     * O token de verificação do webhook é gerado aqui na primeira vez.
     *
     * @param  array<string, string|null>  $input
     */
    public function save(array $input): array
    {
        $this->rate->hit('sa:sensitive:'.Ctx::userId(), 10, 600);
        $cur = $this->settings->stored();
        $value = $cur;
        $changed = [];
        foreach (['token', 'wabaId', 'phoneNumberId', 'appId', 'appSecret', 'apiVersion'] as $field) {
            $v = isset($input[$field]) ? trim((string) $input[$field]) : '';
            if ($v === '') {
                continue;
            }
            if (WhatsAppSettings::env($field) !== null) {
                throw Errors::conflict('SETTING_FROM_ENV', 'Este campo está definido no servidor ('.WhatsAppSettings::FIELDS[$field][1].').');
            }
            if (WhatsAppSettings::FIELDS[$field][2]) {
                $value[$field.'Enc'] = Crypto::encrypt($v);
                $value[$field.'Last4'] = mb_substr($v, -4);
            } else {
                $value[$field] = $v;
            }
            $changed[] = $field;
        }
        if (! $this->settings->verifyToken()) {
            $token = Crypto::token(24);
            $value['verifyTokenEnc'] = Crypto::encrypt($token);
            $value['verifyTokenLast4'] = mb_substr($token, -4);
        }
        $value['enabled'] = (bool) ($cur['enabled'] ?? true);
        $this->settings->store($value, Ctx::userId());
        if (array_intersect($changed, ['token', 'wabaId', 'phoneNumberId', 'appId', 'appSecret', 'apiVersion'])) {
            // O teste anterior não vale para a nova configuração.
            $this->globals->remove(WhatsAppSettings::LAST_TEST);
        }
        $after = [];
        foreach ($changed as $field) {
            $after[$field] = WhatsAppSettings::FIELDS[$field][2] ? '[REDACTED]' : $value[$field];
        }
        $this->audit->log(['action' => 'integration.update', 'entity' => 'GlobalSetting', 'entityId' => WhatsAppSettings::SETTING, 'tenantId' => null,
            'before' => array_intersect_key($cur, ['wabaId' => 1, 'phoneNumberId' => 1, 'appId' => 1, 'apiVersion' => 1, 'enabled' => 1]), 'after' => $after ?: ['verifyToken' => '[REDACTED]']]);

        return $this->get();
    }

    /** Remove as credenciais salvas no painel (as do servidor continuam valendo). */
    public function remove(): array
    {
        $sources = $this->settings->sources();
        if (! in_array('db', $sources, true)) {
            throw Errors::conflict('SETTING_FROM_ENV', 'Não há credenciais salvas no painel: as do WhatsApp estão definidas no servidor.');
        }
        $cur = $this->settings->stored();
        $this->settings->store(['enabled' => (bool) ($cur['enabled'] ?? true)], Ctx::userId());
        $this->globals->remove(WhatsAppSettings::LAST_TEST);
        $this->audit->log(['action' => 'integration.update', 'entity' => 'GlobalSetting', 'entityId' => WhatsAppSettings::SETTING, 'tenantId' => null, 'before' => ['credentials' => true], 'after' => ['credentials' => false]]);

        return $this->get();
    }

    /** Liga ou desliga sem apagar nada. Desligado, nada sai pelo WhatsApp; o webhook continua recebendo. */
    public function setEnabled(bool $enabled): array
    {
        $cur = $this->settings->stored();
        $this->settings->store(array_merge($cur, ['enabled' => $enabled]), Ctx::userId());
        $this->audit->log(['action' => 'integration.toggle', 'entity' => 'GlobalSetting', 'entityId' => WhatsAppSettings::SETTING, 'tenantId' => null, 'before' => ['enabled' => (bool) ($cur['enabled'] ?? true)], 'after' => ['enabled' => $enabled]]);

        return $this->get();
    }

    /** Token de verificação para colar no App Dashboard (configuração manual do webhook). Não aparece na tela. */
    public function revealVerifyToken(): array
    {
        $this->rate->hit('sa:sensitive:'.Ctx::userId(), 10, 600);
        $token = $this->settings->verifyToken() ?? throw Errors::rule('WHATSAPP_NOT_CONFIGURED', 'Salve as credenciais para gerar o token de verificação.');
        $this->audit->log(['action' => 'integration.secret.copy', 'entity' => 'GlobalSetting', 'entityId' => WhatsAppSettings::SETTING, 'tenantId' => null, 'after' => ['campo' => 'token de verificação do webhook']]);

        return ['verifyToken' => $token];
    }

    /**
     * Testar conexão: conta, números, token (debug_token), inscrição do app e, na primeira vez, os modelos. Grava o
     * resultado e o retrato da conta (mesmo com a integração desligada).
     *
     * @return array{ok: bool, error?: string, detail?: string}
     */
    public function test(): array
    {
        $this->rate->hit('sa:integration-test:'.Ctx::userId(), 20, 600);
        $client = $this->settings->client();
        if (! $client->configured()) {
            return ['ok' => false, 'error' => 'Informe o token, o ID da conta WhatsApp Business e o ID do número antes de testar.'];
        }
        try {
            $snapshot = $this->refreshSnapshot($client);
            if ($snapshot['error']) {
                throw new MetaApiException((string) $snapshot['error']);
            }
            $number = $this->settings->number($client->phoneNumberId());
            if (! $number) {
                throw new MetaApiException('O ID do número não pertence a esta conta WhatsApp Business. Escolha um dos números em Visão geral › Números da conta.');
            }
            $token = is_array($snapshot['token'] ?? null) ? $snapshot['token'] : null;
            if ($token && empty($token['error'])) {
                if (! ($token['valid'] ?? false)) {
                    throw new MetaApiException('Token inválido ou revogado (debug_token). Gere um novo token do usuário do sistema.');
                }
                if ($missing = array_diff(self::SCOPES, (array) ($token['scopes'] ?? []))) {
                    throw new MetaApiException('O token não tem as permissões '.implode(' e ', $missing).'.');
                }
            }
            if (! WhatsAppTemplate::admin()->exists()) {
                try {
                    $this->templates->sync($client);
                } catch (Throwable) {
                    // sem permissão de leitura dos modelos: o teste da conexão continua valendo
                }
            }
            $status = is_string($number['status'] ?? null) ? $number['status'] : '';
            $detail = 'Conectado: '.(is_string($snapshot['waba']['name'] ?? null) ? $snapshot['waba']['name'] : 'conta WhatsApp Business').' · '
                .trim(((string) ($number['verified_name'] ?? '')).' '.((string) ($number['display_phone_number'] ?? '')))
                .match (true) {
                    // As credenciais valem; sem o registro, nada chega ao Atendimento.
                    self::needsRegistration($number) => '. Falta registrar o número na Cloud API (Visão geral › Registrar): sem isso, as mensagens não chegam ao Atendimento',
                    $status !== '' && $status !== 'CONNECTED' => " (situação do número: {$status})",
                    default => '',
                }.'.';
            $result = ['ok' => true, 'detail' => $detail];
        } catch (MetaApiException $e) {
            $result = ['ok' => false, 'error' => $client->hide($e->getMessage())];
        }
        $this->globals->set(WhatsAppSettings::LAST_TEST, ['ok' => $result['ok'], 'at' => WhatsAppSettings::now()] + ($result['ok'] ? ['detail' => $result['detail']] : ['error' => $result['error']]));

        return $result;
    }

    /**
     * Lê conta, token, números e inscrição do app e guarda o retrato para as telas.
     *
     * @return array<string, mixed>
     */
    public function refreshSnapshot(?MetaClient $client = null): array
    {
        $client ??= $this->settings->client();
        $previous = $this->settings->snapshot();
        $snapshot = ['fetchedAt' => WhatsAppSettings::now(), 'error' => null, 'waba' => null, 'numbers' => [], 'subscribed' => null, 'subscribedApps' => [], 'token' => null, 'events' => [], 'stale' => false, 'templatesSyncedAt' => $previous['templatesSyncedAt'] ?? null];
        try {
            $snapshot['waba'] = $client->account();
            try {
                $snapshot['token'] = $client->debugToken();
            } catch (MetaApiException $e) {
                $snapshot['token'] = ['valid' => false, 'error' => $client->hide($e->getMessage())];
            }
            $snapshot['numbers'] = $client->phoneNumbers();
            try {
                $apps = $client->subscribedApps();
                $snapshot['subscribed'] = count($apps) > 0;
                $snapshot['subscribedApps'] = array_map(static fn ($a) => array_filter([
                    'name' => $a['whatsapp_business_api_data']['name'] ?? null,
                    'id' => $a['whatsapp_business_api_data']['id'] ?? null,
                    'overrideCallbackUri' => $a['override_callback_uri'] ?? null,
                ], static fn ($v) => is_scalar($v)), $apps);
            } catch (MetaApiException) {
                $snapshot['subscribed'] = null; // sem permissão para ler: não é erro da conexão
            }
        } catch (MetaApiException $e) {
            $snapshot['error'] = $client->hide($e->getMessage());
        }
        $this->settings->saveSnapshot($snapshot);

        return $snapshot;
    }

    /** @return array<string, mixed> painel do WhatsApp (Visão geral) */
    public function overview(): array
    {
        $snapshot = $this->settings->snapshot();
        $using = $this->settings->value('phoneNumberId');
        $webhook = $this->settings->webhookState();
        $url = WhatsAppSettings::webhookUrl();
        $numbers = array_map(static fn (array $n) => [
            'id' => (string) ($n['id'] ?? ''),
            'displayPhoneNumber' => $n['display_phone_number'] ?? null,
            'verifiedName' => $n['verified_name'] ?? null,
            'qualityRating' => $n['quality_rating'] ?? null,
            'nameStatus' => $n['name_status'] ?? null,
            'status' => $n['status'] ?? null,
            'codeVerificationStatus' => $n['code_verification_status'] ?? null,
            'messagingLimit' => $n['whatsapp_business_manager_messaging_limit'] ?? $n['messaging_limit_tier'] ?? null,
            'accountMode' => $n['account_mode'] ?? null,
            'healthStatus' => is_array($n['health_status'] ?? null) ? ($n['health_status']['can_send_message'] ?? null) : null,
            'webhookOverride' => is_array($n['webhook_configuration'] ?? null) ? ($n['webhook_configuration']['phone_number'] ?? $n['webhook_configuration']['override_callback_uri'] ?? null) : null,
            'needsRegistration' => self::needsRegistration($n),
            'inUse' => (string) ($n['id'] ?? '') === (string) $using,
        ], array_values(array_filter((array) ($snapshot['numbers'] ?? []), 'is_array')));
        $waba = is_array($snapshot['waba'] ?? null) ? $snapshot['waba'] : null;
        $verification = $waba['business_verification_status'] ?? null;
        $override = collect((array) ($snapshot['subscribedApps'] ?? []))->pluck('overrideCallbackUri')->filter()->first();
        $phoneOverride = collect($numbers)->firstWhere('inUse', true)['webhookOverride'] ?? null;
        $templates = WhatsAppTemplate::admin()->where('status', '!=', 'DELETED')->get(['status', 'category']);

        return [
            'configured' => $this->settings->configured(),
            'enabled' => $this->settings->enabled(),
            'appReady' => (bool) ($this->settings->value('appId') && $this->settings->appSecret()),
            'apiVersion' => $this->settings->apiVersion(),
            'snapshot' => [
                'fetchedAt' => $snapshot['fetchedAt'] ?? null,
                'error' => $snapshot['error'] ?? null,
                'stale' => (bool) ($snapshot['stale'] ?? false),
                'events' => array_map(static fn ($e) => ['at' => $e['at'] ?? null], (array) ($snapshot['events'] ?? [])),
                'templatesSyncedAt' => $snapshot['templatesSyncedAt'] ?? null,
            ],
            'account' => $waba ? [
                'id' => $waba['id'] ?? null,
                'name' => $waba['name'] ?? null,
                'reviewStatus' => $waba['account_review_status'] ?? null,
                'businessVerification' => $verification,
                'health' => is_array($waba['health_status'] ?? null) ? ($waba['health_status']['can_send_message'] ?? null) : null,
                'messagingLimit' => $waba['whatsapp_business_manager_messaging_limit'] ?? null,
                'currency' => $waba['currency'] ?? null,
            ] : null,
            // Verificação da empresa pendente: o portfólio fica limitado a 250 pessoas por dia.
            'verificationPending' => $waba !== null && $verification !== null && strtolower((string) $verification) !== 'verified',
            'token' => is_array($snapshot['token'] ?? null) ? [
                'valid' => (bool) ($snapshot['token']['valid'] ?? false),
                'expiresAt' => $snapshot['token']['expiresAt'] ?? null,
                'scopesMissing' => isset($snapshot['token']['scopes']) ? array_values(array_diff(self::SCOPES, (array) $snapshot['token']['scopes'])) : [],
                'error' => $snapshot['token']['error'] ?? null,
            ] : null,
            'numbers' => $numbers,
            'webhook' => [
                'url' => $url,
                'verifyTokenMasked' => $this->settings->sources()['verifyToken'] === 'env' ? 'Definido no servidor' : self::mask($this->settings->stored()['verifyTokenLast4'] ?? null),
                'subscribed' => $snapshot['subscribed'] ?? null,
                'wabaOverride' => $override,
                'phoneOverride' => $phoneOverride,
                'pointsHere' => $override === $url || $phoneOverride === $url,
                'lastAt' => $webhook['lastAt'],
                'lastField' => $webhook['lastField'],
                'failures' => array_slice($webhook['failures'], 0, 10),
                'fields' => MetaClient::WEBHOOK_FIELDS,
                'modes' => self::WEBHOOK_MODES,
            ],
            'templates' => ['approved' => $templates->where('status', 'APPROVED')->count(), 'pending' => $templates->where('status', 'PENDING')->count(), 'total' => $templates->count()],
            'steps' => [
                'credentials' => $this->settings->configured(),
                'tested' => (bool) (($this->globals->get(WhatsAppSettings::LAST_TEST)['ok'] ?? false)),
                'connected' => collect($numbers)->contains(static fn ($n) => $n['inUse'] && $n['status'] === 'CONNECTED' && ! $n['needsRegistration']),
                'webhook' => $webhook['lastAt'] !== null,
                'templates' => $templates->where('status', 'APPROVED')->where('category', 'UTILITY')->count() > 0,
            ],
        ];
    }

    /** Atualizar: modelos, números e situação da conta (também sem webhook). */
    public function refresh(): array
    {
        $this->rate->hit('sa:integration-test:'.Ctx::userId(), 20, 600);
        $client = $this->settings->client();
        if (! $client->configured()) {
            throw Errors::rule('WHATSAPP_NOT_CONFIGURED', 'Informe o token, o ID da conta WhatsApp Business e o ID do número em Conexão.');
        }
        $this->refreshSnapshot($client);
        try {
            $this->templates->sync($client);
        } catch (MetaApiException $e) {
            throw Errors::rule('WHATSAPP_META_ERROR', $e->getMessage());
        }

        return $this->overview();
    }

    /**
     * Webhook automático. `phone`: desvio do endereço só no número que envia (WABA compartilhada); `waba`: desvio na
     * conta, sem mexer no endereço do app (app compartilhado); `app`: endereço do próprio app (App Dashboard), que muda
     * o endereço de todas as contas do app. Em todos, o app fica inscrito na conta.
     */
    public function configureWebhook(string $mode): array
    {
        $this->rate->hit('sa:sensitive:'.Ctx::userId(), 10, 600);
        $client = $this->settings->client();
        $verify = $this->settings->verifyToken();
        if (! $client->configured() || ! $verify) {
            throw Errors::rule('WHATSAPP_NOT_CONFIGURED', 'Salve as credenciais (token, conta e número) antes de configurar o webhook.');
        }
        $url = WhatsAppSettings::webhookUrl();
        try {
            $client->subscribeApp();
            match ($mode) {
                'phone' => $client->overridePhoneWebhook((string) $client->phoneNumberId(), $url, $verify),
                'waba' => $client->overrideWabaWebhook($url, $verify),
                default => $client->subscribeAppWebhook($url, $verify),
            };
        } catch (MetaApiException $e) {
            throw Errors::rule('WHATSAPP_META_ERROR', $e->getMessage());
        }
        $this->audit->log(['action' => 'whatsapp.webhook.configure', 'entity' => 'GlobalSetting', 'entityId' => WhatsAppSettings::SETTING, 'tenantId' => null, 'after' => ['modo' => $mode, 'endereco' => $url]]);
        $this->refreshSnapshot($client);

        return $this->overview();
    }

    /** "Usar este": o número que envia as mensagens. */
    public function useNumber(string $id): array
    {
        if (! $this->settings->number($id)) {
            throw Errors::notFound('Número não encontrado na conta. Clique em Atualizar.');
        }
        if (WhatsAppSettings::env('phoneNumberId') !== null) {
            throw Errors::conflict('SETTING_FROM_ENV', 'O número que envia está definido no servidor (WHATSAPP_PHONE_NUMBER_ID).');
        }
        $cur = $this->settings->stored();
        $this->settings->store(array_merge($cur, ['phoneNumberId' => $id]), Ctx::userId());
        $this->globals->remove(WhatsAppSettings::LAST_TEST);
        $this->audit->log(['action' => 'integration.update', 'entity' => 'GlobalSetting', 'entityId' => WhatsAppSettings::SETTING, 'tenantId' => null, 'before' => ['phoneNumberId' => $cur['phoneNumberId'] ?? null], 'after' => ['phoneNumberId' => $id]]);

        return $this->overview();
    }

    /** Registra o número na Cloud API com o PIN de 6 dígitos da confirmação em duas etapas. */
    public function registerNumber(string $id, string $pin): array
    {
        $this->rate->hit('sa:sensitive:'.Ctx::userId(), 10, 600);
        if (! $this->settings->number($id)) {
            throw Errors::notFound('Número não encontrado na conta. Clique em Atualizar.');
        }
        try {
            $this->settings->client()->registerNumber($id, $pin);
        } catch (MetaApiException $e) {
            throw Errors::field('pin', $e->getMessage());
        }
        $this->audit->log(['action' => 'whatsapp.number.register', 'entity' => 'GlobalSetting', 'entityId' => WhatsAppSettings::SETTING, 'tenantId' => null, 'after' => ['numero' => $id]]);
        $this->refreshSnapshot();

        return $this->overview();
    }
}
