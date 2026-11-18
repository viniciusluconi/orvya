<?php

namespace App\Modules\Superadmin;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Jobs\JobsService;
use App\Core\Services\AuditService;
use App\Core\Services\FeatureAccess;
use App\Core\Services\GoogleOidcService;
use App\Core\Services\MailService;
use App\Core\Services\MailTemplates;
use App\Core\Services\RateLimitService;
use App\Core\Services\SettingsService;
use App\Core\Services\SmsMaisService;
use App\Core\Services\StorageService;
use App\Core\Shared\Permissions;
use App\Core\Support\Crypto;
use App\Core\Support\Js;
use App\Core\Support\Network;
use App\Core\Support\Pagination;
use App\Core\Validation\Schema;
use App\Core\Validation\Z;
use App\Models\FeatureFlag;
use App\Models\FinancialAccount;
use App\Models\GlobalSetting;
use App\Models\Plan;
use App\Models\Tenant;
use App\Models\User;
use App\Models\WebhookEvent;
use App\Modules\Asaas\AsaasClient;
use App\Modules\Asaas\AsaasService;
use App\Modules\Charges\ChargeProviderRegistry;
use App\Modules\Odsign\OdsignPlatform;
use App\Modules\Plans\CommercialOffer;
use App\Modules\Subscription\BillingUtil;
use App\Modules\Subscription\TenantLifecycleService;
use App\Modules\Support\SupportSettings;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Throwable;

/** Configurações globais, integrações e feature flags do Super Admin. */
class PlatformConfigService
{
    public const STORAGE_COPY_KEY = 'storage.s3.copy';

    public const STORAGE_COPY_JOB = 'storage.copy';

    public function __construct(
        private SettingsService $settings,
        private AuditService $audit,
        private MailService $mail,
        private StorageService $storage,
        private GoogleOidcService $google,
        private SmsMaisService $sms,
        private JobsService $jobs,
        private TenantLifecycleService $lifecycle,
        private RateLimitService $rate,
    ) {}

    private function asaas(): AsaasService
    {
        return app(AsaasService::class);
    }

    private static function nowIso(): string
    {
        return Carbon::now()->utc()->format('Y-m-d\TH:i:s.v\Z');
    }

    private static function url(): Schema
    {
        return Z::string()->trim()->url('URL inválida.');
    }

    private static function blank(): Schema
    {
        return Z::literal('')->transform(static fn () => null);
    }

    private static function optUrl(): Schema
    {
        return self::url()->optional()->nullable()->or(self::blank());
    }

    private static function cidr(): Schema
    {
        return Z::string()->refine(static fn ($v) => preg_match('/^(\d{1,3}\.){3}\d{1,3}(\/\d{1,2})?$/D', $v) === 1 || preg_match('/^[0-9a-f:]+(\/\d{1,3})?$/iD', $v) === 1, 'CIDR inválido.');
    }

    /** @return array<string, array{schema: Schema, defaults: array<string, mixed>}> */
    private static function settingDefs(): array
    {
        return [
            'app.general' => ['schema' => Z::object(['platformName' => Z::string()->trim()->min(1)->max(60), 'appUrl' => self::url(), 'supportEmail' => Z::string()->email('E-mail inválido.')->optional()->nullable()->or(self::blank()), 'helpCenterUrl' => self::optUrl(), 'timezone' => Z::string()->default('America/Sao_Paulo')]), 'defaults' => ['platformName' => 'Orvya', 'supportEmail' => null, 'helpCenterUrl' => null, 'timezone' => 'America/Sao_Paulo']],
            'signup' => ['schema' => Z::object(['enabled' => Z::boolean(), 'trialPlanCode' => Z::string()->min(1), 'trialDays' => Z::coerceNumber()->int()->min(1)->max(365)->optional(), 'trialEnabled' => Z::boolean()->optional(), 'trialFallbackPlanCode' => Z::string()->nullable()->optional()]), 'defaults' => ['enabled' => false, 'trialPlanCode' => CommercialOffer::DEFAULT_TRIAL_PLAN_CODE, 'trialDays' => 10]],
            'support.links' => ['schema' => Z::object(['helpCenter' => self::optUrl(), 'suggestions' => self::optUrl(), 'videos' => Z::array(Z::object(['title' => Z::string()->trim()->min(1), 'url' => self::url()]))->default([])])->passthrough(), 'defaults' => ['helpCenter' => null, 'suggestions' => null, 'videos' => []]],
            'billing.general' => ['schema' => Z::object(['firstDueDays' => Z::coerceNumber()->int()->min(0)->max(30), 'minProrationValue' => Z::coerceNumber()->min(0), 'trialFallbackPlanCode' => Z::string()->nullable()->optional(), 'sendInvoiceEmails' => Z::boolean(), 'asaasNotifyPayer' => Z::boolean(), 'fine' => Z::coerceNumber()->min(0)->max(10), 'interest' => Z::coerceNumber()->min(0)->max(10)])->passthrough(), 'defaults' => ['firstDueDays' => 1, 'minProrationValue' => 5, 'trialFallbackPlanCode' => null, 'sendInvoiceEmails' => true, 'asaasNotifyPayer' => false, 'fine' => 2, 'interest' => 1]],
            'billing.webhookIps' => ['schema' => Z::object(['asaas' => Z::array(self::cidr())->max(100)->default([]), 'efi' => Z::array(self::cidr())->max(100)->default([])]), 'defaults' => ['asaas' => [], 'efi' => []]],
            'billing.reconcile' => ['schema' => Z::object(['autoFix' => Z::boolean()]), 'defaults' => ['autoFix' => true]],
            'security' => ['schema' => Z::object(['impersonationMaxMinutes' => Z::coerceNumber()->int()->min(15)->max(240), 'superadminIpAllowlist' => Z::array(self::cidr())->default([]), 'loginIpMax' => Z::coerceNumber()->int()->min(5)->max(10000)->default(10), 'loginIpWindowMinutes' => Z::coerceNumber()->int()->min(1)->max(60)->default(5)])->passthrough(), 'defaults' => ['impersonationMaxMinutes' => 120, 'superadminIpAllowlist' => [], 'loginIpMax' => 10, 'loginIpWindowMinutes' => 5]],
            'retention' => ['schema' => Z::object(['auditDays' => Z::coerceNumber()->int()->min(180)->max(3650), 'webhookDays' => Z::coerceNumber()->int()->min(14)->max(3650), 'exportDays' => Z::coerceNumber()->int()->min(1)->max(30), 'supportDays' => Z::coerceNumber()->int()->min(30)->max(3650)->default(SupportSettings::DEFAULT_RETENTION_DAYS)]), 'defaults' => ['auditDays' => 730, 'webhookDays' => 180, 'exportDays' => 7, 'supportDays' => SupportSettings::DEFAULT_RETENTION_DAYS]],
            // Ferramentas públicas do site (iscas): nascem desligadas e só ligam com a Política nova publicada.
            'public.tools' => ['schema' => Z::object(['oabPreviewEnabled' => Z::boolean(), 'oabPreviewDailyCap' => Z::coerceNumber()->int()->min(1)->max(5000)]), 'defaults' => ['oabPreviewEnabled' => false, 'oabPreviewDailyCap' => 300]],
            'maintenance' => ['schema' => Z::object(['enabled' => Z::boolean(), 'message' => Z::string()->max(500)->nullable()->optional(), 'blockNonAdminLogin' => Z::boolean()]), 'defaults' => ['enabled' => false, 'message' => null, 'blockNonAdminLogin' => false]],
        ];
    }

