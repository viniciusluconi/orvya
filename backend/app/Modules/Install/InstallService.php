<?php

namespace App\Modules\Install;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Http\ResponseCookies;
use App\Core\Jobs\JobsService;
use App\Core\Services\AuditService;
use App\Core\Services\InstallationStateService;
use App\Core\Services\MailService;
use App\Core\Services\MailTemplates;
use App\Core\Services\RateLimitService;
use App\Core\Services\SessionService;
use App\Core\Shared\Permissions;
use App\Core\Shared\Validators;
use App\Core\Support\Crypto;
use App\Core\Support\Js;
use App\Core\Validation\Undefined;
use App\Core\Validation\ZodError;
use App\Models\GlobalSetting;
use App\Models\InstallationState;
use App\Models\Plan;
use App\Models\User;
use App\Models\UserPreference;
use App\Modules\Asaas\AsaasClient;
use App\Modules\Auth\AuthService;
use App\Modules\Tenants\TenantsService;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Symfony\Component\HttpFoundation\Cookie;
use Throwable;

/** Assistente de instalação: token de acesso, validação por etapas, conclusão e primeiro Super Admin. */
class InstallService
{
    public const INSTALL_COOKIE = 'orvya_install';

    private const INSTALL_PATH = '/api/v1/install';

    private const COOKIE_TTL_MS = 2 * 3600 * 1000;

    public function __construct(
        private InstallationStateService $state,
        private RateLimitService $rate,
        private SessionService $sessions,
        private MailService $mail,
        private AuditService $audit,
        private TenantsService $tenants,
        private JobsService $jobs,
    ) {}

    /** Gera (ou rotaciona) o token de instalação e o imprime uma vez no log. */
    public function ensureToken(bool $rotate): ?string
    {
        return Db::adminTx(function () use ($rotate) {
            Db::admin()->statement('SELECT pg_advisory_xact_lock(424242)');
            $s = InstallationState::upsertOne(['id' => 1], [], [], 'admin');
            if ($s->completedAt) {
                return null;
            }
            if ($s->installTokenHash && ! $rotate) {
                return null;
            }
            $envToken = config('orvya.install_token');
            $token = ! $rotate && $envToken && Js::length((string) $envToken) >= 32 ? $envToken : Crypto::token(24);
            InstallationState::admin()->where('id', 1)->update(['installTokenHash' => Crypto::sha256($token), 'installTokenCreatedAt' => Carbon::now()]);
            $line = str_repeat('=', 68);
            // Impressão direta (fora do logger) conforme especificação.
            file_put_contents('php://stdout', "\n$line\nORVYA — INSTALAÇÃO PENDENTE\nAcesse ".config('orvya.app_url')."/install e informe o token:\n    $token\nPara gerar outro token: docker compose exec app php artisan orvya:install-token --rotate\n$line\n\n");

            return $token;
        });
    }

    public function status(): array
    {
        return ['completed' => $this->state->isCompleted()];
    }

    private function assertPending(): void
    {
        if ($this->state->isCompleted()) {
            throw new AppError(410, 'INSTALL_ALREADY_COMPLETED', 'A instalação já foi concluída.');
        }
    }

    /** A assinatura cobre o hash do token vigente: rotacionar o token derruba os cookies já emitidos. */
    private function cookieSignature(string $expiresAt, string $tokenHash): string
    {
        return Crypto::hmac((string) config('orvya.session_secret'), "$expiresAt.$tokenHash");
    }

    public function assertInstallCookie(Request $req): void
    {
        $raw = (string) $req->cookies->get(self::INSTALL_COOKIE, '');
        $parts = explode('.', $raw);
        $payload = $parts[0] ?? '';
        $sig = $parts[1] ?? '';
        $tokenHash = InstallationState::admin()->where('id', 1)->value('installTokenHash');
        if ($payload === '' || $sig === '' || ! $tokenHash || ! Crypto::safeEqual($this->cookieSignature($payload, $tokenHash), $sig) || Js::number($payload) < Js::now()) {
            throw new AppError(401, 'INSTALL_TOKEN_REQUIRED', 'Informe o token de instalação.');
        }
    }