    private function row(string $key): ?GlobalSetting
    {
        return GlobalSetting::admin()->where('key', $key)->first();
    }

    public function getSettings(): array
    {
        $out = [];
        foreach (array_keys(self::settingDefs()) as $key) {
            if ($this->canConfigure($key)) {
                $out[$key] = $this->getSetting($key);
            }
        }
        if ($this->canConfigure('mail.smtp')) {
            $out['mail.smtp'] = $this->smtpView();
        }

        return $out;
    }

    public function getSetting(string $key): array
    {
        $defs = self::settingDefs();
        if (! isset($defs[$key])) {
            throw Errors::notFound('Configuração desconhecida.');
        }
        if ($key === 'signup') {
            $en = $this->row('signup.enabled');
            $plan = $this->row('signup.trialPlanCode');
            $days = $this->row('signup.trialDays');
            $trialEnabled = $this->row('signup.trialEnabled');
            $billing = (array) ($this->row('billing.general')?->value ?? []);
            $code = $plan?->value ?? CommercialOffer::DEFAULT_TRIAL_PLAN_CODE;

            return ['value' => ['enabled' => $en?->value ?? false, 'trialPlanCode' => $code, 'trialEnabled' => $trialEnabled?->value ?? true, 'trialFallbackPlanCode' => $billing['trialFallbackPlanCode'] ?? null, 'trialDays' => $days?->value ?? Plan::admin()->where('code', $code)->value('trialDays') ?? 10], 'source' => $en || $plan ? 'db' : 'default', 'updatedAt' => $en?->updatedAt, 'updatedBy' => $en?->updatedBy];
        }
        $r = $this->row($key);
        $value = array_merge($defs[$key]['defaults'], (array) ($r?->value ?? []));
        if ($key === 'retention') {
            unset($value['tenantPurgeDays']);
        }
        if ($key === 'app.general') {
            $value['appUrl'] = $value['appUrl'] ?? $this->row('app.url')?->value ?? config('orvya.app_url');
        }
        if ($key === 'billing.webhookIps' && ! $r) {
            $value = ['asaas' => $this->settings->webhookAllowlist('asaas'), 'efi' => $this->settings->webhookAllowlist('efi')];
        }
        $out = ['value' => $value, 'source' => $r ? 'db' : 'default', 'updatedAt' => $r?->updatedAt, 'updatedBy' => $r?->updatedBy];

        return $out;
    }

    private function canConfigure(string $key, bool $write = false): bool
    {
        $c = Ctx::get();
        if (! $c->userId) {
            return true;
        }
        $access = ['platformAreas' => $c->platformAreas ?? [], 'isPrimarySuperAdmin' => $c->isPrimarySuperAdmin];
        $billing = str_starts_with($key, 'billing.');
        $area = $billing ? 'BILLING' : (in_array($key, ['security', 'retention', 'maintenance'], true) ? 'OPERATIONS' : 'PLATFORM');

        return Permissions::hasPlatformArea($access, $area) && (! $write || Permissions::hasPlatformPermission($c->platformRole, $billing ? 'platform.billing.write' : 'platform.write', $access));
    }

    private static function lockPlanReferences(): void
    {
        Db::admin()->select("SELECT pg_advisory_xact_lock(hashtextextended('commercial-plan-references', 0))");
    }

    private static function freePlan(?string $code): bool
    {
        return BillingUtil::isPermanentlyFreePlan(Plan::admin()->with('prices')->where('code', $code)->first());
    }

    private static function upsertSetting(string $key, mixed $value, ?string $by): void
    {
        GlobalSetting::upsertOne(['key' => $key], ['value' => $value, 'updatedBy' => $by], ['value' => $value, 'updatedBy' => $by], 'admin');
    }

    public function putSetting(string $key, mixed $raw, ?string $ip = null): array
    {
        if (! $this->canConfigure($key, true)) {
            throw Errors::forbidden('Seu perfil não permite alterar esta configuração.');
        }
        if ($key === 'mail.smtp') {
            if (config('orvya.smtp.host')) {
                throw Errors::conflict('SETTING_FROM_ENV', 'Definido por variável de ambiente.');
            }

            return $this->saveSmtp((array) $raw);
        }
        $defs = self::settingDefs();
        if (! isset($defs[$key])) {
            throw Errors::notFound('Configuração desconhecida.');
        }
        $parsed = $defs[$key]['schema']->safeParse($raw);
        if (! $parsed['success']) {
            throw Errors::validation(array_map(static fn ($i) => ['path' => 'value.'.implode('.', $i['path']), 'message' => $i['message']], $parsed['error']->issues));
        }
        $value = $parsed['data'];
        $before = $this->getSetting($key)['value'];
        $by = Ctx::get()->userId;
        if ($key === 'signup') {
            $plan = Plan::admin()->where('code', $value['trialPlanCode'])->first();
            if (! $plan || ! $plan->isActive) {
                throw Errors::field('value.trialPlanCode', 'Selecione um plano ativo.');
            }
            $hasFallback = array_key_exists('trialFallbackPlanCode', $value);
            if ($hasFallback && $value['trialFallbackPlanCode'] !== $before['trialFallbackPlanCode'] && ! $this->canConfigure('billing.general', true)) {
                throw Errors::forbidden('É necessário acesso comercial para alterar a oferta gratuita após a avaliação.');
            }
            Db::adminTx(function () use ($value, $hasFallback, $by) {
                self::lockPlanReferences();
                if (! Plan::admin()->where('code', $value['trialPlanCode'])->first()?->isActive) {
                    throw Errors::field('value.trialPlanCode', 'Selecione um plano ativo.');
                }
                if (Js::truthy($value['trialFallbackPlanCode'] ?? null) && ! self::freePlan($value['trialFallbackPlanCode'])) {
                    throw Errors::field('value.trialFallbackPlanCode', 'Escolha um plano ativo com mensalidade permanente de R$ 0,00.');
                }
                if ($hasFallback) {
                    $current = (array) ($this->row('billing.general')?->value ?? []);
                    self::upsertSetting('billing.general', array_merge($current, ['trialFallbackPlanCode' => $value['trialFallbackPlanCode']]), $by);
                }
                $settings = array_merge(array_key_exists('trialEnabled', $value) ? ['signup.trialEnabled' => $value['trialEnabled']] : [], ['signup.enabled' => $value['enabled'], 'signup.trialPlanCode' => $value['trialPlanCode']], array_key_exists('trialDays', $value) ? ['signup.trialDays' => $value['trialDays']] : []);
                foreach ($settings as $settingKey => $settingValue) {
                    self::upsertSetting($settingKey, $settingValue, $by);
                }
            });
            $this->settings->invalidate('signup.enabled', 'signup.trialPlanCode', 'signup.trialDays', 'signup.trialEnabled', 'billing.general');
        } else {
            if ($key === 'security' && Js::truthy($ip) && ! Network::ipAllowed($ip, $value['superadminIpAllowlist'])) {
                throw Errors::field('value.superadminIpAllowlist', "Seu IP atual ($ip) não está na lista — você perderia o acesso.");
            }
            if ($key === 'app.general') {
                $this->settings->set('app.url', $value['appUrl'], $by);
            }
            if ($key === 'billing.general') {
                Db::adminTx(function () use ($key, $value, $by) {
                    self::lockPlanReferences();
                    if (Js::truthy($value['trialFallbackPlanCode'] ?? null) && ! self::freePlan($value['trialFallbackPlanCode'])) {
                        throw Errors::field('value.trialFallbackPlanCode', 'Selecione um plano ativo com mensalidade permanente de R$ 0,00.');
                    }
                    self::upsertSetting($key, $value, $by);
                });
                $this->settings->invalidate($key);
            } else {
                $this->settings->set($key, $value, $by);
            }
        }
        $this->audit->log(['action' => 'setting.update', 'entity' => 'GlobalSetting', 'entityId' => $key, 'tenantId' => null, 'before' => $before, 'after' => $value]);

        return $this->getSetting($key);
    }

    // ------------------------------------------------------------------ SMTP
    private function smtpView(): array
    {
        $s = $this->mail->smtpSettings();
        $r = $this->row('mail.smtp');

        return [
            'value' => $s ? ['host' => $s['host'], 'port' => $s['port'], 'security' => $s['security'], 'user' => $s['user'] ?? null, 'fromName' => $s['fromName'], 'fromEmail' => $s['fromEmail'], 'passwordSet' => ! empty($s['password'])] : null,
            'source' => ($s['source'] ?? null) === 'env' ? 'env' : ($r ? 'db' : 'default'),
            'updatedAt' => $r?->updatedAt,
            'updatedBy' => $r?->updatedBy,
        ];
    }

    public function saveSmtp(array $input): array
    {
        if (config('orvya.smtp.host')) {
            throw Errors::conflict('SETTING_FROM_ENV', 'O SMTP está definido por variável de ambiente.');
        }
        $cur = (array) ($this->row('mail.smtp')?->value ?? []);
        $password = $input['password'] ?? null;
        $value = ['host' => $input['host'], 'port' => $input['port'], 'security' => $input['security'], 'user' => $input['user'] ?? null, 'passwordEnc' => Js::truthy($password) ? Crypto::encrypt($password) : ($cur['passwordEnc'] ?? null), 'fromName' => $input['fromName'], 'fromEmail' => $input['fromEmail']];
        $this->settings->set('mail.smtp', $value, Ctx::get()->userId);
        $after = $value;
        if (Js::truthy($password)) {
            $after['password'] = '[REDACTED]';
        }
        $this->audit->log(['action' => 'integration.update', 'entity' => 'GlobalSetting', 'entityId' => 'mail.smtp', 'tenantId' => null, 'before' => ['host' => $cur['host'] ?? null], 'after' => $after]);

        return $this->smtpView();
    }

    public function testSmtp(string $to): array
    {
        $s = $this->mail->smtpSettings();
        if (! $s) {
            return ['ok' => false, 'error' => 'SMTP não configurado.', 'code' => 'SMTP_NOT_CONFIGURED'];
        }
        try {
            $this->mail->deliver(['to' => $to, 'subject' => 'Teste de e-mail — Orvya', 'html' => MailTemplates::mailTemplate('smtp.test', 'Envio de teste concluído', '<p>O Orvya conseguiu enviar esta mensagem com a configuração de e-mail informada no painel de administração.</p><p>Este é um envio de teste. Nenhuma ação é necessária.</p>'), 'template' => 'smtp.test'], $s);
            $this->settings->set('mail.smtp.lastTest', ['ok' => true, 'at' => self::nowIso()]);

            return ['ok' => true];
        } catch (Throwable $e) {
            $this->settings->set('mail.smtp.lastTest', ['ok' => false, 'at' => self::nowIso(), 'error' => $e->getMessage()]);

            return ['ok' => false, 'error' => $e->getMessage(), 'code' => 'SMTP_ERROR'];
        }
    }

    // ------------------------------------------------------------------ Armazenamento
    private function storageView(): array
    {
        $s = $this->row(StorageService::STORAGE_SETTING_KEY);
        $v = $s?->value;
        $copy = $this->row(self::STORAGE_COPY_KEY)?->value;
        if (empty($v['bucket'])) {
            return ['source' => 'env', 'provider' => 'MINIO', 'endpoint' => config('orvya.s3.endpoint'), 'region' => config('orvya.s3.region'), 'bucket' => config('orvya.s3.bucket'), 'accessKeyId' => null, 'secretMasked' => null, 'forcePathStyle' => true, 'updatedAt' => null, 'copy' => $copy];
        }

        return ['source' => 'db', 'provider' => 'S3', 'endpoint' => $v['endpoint'] ?? null, 'region' => $v['region'], 'bucket' => $v['bucket'], 'accessKeyId' => $v['accessKeyId'], 'secretMasked' => ! empty($v['secretLast4']) ? "••••{$v['secretLast4']}" : '••••', 'forcePathStyle' => $v['forcePathStyle'] ?? false, 'updatedAt' => $s->updatedAt, 'copy' => $copy];
    }

    /** Grava, lê e apaga um objeto de teste no destino. Nunca lança. */
    private function probeStorage(array $target): array
    {
        $key = 'healthcheck/'.bin2hex(random_bytes(6)).'.txt';
        try {
            $this->storage->put($key, str_repeat('x', 1024), 'text/plain', $target);
            $b = $this->storage->getBuffer($key, $target);
            $this->storage->remove($key, $target);

            return strlen($b) === 1024 ? ['ok' => true] : ['ok' => false, 'error' => 'Conteúdo divergente na leitura.'];
        } catch (Throwable $e) {
            return ['ok' => false, 'error' => $e->getMessage()];
        }
    }

    /** Só salva a conexão depois de gravar, ler e apagar um objeto no bucket com as credenciais informadas. */
    public function saveStorage(array $input): array
    {
        $cur = $this->row(StorageService::STORAGE_SETTING_KEY)?->value;
        $given = $input['secretAccessKey'] ?? null;
        $secret = Js::truthy($given) ? $given : (! empty($cur['secretAccessKeyEnc']) && ($cur['accessKeyId'] ?? null) === $input['accessKeyId'] ? Crypto::decrypt($cur['secretAccessKeyEnc']) : null);
        if (! $secret) {
            throw Errors::field('secretAccessKey', 'Informe a Secret Access Key.');
        }
        $candidate = ['endpoint' => $input['endpoint'] ?? null, 'region' => $input['region'], 'bucket' => $input['bucket'], 'accessKeyId' => $input['accessKeyId'], 'forcePathStyle' => $input['forcePathStyle']];
        $client = StorageService::clientFor($candidate + ['secretAccessKey' => $secret]);
        $probe = $this->probeStorage(['client' => $client, 'bucket' => $candidate['bucket'], 'source' => 'settings']);
        if (! $probe['ok']) {
            throw Errors::rule('STORAGE_TEST_FAILED', "Não foi possível gravar e ler no bucket: {$probe['error']}");
        }
        $this->settings->set(StorageService::STORAGE_SETTING_KEY, $candidate + ['secretAccessKeyEnc' => Crypto::encrypt($secret), 'secretLast4' => substr($secret, -4)], Ctx::get()->userId);
        $this->audit->log([
            'action' => 'integration.update', 'entity' => 'GlobalSetting', 'entityId' => StorageService::STORAGE_SETTING_KEY, 'tenantId' => null,
            'before' => $cur ? ['bucket' => $cur['bucket'] ?? null, 'region' => $cur['region'] ?? null, 'endpoint' => $cur['endpoint'] ?? null] : ['bucket' => config('orvya.s3.bucket'), 'endpoint' => config('orvya.s3.endpoint')],
            'after' => $candidate + (Js::truthy($given) ? ['secretAccessKey' => '[REDACTED]'] : []) + ['copyExisting' => $input['copyExisting']],
        ]);
        if ($input['copyExisting']) {
            $this->startStorageCopy($candidate['bucket']);
        }

        return $this->storageView();
    }