    public function verifyToken(Request $req, string $token): array
    {
        $this->assertPending();
        $this->rate->hit('install:verify:'.$req->ip(), 5, 900);
        $s = InstallationState::admin()->find(1);
        if (! $s?->installTokenHash || ! Crypto::safeEqual($s->installTokenHash, Crypto::sha256(Js::trim($token)))) {
            throw Errors::field('token', 'Token inválido. Consulte o log do container `api`.');
        }
        $expiresAt = (string) (Js::now() + self::COOKIE_TTL_MS);
        ResponseCookies::queue(new Cookie(self::INSTALL_COOKIE, $expiresAt.'.'.$this->cookieSignature($expiresAt, $s->installTokenHash), time() + (int) (self::COOKIE_TTL_MS / 1000), self::INSTALL_PATH, null, SessionService::secureCookies(), true, false, Cookie::SAMESITE_STRICT));

        return ['ok' => true];
    }

    public function context(): array
    {
        $plans = Plan::admin()->where('isActive', true)->orderBy('sortOrder')->get(['code', 'name']);
        $smtp = (array) config('orvya.smtp');

        return [
            'plans' => $plans,
            'appUrl' => config('orvya.app_url'),
            'smtpFromEnv' => ! empty($smtp['host']) ? ['host' => $smtp['host'], 'port' => $smtp['port'] ?? 587, 'fromEmail' => $smtp['from']] : null,
            'asaasFromEnv' => config('orvya.asaas.api_key') ? ['url' => config('orvya.asaas.api_url')] : null,
        ];
    }

    public function validate(int|float $step, mixed $data): array
    {
        $this->assertPending();
        $schema = Schemas::forStep($step);
        if (! $schema) {
            throw Errors::field('step', 'Passo inválido');
        }
        $r = $schema->safeParse($data);
        if (! $r['success']) {
            throw Errors::validation($r['error']->fieldErrors());
        }
        if ($step === 1 && User::admin()->where('email', $r['data']['email'])->exists()) {
            throw Errors::field('email', 'E-mail já cadastrado.');
        }
        if ($step === 2 && ! Plan::admin()->where('code', $r['data']['planCode'])->where('isActive', true)->exists()) {
            throw Errors::field('planCode', 'Selecione um plano.');
        }

        return ['ok' => true];
    }

    public function smtpTest(mixed $data, string $to): array
    {
        $this->assertPending();
        $s = Schemas::smtp()->parse($data);
        $override = config('orvya.smtp.host') ? null : [
            'host' => $s['host'] ?? '', 'port' => $s['port'], 'security' => $s['security'], 'user' => $s['user'] ?? null,
            'password' => $s['password'] ?? null, 'fromName' => $s['fromName'], 'fromEmail' => $s['fromEmail'] ?? '', 'source' => 'settings',
        ];
        try {
            $this->mail->deliver([
                'to' => $to, 'template' => 'smtp.test', 'subject' => 'Teste de e-mail — Orvya',
                'html' => MailTemplates::mailTemplate('smtp.test', 'Envio de teste concluído', '<p>O Orvya conseguiu enviar esta mensagem com a configuração de e-mail informada na instalação.</p><p>Este é um envio de teste. Nenhuma ação é necessária.</p>'),
            ], $override);
        } catch (Throwable $e) {
            throw new AppError(422, 'SMTP_TEST_FAILED', $e->getMessage().($e->getCode() ? ' ('.$e->getCode().')' : ''));
        }

        return ['ok' => true, 'message' => "E-mail de teste enviado para $to"];
    }

    public function asaasTest(string $environment, ?string $apiKey = null): array
    {
        $this->assertPending();
        $key = Js::truthy($apiKey) ? $apiKey : config('orvya.asaas.api_key');
        if (! $key) {
            throw Errors::field('asaas.apiKey', 'Informe a chave de API.');
        }
        AsaasClient::checkKeyEnvironment($key, $environment);

        return AsaasClient::forEnvironment($key, $environment)->test();
    }