    public function removeStorage(): array
    {
        $cur = $this->row(StorageService::STORAGE_SETTING_KEY)?->value;
        if (! $cur) {
            return $this->storageView();
        }
        $this->settings->remove(StorageService::STORAGE_SETTING_KEY);
        $this->audit->log(['action' => 'integration.remove', 'entity' => 'GlobalSetting', 'entityId' => StorageService::STORAGE_SETTING_KEY, 'tenantId' => null, 'before' => ['bucket' => $cur['bucket'] ?? null, 'region' => $cur['region'] ?? null, 'endpoint' => $cur['endpoint'] ?? null], 'after' => ['bucket' => config('orvya.s3.bucket'), 'endpoint' => config('orvya.s3.endpoint')]]);

        return $this->storageView();
    }

    public function startStorageCopy(?string $bucket = null): array
    {
        $target = $bucket ?? ($this->row(StorageService::STORAGE_SETTING_KEY)?->value['bucket'] ?? null);
        if (! $target) {
            throw Errors::rule('STORAGE_NOT_CONFIGURED', 'Configure o Amazon S3 antes de copiar os arquivos.');
        }
        // Dois pedidos não podem copiar ao mesmo tempo; um estado preso sem job vivo não bloqueia.
        $current = $this->row(self::STORAGE_COPY_KEY)?->value;
        if (! empty($current['jobId']) && in_array($current['status'] ?? null, ['QUEUED', 'RUNNING'], true)) {
            $job = $this->jobs->find($current['jobId']);
            if ($job && in_array($job['state'] ?? null, ['waiting', 'active', 'delayed'], true)) {
                throw Errors::conflict('STORAGE_COPY_RUNNING', 'Já existe uma cópia de arquivos em andamento. Aguarde a conclusão.');
            }
        }
        $jobId = 'storage-copy-'.Js::now();
        $this->settings->set(self::STORAGE_COPY_KEY, ['status' => 'QUEUED', 'bucket' => $target, 'queuedAt' => self::nowIso(), 'copied' => 0, 'skipped' => 0, 'failed' => 0, 'jobId' => $jobId], Ctx::get()->userId);
        $this->jobs->enqueue(self::STORAGE_COPY_JOB, [], ['attempts' => 1, 'jobId' => $jobId]);

        return $this->storageView();
    }

    /** Copia do MinIO da instalação para o S3 configurado (pula os já copiados). */
    public function copyStorage(?string $jobId = null): void
    {
        $dest = $this->storage->target();
        $state = (array) ($this->row(self::STORAGE_COPY_KEY)?->value ?? []);
        if ($jobId && ! empty($state['jobId']) && $state['jobId'] !== $jobId) {
            return;
        }
        if ($dest['source'] !== 'settings') {
            $this->settings->set(self::STORAGE_COPY_KEY, array_merge($state, ['status' => 'FAILED', 'finishedAt' => self::nowIso(), 'errors' => ['O Amazon S3 não está mais configurado.']]));

            return;
        }
        $run = array_merge($state, ['status' => 'RUNNING', 'bucket' => $dest['bucket'], 'startedAt' => self::nowIso(), 'copied' => 0, 'skipped' => 0, 'failed' => 0, 'errors' => []]);
        $this->settings->set(self::STORAGE_COPY_KEY, $run);
        $local = $this->storage->local();
        try {
            $tenants = Tenant::admin()->pluck('id')->all();
            foreach (['platform/', ...array_map(static fn ($id) => "tenants/$id/", $tenants)] as $prefix) {
                $token = null;
                do {
                    $page = $this->storage->list($prefix, $token, $local);
                    foreach ($page['items'] as $o) {
                        try {
                            if ($this->storage->size($o['key'], $dest) === $o['size']) {
                                $run['skipped']++;
                            } else {
                                $src = $this->storage->get($o['key'], $local);
                                $this->storage->put($o['key'], (string) $src['body'], $src['contentType'] ?? 'application/octet-stream', $dest);
                                $run['copied']++;
                            }
                        } catch (Throwable $e) {
                            $run['failed']++;
                            if (count($run['errors']) < 20) {
                                $run['errors'][] = "{$o['key']}: {$e->getMessage()}";
                            }
                        }
                        if (($run['copied'] + $run['skipped'] + $run['failed']) % 50 === 0) {
                            $this->settings->set(self::STORAGE_COPY_KEY, $run);
                        }
                    }
                    $token = $page['next'];
                } while ($token);
            }
            $run['status'] = $run['failed'] ? 'DONE_WITH_ERRORS' : 'DONE';
        } catch (Throwable $e) {
            $run['status'] = 'FAILED';
            $run['errors'][] = $e->getMessage();
        }
        $run['finishedAt'] = self::nowIso();
        $this->settings->set(self::STORAGE_COPY_KEY, $run);
        $this->audit->log(['action' => 'integration.storage.copy', 'entity' => 'GlobalSetting', 'entityId' => self::STORAGE_COPY_KEY, 'tenantId' => null, 'after' => ['bucket' => $run['bucket'], 'status' => $run['status'], 'copied' => $run['copied'], 'skipped' => $run['skipped'], 'failed' => $run['failed']]]);
    }

    // ------------------------------------------------------------------ Login com Google
    private static function googleFromEnv(): bool
    {
        return (bool) (config('orvya.google.client_id') && config('orvya.google.client_secret'));
    }

    private function googleView(): array
    {
        $s = $this->google->stored();
        $key = GoogleOidcService::GOOGLE_SETTING_KEY;
        $r = $this->row($key);
        $fromEnv = self::googleFromEnv();
        $url = parse_url((string) config('orvya.app_url'));
        $origin = ($url['scheme'] ?? 'http').'://'.($url['host'] ?? '').(isset($url['port']) ? ":{$url['port']}" : '');

        return [
            'source' => $fromEnv ? 'env' : (! empty($s['clientId']) ? 'db' : null),
            'enabled' => $fromEnv || ! empty($s['enabled']),
            'active' => $this->google->enabled(),
            'clientId' => $fromEnv ? config('orvya.google.client_id') : ($s['clientId'] ?? null),
            'secretMasked' => $fromEnv ? 'Definido por variável de ambiente' : (! empty($s['clientSecretEnc']) ? '••••'.($s['secretLast4'] ?? '') : null),
            'redirectUri' => $this->google->redirectUri(),
            'javascriptOrigin' => $origin,
            'scopes' => ['openid', 'email', 'profile'],
            'updatedAt' => $r?->updatedAt,
            'lastTest' => $this->row("$key.lastTest")?->value,
        ];
    }

    public function saveGoogle(array $input): array
    {
        if (self::googleFromEnv()) {
            throw Errors::conflict('SETTING_FROM_ENV', 'O Login com Google está definido por variável de ambiente.');
        }
        $this->rate->hit('sa:sensitive:'.Ctx::get()->userId, 10, 600);
        $cur = $this->google->stored();
        $trimmed = isset($input['clientSecret']) ? Js::trim((string) $input['clientSecret']) : '';
        $secret = $trimmed !== '' ? $trimmed : null;
        if (! $secret && empty($cur['clientSecretEnc'])) {
            throw Errors::field('clientSecret', 'Informe o Client Secret.');
        }
        if ($secret && $input['enabled']) {
            $t = $this->google->testCredentials(['clientId' => $input['clientId'], 'clientSecret' => $secret]);
            if (! $t['ok'] && ($t['code'] ?? null) === 'GOOGLE_INVALID_CLIENT') {
                throw Errors::field('clientSecret', $t['error']);
            }
        }
        $key = GoogleOidcService::GOOGLE_SETTING_KEY;
        $value = ['enabled' => $input['enabled'], 'clientId' => $input['clientId'], 'clientSecretEnc' => $secret ? Crypto::encrypt($secret) : ($cur['clientSecretEnc'] ?? null), 'secretLast4' => $secret ? substr($secret, -4) : ($cur['secretLast4'] ?? null)];
        $this->settings->set($key, $value, Ctx::get()->userId);
        $this->audit->log(['action' => 'integration.update', 'entity' => 'GlobalSetting', 'entityId' => $key, 'tenantId' => null, 'before' => ['enabled' => $cur['enabled'] ?? false, 'clientId' => $cur['clientId'] ?? null], 'after' => ['enabled' => $value['enabled'], 'clientId' => $value['clientId']] + ($secret ? ['clientSecret' => '[REDACTED]'] : [])]);

        return $this->googleView();
    }

    public function removeGoogle(): array
    {
        if (self::googleFromEnv()) {
            throw Errors::conflict('SETTING_FROM_ENV', 'O Login com Google está definido por variável de ambiente.');
        }
        $cur = $this->google->stored();
        $key = GoogleOidcService::GOOGLE_SETTING_KEY;
        GlobalSetting::admin()->where('key', "$key.lastTest")->delete();
        $this->settings->set($key, new \stdClass, Ctx::get()->userId);
        $this->audit->log(['action' => 'integration.update', 'entity' => 'GlobalSetting', 'entityId' => $key, 'tenantId' => null, 'before' => ['enabled' => $cur['enabled'] ?? false, 'clientId' => $cur['clientId'] ?? null], 'after' => ['enabled' => false]]);

        return $this->googleView();
    }

    /** Liga ou desliga o Login com Google sem apagar as credenciais. */
    public function setGoogleEnabled(bool $enabled): array
    {
        if (self::googleFromEnv()) {
            throw Errors::conflict('SETTING_FROM_ENV', 'O Login com Google está definido por variável de ambiente.');
        }
        $cur = $this->google->stored();
        if ($enabled && (empty($cur['clientId']) || empty($cur['clientSecretEnc']))) {
            throw Errors::rule('GOOGLE_NOT_CONFIGURED', 'Informe o Client ID e o Client Secret antes de ligar o Login com Google.');
        }
        $key = GoogleOidcService::GOOGLE_SETTING_KEY;
        $this->settings->set($key, array_merge($cur, ['enabled' => $enabled]), Ctx::get()->userId);
        $this->audit->log(['action' => 'integration.toggle', 'entity' => 'GlobalSetting', 'entityId' => $key, 'tenantId' => null, 'before' => ['enabled' => (bool) ($cur['enabled'] ?? false)], 'after' => ['enabled' => $enabled]]);

        return $this->googleView();
    }

    public function testGoogle(): array
    {
        $ids = $this->google->credentials();
        $stored = $this->google->stored();
        if (! $ids && ! empty($stored['clientId']) && ! empty($stored['clientSecretEnc'])) {
            try {
                $ids = ['clientId' => $stored['clientId'], 'clientSecret' => Crypto::decrypt($stored['clientSecretEnc']), 'source' => 'db'];
            } catch (Throwable) {
                return ['ok' => false, 'error' => 'Não foi possível decifrar o Client Secret salvo. Informe-o novamente.', 'code' => 'GOOGLE_SECRET_UNREADABLE'];
            }
        }
        if (! $ids) {
            return ['ok' => false, 'error' => 'Login com Google não configurado.', 'code' => 'GOOGLE_NOT_CONFIGURED'];
        }
        $r = $this->google->testCredentials($ids);
        $this->settings->set(GoogleOidcService::GOOGLE_SETTING_KEY.'.lastTest', ['ok' => $r['ok'], 'at' => self::nowIso()] + ($r['ok'] ? [] : ['error' => $r['error'] ?? null]));

        return $r;
    }

    // ------------------------------------------------------------------ SMS+ (confirmação do celular por SMS)
    private function smsView(): array
    {
        $s = $this->sms->stored();
        $key = SmsMaisService::SETTING_KEY;

        return [
            'configured' => ! empty($s['apiTokenEnc']),
            'enabled' => ! empty($s['enabled']),
            'active' => $this->sms->enabled(),
            'environment' => SmsMaisService::environment($this->sms->storedToken()),
            'tokenMasked' => ! empty($s['apiTokenEnc']) ? '••••'.($s['tokenLast4'] ?? '') : null,
            'webhookTokenMasked' => ! empty($s['webhookTokenEnc']) ? '••••'.($s['webhookLast4'] ?? '') : null,
            'webhookUrl' => config('orvya.app_url').'/api/v1/webhooks/smsmais',
            'updatedAt' => $this->row($key)?->updatedAt,
            'lastTest' => $this->row("$key.lastTest")?->value,
            'lastWebhookAt' => $this->row("$key.lastWebhook")?->value['at'] ?? null,
        ];
    }

    /** Salva os tokens do SMS+; ligar exige um token aceito pelo SMS+ (o saldo é consultado na hora). */
    public function saveSms(array $input): array
    {
        $this->rate->hit('sa:sensitive:'.Ctx::get()->userId, 10, 600);
        $cur = $this->sms->stored();
        $token = Js::truthy($input['apiToken'] ?? null) ? Js::trim((string) $input['apiToken']) : null;
        $webhook = Js::truthy($input['webhookToken'] ?? null) ? Js::trim((string) $input['webhookToken']) : null;
        if (! $token && empty($cur['apiTokenEnc'])) {
            throw Errors::field('apiToken', 'Informe o token da API do SMS+.');
        }
        if (! $webhook && empty($cur['webhookTokenEnc'])) {
            throw Errors::field('webhookToken', 'Informe o token do webhook (o mesmo cadastrado no painel do SMS+).');
        }
        if ($input['enabled']) {
            $t = $this->sms->testCredentials($token ?? $this->sms->storedToken());
            if (! $t['ok']) {
                throw Errors::field('apiToken', $t['error'] ?? 'O SMS+ não aceitou o token.');
            }
        }
        $key = SmsMaisService::SETTING_KEY;
        $value = [
            'enabled' => (bool) $input['enabled'],
            'apiTokenEnc' => $token ? Crypto::encrypt($token) : ($cur['apiTokenEnc'] ?? null),
            'tokenLast4' => $token ? substr($token, -4) : ($cur['tokenLast4'] ?? null),
            'webhookTokenEnc' => $webhook ? Crypto::encrypt($webhook) : ($cur['webhookTokenEnc'] ?? null),
            'webhookLast4' => $webhook ? substr($webhook, -4) : ($cur['webhookLast4'] ?? null),
        ];
        $this->settings->set($key, $value, Ctx::get()->userId);
        $this->audit->log(['action' => 'integration.update', 'entity' => 'GlobalSetting', 'entityId' => $key, 'tenantId' => null,
            'before' => ['enabled' => (bool) ($cur['enabled'] ?? false)],
            'after' => ['enabled' => $value['enabled']] + ($token ? ['apiToken' => '[REDACTED]'] : []) + ($webhook ? ['webhookToken' => '[REDACTED]'] : [])]);

        return $this->smsView();
    }