    public function complete(Request $req, mixed $body): array
    {
        $this->assertPending();
        $r = Schemas::install()->safeParse($body ?? Undefined::get());
        if (! $r['success']) {
            /** @var ZodError $error */
            $error = $r['error'];
            throw Errors::validation($error->fieldErrors());
        }
        $d = $r['data'];
        if (User::admin()->where('email', $d['admin']['email'])->exists()) {
            throw Errors::field('admin.email', 'E-mail já cadastrado.');
        }
        $passwordHash = AuthService::hashPassword($d['admin']['password']);
        ['user' => $user, 'tenant' => $tenant] = Db::adminTx(function () use ($req, $d, $passwordHash) {
            $count = InstallationState::admin()->where('id', 1)->whereNull('completedAt')->update(['completedAt' => Carbon::now()]);
            if ($count === 0) {
                throw new AppError(409, 'INSTALL_ALREADY_COMPLETED', 'A instalação já foi concluída.');
            }
            // O UPDATE acima travou a instalação. Revalide a assinatura caso o token tenha girado após o controller.
            $this->assertInstallCookie($req);
            $user = User::admin()->create([
                'email' => $d['admin']['email'], 'name' => $d['admin']['name'], 'passwordHash' => $passwordHash, 'passwordChangedAt' => Carbon::now(),
                'platformRole' => 'SUPER_ADMIN', 'platformAreas' => Permissions::PLATFORM_AREAS, 'platformRoleGrantedAt' => Carbon::now(),
            ]);
            UserPreference::admin()->create(AuthService::defaultPreferences($user->id));
            $document = $d['tenant']['document'] ?? null;
            $tenant = $this->tenants->create([
                'name' => $d['tenant']['name'],
                'document' => Js::truthy($document) ? Validators::cleanCpfCnpj($document) : null,
                'planCode' => $d['tenant']['planCode'],
                'cycle' => $d['tenant']['cycle'],
                'complimentary' => $d['tenant']['complimentary'],
                'owner' => ['userId' => $user->id, 'canAccessFinancial' => $d['membership']['canAccessFinancial'], 'canAccessHonoraries' => $d['membership']['canAccessHonoraries']],
            ]);
            $settings = [['app.url', $d['settings']['appUrl']]];
            $smtp = $d['settings']['smtp'];
            $asaas = $d['settings']['asaas'];
            if (! config('orvya.smtp.host') && ! $smtp['skip']) {
                $settings[] = ['mail.smtp', [
                    'host' => $smtp['host'] ?? null, 'port' => $smtp['port'], 'security' => $smtp['security'], 'user' => $smtp['user'] ?? null,
                    'passwordEnc' => Js::truthy($smtp['password'] ?? null) ? Crypto::encrypt($smtp['password']) : null,
                    'fromName' => $smtp['fromName'], 'fromEmail' => $smtp['fromEmail'] ?? null,
                ]];
            }
            if ($asaas['environment'] !== 'NONE' && Js::truthy($asaas['apiKey'] ?? null)) {
                $settings[] = ['billing.asaas', ['environment' => $asaas['environment'], 'apiKeyEnc' => Crypto::encrypt($asaas['apiKey']), 'keyLast4' => mb_substr($asaas['apiKey'], -4), 'registerWebhook' => $asaas['registerWebhook']]];
            }
            foreach ($settings as [$key, $value]) {
                GlobalSetting::upsertOne(['key' => $key], ['value' => $value, 'updatedBy' => $user->id], ['value' => $value, 'updatedBy' => $user->id], 'admin');
            }
            InstallationState::admin()->where('id', 1)->update(['firstSuperAdminId' => $user->id, 'firstTenantId' => $tenant->id, 'installTokenHash' => null]);
            $ctx = Ctx::get();
            $ctx->userId = $user->id;
            $ctx->platformRole = 'SUPER_ADMIN';
            $this->audit->log(['action' => 'install.complete', 'entity' => 'InstallationState', 'entityId' => '1', 'tenantId' => null, 'after' => ['admin' => ['name' => $d['admin']['name'], 'email' => $d['admin']['email']], 'tenant' => $d['tenant'], 'appUrl' => $d['settings']['appUrl']]]);

            return ['user' => $user, 'tenant' => $tenant];
        });
        $this->state->markCompleted();
        // O webhook da plataforma no Asaas é registrado em segundo plano: uma falha da API não impede a instalação, e o
        // Super Admin registra de novo em Integrações › Asaas.
        $asaas = $d['settings']['asaas'];
        if ($asaas['environment'] !== 'NONE' && Js::truthy($asaas['apiKey'] ?? null) && $asaas['registerWebhook']) {
            $this->jobs->enqueue('asaas.webhook.register');
        }
        ResponseCookies::queue(Cookie::create(self::INSTALL_COOKIE)->withValue('')->withExpires(1)->withPath(self::INSTALL_PATH));
        $this->sessions->create($req, ['userId' => $user->id, 'tenantId' => $tenant->id]);

        return ['redirectTo' => '/superadmin'];
    }
}