    public function removeSms(): array
    {
        $cur = $this->sms->stored();
        $key = SmsMaisService::SETTING_KEY;
        GlobalSetting::admin()->whereIn('key', ["$key.lastTest", "$key.lastWebhook"])->delete();
        $this->settings->set($key, new \stdClass, Ctx::get()->userId);
        $this->audit->log(['action' => 'integration.update', 'entity' => 'GlobalSetting', 'entityId' => $key, 'tenantId' => null, 'before' => ['enabled' => (bool) ($cur['enabled'] ?? false)], 'after' => ['enabled' => false]]);

        return $this->smsView();
    }

    /** Liga ou desliga o SMS+ sem apagar os tokens. Ligado, a confirmação do celular passa a ser exigida. */
    public function setSmsEnabled(bool $enabled): array
    {
        $cur = $this->sms->stored();
        if ($enabled && (empty($cur['apiTokenEnc']) || empty($cur['webhookTokenEnc']))) {
            throw Errors::rule('SMS_NOT_CONFIGURED', 'Informe o token da API e o token do webhook antes de ligar o SMS+.');
        }
        if ($enabled) {
            $t = $this->sms->testCredentials($this->sms->storedToken());
            if (! $t['ok']) {
                throw Errors::rule($t['code'] ?? 'SMS_FAILED', $t['error'] ?? 'O SMS+ não aceitou o token.');
            }
        }
        $key = SmsMaisService::SETTING_KEY;
        $this->settings->set($key, array_merge($cur, ['enabled' => $enabled]), Ctx::get()->userId);
        $this->audit->log(['action' => 'integration.toggle', 'entity' => 'GlobalSetting', 'entityId' => $key, 'tenantId' => null, 'before' => ['enabled' => (bool) ($cur['enabled'] ?? false)], 'after' => ['enabled' => $enabled]]);

        return $this->smsView();
    }

    /** Testa o token salvo (saldo) e, com um celular informado, envia um SMS de teste. */
    public function testSms(?string $phone): array
    {
        $token = $this->sms->storedToken();
        if (! $token) {
            return ['ok' => false, 'error' => 'SMS+ não configurado.', 'code' => 'SMS_NOT_CONFIGURED'];
        }
        $r = $this->sms->testCredentials($token);
        if ($r['ok'] && Js::truthy($phone)) {
            $this->rate->hit('sa:sms-test:'.Ctx::get()->userId, 5, 600);
            $sent = $this->sms->send((string) $phone, 'Orvya: SMS de teste da integracao SMS+ enviado em '.Carbon::now('America/Sao_Paulo')->format('d/m/Y H:i').'.', 'test-'.Crypto::token(12), $token);
            $r += ['testSms' => $sent['ok'] ? ['ok' => true] : ['ok' => false, 'error' => $sent['error'] ?? null]];
            if (! $sent['ok']) {
                $r['ok'] = false;
                $r['error'] = $sent['error'] ?? 'O SMS de teste não foi enviado.';
            }
        }
        $this->settings->set(SmsMaisService::SETTING_KEY.'.lastTest', ['ok' => $r['ok'], 'at' => self::nowIso()] + ($r['ok'] ? ['balance' => $r['balance'] ?? null, 'smsAvailable' => $r['smsAvailable'] ?? null] : ['error' => $r['error'] ?? null]));

        return $r;
    }

    // ------------------------------------------------------------------ Asaas da plataforma

    public function integrations(): array
    {
        $asaas = $this->asaas();
        $cfg = $asaas->platformConfig();
        $s = $asaas->platformSetting();
        $lastConnectionTest = $this->settings->get('billing.asaas.lastTest');
        $lastEvent = WebhookEvent::admin()->where('scope', 'PLATFORM')->orderBy('receivedAt', 'desc')->first(['receivedAt']);
        $failed24h = WebhookEvent::admin()->where('scope', 'PLATFORM')->where('status', 'FAILED')->where('receivedAt', '>=', Carbon::now()->subDay())->count();
        $smtp = $this->smtpView();
        $lastSmtp = $this->row('mail.smtp.lastTest')?->value;
        $status = $cfg['mode'] === 'DISCONNECTED' ? 'DISCONNECTED' : ($cfg['mode'] === 'SIMULATED' ? 'SIMULATED' : (($lastConnectionTest['ok'] ?? null) === false ? 'FAILED' : (($s['webhookState'] ?? null) === 'READY' && $cfg['tokenConfigured'] && $cfg['webhookId'] ? 'CONNECTED' : 'INCOMPLETE')));

        return [
            'asaas' => [
                'mode' => $cfg['mode'], 'status' => $status, 'webhookError' => $s['webhookError'] ?? null, 'source' => $cfg['source'], 'environment' => $cfg['environment'],
                'keyMasked' => $cfg['source'] === 'env' ? 'Definida por variável de ambiente' : (! empty($cfg['keyLast4']) ? "••••{$cfg['keyLast4']}" : null),
                'baseUrl' => $cfg['baseUrl'], 'webhookUrl' => $asaas->platformWebhookUrl(), 'webhookId' => $cfg['webhookId'], 'lastEventAt' => $lastEvent?->receivedAt, 'failed24h' => $failed24h,
                'tokenConfigured' => $cfg['tokenConfigured'], 'tokenSource' => config('orvya.asaas.webhook_token') ? 'env' : (! empty($s['webhookTokenEnc']) ? 'db' : null),
            ],
            'asaasTenants' => $this->tenantProviderStats('ASAAS'),
            'efiTenants' => $this->tenantProviderStats('EFI'),
            'smtp' => array_merge(['configured' => (bool) $smtp['value'], 'source' => $smtp['source']], $smtp['value'] ?? [], ['lastTest' => $lastSmtp]),
            'storage' => array_merge($this->storageView(), ['usedBytes' => (string) (Tenant::admin()->sum('storageUsedBytes') ?: 0)]),
            'google' => $this->googleView(),
            'odsign' => app(OdsignPlatform::class)->view(),
            'sms' => $this->smsView(),
        ];
    }

    public function saveAsaas(array $input): array
    {
        if (config('orvya.asaas.api_key')) {
            throw Errors::conflict('SETTING_FROM_ENV', 'A chave do Asaas está definida por variável de ambiente.');
        }
        $this->rate->hit('sa:sensitive:'.Ctx::get()->userId, 10, 600);
        $asaas = $this->asaas();
        $cur = (array) ($asaas->platformSetting() ?? []);
        $given = $input['apiKey'] ?? null;
        $apiKey = Js::truthy($given) ? $given : (! empty($cur['apiKeyEnc']) ? Crypto::decrypt($cur['apiKeyEnc']) : null);
        if (! $apiKey) {
            throw Errors::field('apiKey', 'Informe a chave de API.');
        }
        AsaasClient::checkKeyEnvironment($apiKey, $input['environment']);
        $hookToken = $input['webhookToken'] ?? null;
        if (Js::truthy($hookToken) && $hookToken === $apiKey) {
            throw Errors::field('webhookToken', 'O token do webhook não pode ser a chave de API.');
        }
        try {
            $walletId = $asaas->gatewayForKey($apiKey, $input['environment'])->test()['walletId'] ?? null;
        } catch (Throwable $e) {
            throw new AppError(422, $e instanceof AppError ? $e->errorCode : 'ASAAS_TEST_FAILED', "Não foi possível conectar ao Asaas: {$e->getMessage()}");
        }
        $token = $hookToken ?? (! empty($cur['webhookTokenEnc']) ? null : (config('orvya.asaas.webhook_token') ? null : $asaas->newWebhookToken()));
        $value = array_merge($cur, ['environment' => $input['environment'], 'apiKeyEnc' => Crypto::encrypt($apiKey), 'keyLast4' => substr($apiKey, -4), 'walletId' => $walletId, 'webhookState' => 'PENDING', 'webhookError' => null, 'webhookId' => null], $token ? ['webhookTokenEnc' => Crypto::encrypt($token)] : []);
        $this->settings->set('billing.asaas', $value, Ctx::get()->userId);
        $this->settings->set('billing.asaas.lastTest', ['ok' => true, 'at' => self::nowIso()]);
        $this->audit->log(['action' => 'integration.update', 'entity' => 'GlobalSetting', 'entityId' => 'billing.asaas', 'tenantId' => null, 'before' => ['environment' => $cur['environment'] ?? null, 'keyLast4' => $cur['keyLast4'] ?? null], 'after' => ['environment' => $input['environment'], 'apiKey' => '[REDACTED]', 'walletId' => $walletId]]);
        $this->lifecycle->notifySuperAdmins('asaas.key.changed', 'Credencial de integração alterada — Orvya', 'Credencial Asaas alterada', '<p>Uma credencial da integração Asaas da plataforma foi alterada por um administrador.</p><p>Consulte o registro de auditoria e confira o ambiente da integração no painel. Se não reconhecer a alteração, verifique os acessos administrativos e acione o suporte.</p>');
        try {
            $this->registerPlatformWebhook();
        } catch (Throwable $e) {
            $latest = $asaas->platformSetting() ?? $value;
            $this->settings->set('billing.asaas', array_merge($latest, ['webhookState' => 'FAILED', 'webhookError' => 'Não foi possível ativar as notificações de pagamento. Conclua a configuração ou tente novamente.']));
            Log::warning("Registro do webhook falhou: {$e->getMessage()}");
        }

        return $this->integrations()['asaas'];
    }

    public function removeAsaas(): array
    {
        if (config('orvya.asaas.api_key')) {
            throw Errors::conflict('SETTING_FROM_ENV', 'A chave do Asaas está definida por variável de ambiente.');
        }
        $cur = $this->asaas()->platformSetting();
        $this->settings->set('billing.asaas', array_merge((array) $cur, ['apiKeyEnc' => null, 'keyLast4' => null, 'environment' => 'NONE', 'webhookState' => 'DISCONNECTED']), Ctx::get()->userId);
        $this->settings->set('billing.asaas.removedAt', self::nowIso());
        $this->audit->log(['action' => 'integration.update', 'entity' => 'GlobalSetting', 'entityId' => 'billing.asaas', 'tenantId' => null, 'before' => ['environment' => $cur['environment'] ?? null], 'after' => ['mode' => 'DISCONNECTED']]);

        return $this->integrations()['asaas'];
    }

    public function testAsaas(): array
    {
        try {
            $gw = $this->asaas()->platform();
            $r = $gw->test();
            $this->settings->set('billing.asaas.lastTest', ['ok' => true, 'at' => self::nowIso()]);

            return ['ok' => true, 'walletId' => $r['walletId'] ?? null, 'mode' => $gw->mode];
        } catch (Throwable $e) {
            $this->settings->set('billing.asaas.lastTest', ['ok' => false, 'at' => self::nowIso(), 'error' => mb_strimwidth($e->getMessage(), 0, 300, '…')]);

            return ['ok' => false, 'error' => $e->getMessage(), 'code' => $e instanceof AppError ? $e->errorCode : 'ASAAS_ERROR'];
        }
    }

    /** `asaas.webhook.register` */
    public function registerPlatformWebhook(): array
    {
        $asaas = $this->asaas();
        $gw = $asaas->platform();
        $token = $asaas->platformWebhookToken();
        $cur = (array) ($asaas->platformSetting() ?? []);
        if (! $token) {
            $token = $asaas->newWebhookToken();
            if ($gw->mode !== 'SIMULATED') {
                $this->settings->set('billing.asaas', array_merge($cur, ['webhookTokenEnc' => Crypto::encrypt($token)]));
            }
        }
        $general = (array) ($this->settings->get('app.general', []) ?? []);
        $email = Js::truthy($general['supportEmail'] ?? null) ? $general['supportEmail'] : User::admin()->where('platformRole', 'SUPER_ADMIN')->where('isActive', true)->orderBy('createdAt', 'asc')->value('email');
        $r = $gw->saveWebhook(['name' => 'Orvya Plataforma', 'url' => $asaas->platformWebhookUrl(), 'email' => $email, 'enabled' => true, 'interrupted' => false, 'apiVersion' => 3, 'authToken' => $token, 'sendType' => 'SEQUENTIALLY', 'events' => AsaasService::PLATFORM_WEBHOOK_EVENTS]);
        $latest = (array) ($asaas->platformSetting() ?? $cur);
        if ($gw->mode !== 'SIMULATED') {
            $this->settings->set('billing.asaas', array_merge($latest, ['webhookId' => $r['id'], 'webhookState' => 'READY', 'webhookError' => null]));
        }
        $this->audit->log(['action' => 'integration.asaas.webhook', 'entity' => 'GlobalSetting', 'entityId' => 'billing.asaas', 'tenantId' => null, 'after' => ['webhookId' => $r['id'], 'mode' => $gw->mode]]);

        return ['webhookId' => $r['id'], 'events' => AsaasService::PLATFORM_WEBHOOK_EVENTS];
    }

    /** Contas sem `chargeProvider` são do Asaas. */
    private function providerWhere(?string $provider)
    {
        $w = FinancialAccount::admin()->where('chargeEnabled', true);
        if ($provider === 'EFI') {
            $w->where('chargeProvider', 'EFI');
        } elseif ($provider === 'ASAAS') {
            $w->where(static fn ($x) => $x->where('chargeProvider', 'ASAAS')->orWhereNull('chargeProvider'));
        }

        return $w;
    }

    private function tenantProviderStats(string $provider): array
    {
        $where = fn () => $this->providerWhere($provider);
        $soon = Carbon::now()->addDays(30);

        return [
            'accounts' => $where()->count(),
            'withError' => $where()->whereIn('chargeStatus', ['ERROR', 'WEBHOOK_PENDING'])->count(),
            'lastEventAt' => ($max = $where()->max('chargeLastEventAt')) ? Carbon::parse($max, 'UTC') : null,
            'certificates' => $where()->whereNotNull('chargeCertificateEnc')->count(),
            'certificatesExpiring' => $where()->whereNotNull('chargeCertificateEnc')->where('chargeCertificateExpiresAt', '<=', $soon)->count(),
        ];
    }

    public function tenantChargeAccounts(array $q): array
    {
        $paging = Pagination::adminPaging($q);
        $where = $this->providerWhere($q['provider'] ?? null);
        $total = (clone $where)->count();
        $rows = $where->orderBy('chargeCredentialedAt', 'desc')->offset($paging['skip'])->limit($paging['take'])->get();
        $tenants = Tenant::admin()->whereIn('id', $rows->pluck('tenantId')->all())->get(['id', 'name'])->keyBy('id');

        return [
            'data' => $rows->map(static fn ($a) => ['tenant' => $tenants->get($a->tenantId)?->only(['id', 'name']), 'accountId' => $a->id, 'accountName' => $a->name, 'provider' => ChargeProviderRegistry::providerOf($a), 'environment' => $a->chargeEnvironment, 'status' => $a->chargeStatus, 'keyMasked' => $a->chargeKeyLast4 ? "••••{$a->chargeKeyLast4}" : null, 'walletId' => $a->chargeWalletId, 'lastEventAt' => $a->chargeLastEventAt, 'certificateExpiresAt' => $a->chargeCertificateExpiresAt, 'syncedAt' => $a->chargeSyncedAt])->values()->all(),
            'page' => $paging['page'], 'pageSize' => $paging['pageSize'], 'total' => $total,
        ];
    }

    /** Teste do destino de arquivos em uso; o resultado fica salvo para a visão geral das integrações. */
    public function testStorage(): array
    {
        $r = $this->probeStorage($this->storage->target());
        $this->settings->set(StorageService::STORAGE_SETTING_KEY.'.lastTest', ['ok' => $r['ok'], 'at' => self::nowIso()] + ($r['ok'] ? [] : ['error' => mb_strimwidth((string) ($r['error'] ?? ''), 0, 300, '…')]));

        return $r;
    }

    // ------------------------------------------------------------------ feature flags
    public function flags(): array
    {
        $flags = FeatureFlag::admin()->orderBy('key', 'asc')->get();
        $plans = Plan::admin()->get(['code', 'features']);
        $tenantIds = $flags->flatMap(static fn ($f) => array_keys((array) ($f->tenantOverrides ?? [])))->unique()->values()->all();
        $tenants = Tenant::admin()->whereIn('id', $tenantIds)->get(['id', 'name'])->keyBy('id');

        return $flags->map(static function ($f) use ($plans, $tenants) {
            $overrides = [];
            foreach ((array) ($f->tenantOverrides ?? []) as $tenantId => $enabled) {
                $overrides[] = ['tenantId' => (string) $tenantId, 'tenantName' => $tenants->get($tenantId)?->name ?? '—', 'enabled' => $enabled];
            }

            return [
                'key' => $f->key, 'description' => $f->description, 'enabledGlobal' => $f->enabledGlobal,
                'plans' => $plans->filter(static fn ($p) => (((array) ($p->features ?? []))[$f->key] ?? null) === true)->pluck('code')->values()->all(),
                'overrides' => $overrides, 'updatedAt' => $f->updatedAt,
            ];
        })->values()->all();
    }

    private function flag(string $key): FeatureFlag
    {
        $f = FeatureFlag::admin()->where('key', $key)->first();
        if (! $f) {
            throw Errors::notFound('Feature flag não encontrada.');
        }

        return $f;
    }

    private function flagView(string $key): ?array
    {
        return collect($this->flags())->firstWhere('key', $key);
    }

    public function createFlag(array $input): ?array
    {
        if (FeatureFlag::admin()->where('key', $input['key'])->exists()) {
            throw new AppError(409, 'FLAG_EXISTS', 'Já existe uma flag com esta chave.', ['fieldErrors' => [['path' => 'key', 'message' => 'Chave já utilizada.']]]);
        }
        Db::adminTx(function () use ($input) {
            FeatureFlag::admin()->create(['key' => $input['key'], 'description' => $input['description'] ?? null, 'enabledGlobal' => $input['enabledGlobal']]);
            $this->audit->log(['action' => 'featureflag.create', 'entity' => 'FeatureFlag', 'entityId' => $input['key'], 'tenantId' => null, 'after' => $input]);
        });

        return $this->flagView($input['key']);
    }

    public function updateFlag(string $key, array $input): ?array
    {
        $f = $this->flag($key);
        Db::adminTx(function () use ($f, $key, $input) {
            $before = ['description' => $f->description, 'enabledGlobal' => $f->enabledGlobal];
            FeatureFlag::admin()->where('key', $key)->update(array_merge($input, ['updatedAt' => Carbon::now()]));
            $this->audit->log(['action' => 'featureflag.update', 'entity' => 'FeatureFlag', 'entityId' => $key, 'tenantId' => null, 'before' => $before, 'after' => Js::obj($input)]);
        });

        return $this->flagView($key);
    }

    public function overrideFlag(string $key, string $tenantId, ?bool $enabled): ?array
    {
        $f = $this->flag($key);
        if (! Tenant::admin()->where('id', $tenantId)->exists()) {
            throw Errors::notFound('Escritório não encontrado.');
        }
        $ov = (array) ($f->tenantOverrides ?? []);
        $before = $ov[$tenantId] ?? null;
        if ($enabled === null) {
            unset($ov[$tenantId]);
        } else {
            $ov[$tenantId] = $enabled;
        }
        Db::adminTx(function () use ($key, $ov, $tenantId, $before, $enabled) {
            FeatureFlag::admin()->where('key', $key)->update(['tenantOverrides' => json_encode((object) $ov), 'updatedAt' => Carbon::now()]);
            $this->audit->log(['action' => 'featureflag.override', 'entity' => 'FeatureFlag', 'entityId' => $key, 'tenantId' => $tenantId, 'before' => ['enabled' => $before], 'after' => ['enabled' => $enabled]]);
        });

        return $this->flagView($key);
    }

    public function deleteFlag(string $key): void
    {
        $f = $this->flag($key);
        Db::adminTx(function () use ($f, $key) {
            $before = ['description' => $f->description, 'enabledGlobal' => $f->enabledGlobal];
            FeatureFlag::admin()->where('key', $key)->delete();
            foreach (Plan::admin()->get(['id', 'features']) as $p) {
                $features = (array) ($p->features ?? []);
                if (array_key_exists($key, $features)) {
                    unset($features[$key]);
                    Plan::admin()->where('id', $p->id)->update(['features' => json_encode((object) $features), 'updatedAt' => Carbon::now()]);
                }
            }
            $this->audit->log(['action' => 'featureflag.delete', 'entity' => 'FeatureFlag', 'entityId' => $key, 'tenantId' => null, 'before' => $before]);
        });
    }

    /** Resolução: override do escritório → plano → global. */
    /** Mesma resolução do aplicativo (FeatureAccess): exceção do escritório; sem ela, a chave global e o plano. */
    public function isEnabled(string $tenantId, string $key): bool
    {
        return FeatureAccess::enabled($key, $tenantId);
    }
}
