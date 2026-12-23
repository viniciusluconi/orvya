<?php

namespace App\Modules\Auth;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Http\Controller;
use App\Core\Http\ResponseCookies;
use App\Core\Services\AuditService;
use App\Core\Services\FeatureAccess;
use App\Core\Services\MailService;
use App\Core\Services\MailTemplates;
use App\Core\Services\RateLimitService;
use App\Core\Services\SessionService;
use App\Core\Services\SettingsService;
use App\Core\Shared\Origin;
use App\Core\Shared\Password;
use App\Core\Shared\Permissions;
use App\Core\Support\Crypto;
use App\Core\Support\Js;
use App\Core\Support\MemberIdentity;
use App\Core\Support\PasswordResetIssue;
use App\Core\Support\Phone;
use App\Core\Support\PreferenceView;
use App\Models\InstallationState;
use App\Models\Membership;
use App\Models\PasswordResetToken;
use App\Models\PendingSignup;
use App\Models\Plan;
use App\Models\Session;
use App\Models\Tenant;
use App\Models\User;
use App\Models\UserPreference;
use App\Modules\Marketing\AttributionService;
use App\Modules\Marketing\MarketingEvents;
use App\Modules\Odsign\OdsignProvisioningService;
use App\Modules\Plans\CommercialOffer;
use App\Modules\Subscription\BillingUtil;
use App\Modules\Superadmin\Libredesk\LibredeskSyncService;
use App\Modules\Tenants\PlanLimitsService;
use App\Modules\Tenants\TenantProvisioningService;
use App\Modules\Tenants\TenantsService;
use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as Database;
use stdClass;
use Symfony\Component\HttpFoundation\Cookie;
use Throwable;

/** Autenticação, sessões, convites e cadastro de escritório. */
class AuthService
{
    private const HASH_OPTIONS = ['memory_cost' => 65536, 'time_cost' => 3, 'threads' => 1];

    private const LOCK_STEPS_MIN = [1, 5, 15];

    /**
     * Tentativas por e-mail + IP: a trava nasce do par, exista a conta ou não. O teto por e-mail ainda prende
     * o titular em qualquer IP quando há força bruta distribuída; a saída é o reset de senha, o Google ou o
     * "Desbloquear" do painel, que limpa as duas chaves.
     */
    private const LOGIN_PAIR_MAX = 5;

    private const LOGIN_PAIR_WINDOW_S = 15 * 60;

    /** Teto por e-mail, somando todos os IPs, para que trocar de IP não libere força bruta distribuída. */
    private const LOGIN_EMAIL_MAX = 50;

    private const LOGIN_EMAIL_WINDOW_S = 3600;

    private const PASSWORD_CHECK_MAX = 10;

    private const PASSWORD_CHECK_WINDOW_S = 15 * 60;

    private const INVALID = 'E-mail ou senha inválidos';

    private const SIGNUP_EXISTS = 'Este e-mail já possui cadastro. Entre com sua senha.';

    /** Recusa única do código da recuperação: inexistente, usado, vencido, bloqueado ou errado respondem igual. */
    private const RESET_CODE_INVALID = 'Código inválido ou expirado. Confira os seis dígitos ou solicite um novo código.';

    /** Código da recuperação pela tela: o e-mail também leva o link e os dois valem 1 hora. */
    private const RESET_EMAIL_TTL_MS = 3600000;

    /** Tentativas por código (cadastro e recuperação de senha). */
    private const MAX_CODE_ATTEMPTS = 5;

    /**
     * Hash descartável com os mesmos parâmetros: e-mail inexistente, conta sem senha e conta com senha fazem o mesmo
     * trabalho de verificação. No PHP-FPM não há processo persistente para memoizar o hash como o original fazia;
     * calcular um novo a cada requisição dobraria o custo só desse caminho e criaria justamente a diferença de tempo
     * que o decoy evita. O valor é o hash de 256 bits aleatórios descartados e não autentica ninguém (`known` é falso).
     */
    private const DECOY_HASH = '$argon2id$v=19$m=65536,t=3,p=1$UmlwZFVneGQvWXR4Nm5waQ$Gtrg3Gf+jq09psW0pytfVqKV6rnnZkgjWptnqB3nGac';

    public function __construct(
        private SessionService $sessions,
        private RateLimitService $rate,
        private AuditService $audit,
        private MailService $mail,
        private SettingsService $settings,
        private PlanLimitsService $limits,
        private TenantsService $tenants,
        private TenantProvisioningService $provisioning,
    ) {}

    public static function hashPassword(string $password): string
    {
        return password_hash($password, PASSWORD_ARGON2ID, self::HASH_OPTIONS);
    }

    /** Contas migradas do Orvya antigo guardam bcrypt ($2a/$2b/$2y); o login por senha regrava o hash em argon2id. */
    public static function isLegacyPasswordHash(string $hash): bool
    {
        return preg_match('/^\$2[aby]\$/', $hash) === 1;
    }

    private static function hasVerifiableHash(string $hash): bool
    {
        return preg_match('/^\$(argon2|2[aby]\$)/', $hash) === 1;
    }

    /** A migração nem sempre trouxe a data da senha. No cadastro só com Google ou só com a Apple o hash é aleatório. */
    public static function hasOwnPassword(User $user): bool
    {
        return $user->passwordChangedAt !== null || (! $user->googleSub && ! self::signedUpWithApple($user) && self::hasVerifiableHash($user->passwordHash));
    }

    /**
     * No cadastro pela Apple, o vínculo nasce junto com a confirmação do e-mail. Vínculo posterior foi feito em Meu perfil, que
     * exige a senha mas até 12/2026 não gravava a data dela: a conta migrada que ligou a Apple continua com senha própria.
     */
    private static function signedUpWithApple(User $user): bool
    {
        $signedUpAt = $user->emailVerifiedAt ?? $user->createdAt;

        return $user->appleSub && ! $user->appleLinkedAt?->gt($signedUpAt->copy()->addMinute());
    }

    public static function verifyPassword(string $hash, string $password): bool
    {
        if (! self::hasVerifiableHash($hash)) {
            return false;
        }

        return password_verify($password, $hash);
    }

    /** Chaves de limite do login, compartilhadas com o desbloqueio do painel (users-admin). */
    public static function loginEmailRateKey(string $emailHash): string
    {
        return "login:email:$emailHash";
    }

    public static function loginPairRatePrefix(string $emailHash): string
    {
        return "login:pair:$emailHash:";
    }

    /** 256 bits aleatórios: o token do feed iCal dispensa senha e vale até ser girado. */
    public static function newIcalToken(): string
    {
        return Crypto::token(32);
    }

    /** @return array<string, mixed> */
    public static function defaultPreferences(string $userId): array
    {
        return [
            'userId' => $userId,
            'icalToken' => self::newIcalToken(),
            'notificationPrefs' => [
                'dailyDigest' => 'BUSINESS_DAYS',
                'dailyReport' => 'BUSINESS_DAYS',
                'email' => ['tasks' => true, 'deadlines' => true, 'hearings' => true, 'events' => true, 'publications' => true, 'movements' => false, 'financial' => true],
                'inApp' => ['tasks' => true, 'deadlines' => true, 'hearings' => true, 'events' => true, 'publications' => true, 'movements' => true, 'financial' => true],
            ],
            'widgetsConfig' => ['showActivitiesWidget' => true, 'showLawsuitsWidget' => true, 'showNumbersWidget' => true, 'showRemindersWidget' => true, 'showLawsuitDetailsAtOpen' => true],
        ];
    }

    /** Serializa a confirmação de identidade com mudanças de credenciais e abertura de sessão. */
    public function lockIdentity(string $userId): User
    {
        Db::admin()->select('SELECT "id" FROM "User" WHERE "id" = ? FOR UPDATE', [$userId]);

        return User::admin()->findOrFail($userId);
    }

    /** Chamado após lockIdentity: mantém sessão/revogação na mesma ordem das mudanças de credenciais. */
    public function lockSession(string $userId, ?string $sessionId): ?Session
    {
        if (! $sessionId) {
            return null;
        }
        Db::admin()->select('SELECT "id" FROM "Session" WHERE "id" = ? FOR UPDATE', [$sessionId]);
        $session = Session::admin()->with('user')->find($sessionId);
        $now = Carbon::now();
        if (! $session || $session->userId !== $userId || ! $session->user->isActive || $session->revokedAt || $session->expiresAt->lte($now) || $session->absoluteExpiresAt->lte($now)) {
            return null;
        }
        if ($session->impersonatedBy) {
            if ($session->parentSessionId) {
                Db::admin()->select('SELECT "id" FROM "Session" WHERE "id" = ? FOR UPDATE', [$session->parentSessionId]);
            }
            if (! $this->sessions->canImpersonate($session, $now)) {
                return null;
            }
        }

        return $session;
    }

    /** @return array{redirectTo: string} */
    public function login(Request $req, string $email, string $password, bool $remember): array
    {
        $security = $this->settings->get('security', []);
        $security = is_array($security) ? $security : [];
        $ipMax = Js::number($security['loginIpMax'] ?? null);
        $ipWindow = Js::number($security['loginIpWindowMinutes'] ?? null);
        $this->rate->hit('login:ip:'.$req->ip(), Js::truthy($ipMax) ? (int) $ipMax : 10, (Js::truthy($ipWindow) ? (int) $ipWindow : 5) * 60);
        $this->assertLoginAllowed($req, $email);
        $user = User::admin()->where('email', mb_strtolower($email, 'UTF-8'))->first();
        $known = $user && self::hasVerifiableHash($user->passwordHash);
        $matches = self::verifyPassword($known ? $user->passwordHash : self::DECOY_HASH, $password);
        $ok = $known && $matches && $user->isActive;
        if (! $user || ! $ok) {
            if ($user) {
                Db::adminTx(function () use ($user) {
                    $current = $this->lockIdentity($user->id);
                    // Contador e prazo só informam o painel: quem bloqueia é assertLoginAllowed, por e-mail + IP.
                    $fails = $current->failedLoginCount + 1;
                    $step = $fails >= 5 ? self::LOCK_STEPS_MIN[min($fails - 5, 2)] : 0;
                    User::admin()->where('id', $user->id)->update(['failedLoginCount' => $fails, 'lockedUntil' => $step ? Carbon::now()->addMinutes($step) : null]);
                });
                Ctx::get()->userId = $user->id;
                $this->audit->log(['action' => 'auth.login.failed', 'entity' => 'User', 'entityId' => $user->id, 'tenantId' => null]);
            }
            throw new AppError(401, 'INVALID_CREDENTIALS', self::INVALID);
        }
        if (self::isLegacyPasswordHash($user->passwordHash)) {
            $passwordHash = self::hashPassword($password);
            $upgraded = User::admin()->where('id', $user->id)->where('passwordHash', $user->passwordHash)->update(['passwordHash' => $passwordHash]);
            if ($upgraded) {
                $user->passwordHash = $passwordHash;
                LibredeskSyncService::passwordChanged($user->id);
            } else {
                // Outra requisição regravou o hash antes: confere a senha contra o hash vigente para não recusar o login certo.
                $stored = (string) User::admin()->where('id', $user->id)->value('passwordHash');
                if (! self::verifyPassword($stored, $password)) {
                    throw new AppError(401, 'INVALID_CREDENTIALS', self::INVALID);
                }
                $user->passwordHash = $stored;
            }
        }
        $started = $this->startSession($req, $user, $remember, 'PASSWORD');
        // Um escritório inteiro sai pelo mesmo IP: quem acerta a senha não gasta as tentativas dos colegas.
        $this->rate->refund('login:ip:'.$req->ip());
        $this->clearLoginAttempts($req, $email);

        return $started;
    }

    private function loginPairKey(Request $req, string $email): string
    {
        return self::loginPairRatePrefix(Crypto::sha256(mb_strtolower($email, 'UTF-8'))).$req->ip();
    }

    private function loginEmailKey(string $email): string
    {
        return self::loginEmailRateKey(Crypto::sha256(mb_strtolower($email, 'UTF-8')));
    }

    /** Depois do commit: Redis fora não pode transformar um login ou reset concluído em erro; a janela expira sozinha. */
    private function clearLoginAttempts(Request $req, string $email): void
    {
        foreach ([$this->loginPairKey($req, $email), $this->loginEmailKey($email)] as $key) {
            try {
                $this->rate->reset($key);
            } catch (Throwable) {
                // A janela expira sozinha.
            }
        }
    }

    /** Conta toda tentativa antes de consultar o usuário; o login certo zera o par. */
    private function assertLoginAllowed(Request $req, string $email): void
    {
        try {
            $this->rate->hit($this->loginPairKey($req, $email), self::LOGIN_PAIR_MAX, self::LOGIN_PAIR_WINDOW_S);
            $this->rate->hit($this->loginEmailKey($email), self::LOGIN_EMAIL_MAX, self::LOGIN_EMAIL_WINDOW_S);
        } catch (AppError $e) {
            if ($e->status === 429) {
                throw new AppError(429, 'ACCOUNT_LOCKED', 'Muitas tentativas. Aguarde alguns minutos antes de tentar novamente.');
            }
            throw $e;
        }
    }

    /**
     * Regras de acesso comuns ao login por senha e pelo Google: escritório ativo (último usado),
     * Portal do Cliente ou painel da plataforma; sem vínculo ativo responde NO_ACTIVE_MEMBERSHIP.
     *
     * @return array{redirectTo: string}
     */
    public function startSession(Request $req, User $user, bool $remember, string $method): array
    {
        $writeCookie = static function (): void {};
        ['tenantId' => $tenantId, 'kind' => $kind, 'session' => $session] = Db::adminTx(function () use ($req, $user, $remember, $method, &$writeCookie) {
            $current = $this->lockIdentity($user->id);
            $sameIdentity = match ($method) {
                'PASSWORD' => $current->passwordHash === $user->passwordHash,
                'APPLE' => $user->appleSub && $current->appleSub === $user->appleSub,
                default => $user->googleSub && $current->googleSub === $user->googleSub,
            };
            if (! $current->isActive || ! $sameIdentity) {
                throw new AppError(401, 'INVALID_CREDENTIALS', self::INVALID);
            }

            return $this->openLoginSession($current, $req, $remember, $method, function (Closure $write) use (&$writeCookie) {
                $writeCookie = $write;
            });
        });
        $writeCookie();
        $ctx = Ctx::get();
        $ctx->userId = $user->id;
        $ctx->tenantId = $tenantId ?: null;
        $ctx->sessionId = $session->id;
        $this->audit->log(['action' => 'auth.login', 'entity' => 'User', 'entityId' => $user->id, 'after' => ['method' => $method]]);

        return ['redirectTo' => $kind === 'PORTAL' ? '/portal' : ($tenantId ? '/app/workspace' : '/superadmin')];
    }

    /** Com o bloqueio do modo manutenção, só administradores da plataforma abrem novas sessões. As abertas seguem válidas. */
    private function assertAccessOpen(string $platformRole): void
    {
        if ($platformRole !== 'NONE') {
            return;
        }
        $maintenance = $this->settings->get('maintenance', ['enabled' => false]);
        if (is_array($maintenance) && ! empty($maintenance['enabled']) && ! empty($maintenance['blockNonAdminLogin'])) {
            $message = isset($maintenance['message']) && is_string($maintenance['message']) ? Js::trim($maintenance['message']) : '';
            throw new AppError(503, 'MAINTENANCE', $message !== '' ? $message : 'A plataforma está em manutenção. Tente novamente em instantes.');
        }
    }

    /** Identidade já travada: todos os meios de login aplicam os mesmos vínculos e cookies. @return array{tenantId: ?string, kind: string, session: Session} */
    private function openLoginSession(User $current, Request $req, bool $remember, string $method, Closure $deferCookie): array
    {
        $this->assertAccessOpen($current->platformRole);
        $tenantId = $this->pickTenant($current->id, $current->lastTenantId);
        $kind = 'APP';
        if (! $tenantId && $current->platformRole === 'NONE') {
            $portal = Membership::admin()->where('userId', $current->id)->where('isCustomerPortal', true)->where('status', 'ACTIVE')->whereHas('tenant', static fn ($q) => $q->whereNull('deletedAt'))->first();
            if (! $portal) {
                throw new AppError(403, 'NO_ACTIVE_MEMBERSHIP', 'Seu acesso está desativado. Procure o administrador do escritório.');
            }
            $tenantId = $portal->tenantId;
            $kind = 'PORTAL';
        }
        User::admin()->where('id', $current->id)->update(['lastLoginAt' => Carbon::now()] + ($method !== 'GOOGLE' ? ['failedLoginCount' => 0, 'lockedUntil' => null] : []));
        $session = $this->sessions->create($req, ['userId' => $current->id, 'tenantId' => $tenantId, 'remember' => $remember, 'kind' => $kind], $deferCookie);

        return ['tenantId' => $tenantId, 'kind' => $kind, 'session' => $session];
    }

    /**
     * Escritório da nova sessão: o último usado, se ainda estiver disponível. Escritório em modo somente leitura (teste
     * encerrado, suspenso ou cancelado) bloqueia quem não é administrador (AuthGuard, TENANT_BLOCKED) e a tela de
     * bloqueio só oferece "Sair": ele só é escolhido quando não há outro, senão a pessoa voltaria sempre a ele.
     */
    public function pickTenant(string $userId, ?string $preferred = null): ?string
    {
        $memberships = Membership::admin()->where('userId', $userId)->where('status', 'ACTIVE')->where('isCustomerPortal', false)
            ->whereHas('tenant', static fn ($q) => $q->whereNull('deletedAt'))->with('tenant:id,status,trialEndsAt')->orderBy('createdAt')->get();
        $now = Carbon::now();
        $usable = $memberships->filter(static fn (Membership $m) => $m->isAdmin || ! ($m->tenant->status === 'SUSPENDED' || $m->tenant->status === 'CANCELED'
            || ($m->tenant->status === 'TRIAL' && $m->tenant->trialEndsAt && $m->tenant->trialEndsAt->lt($now))));

        return ($usable->firstWhere('tenantId', $preferred) ?? $usable->first() ?? $memberships->firstWhere('tenantId', $preferred) ?? $memberships->first())?->tenantId;
    }

    /** Payload de /auth/me: o contrato consumido pela SPA (`Me`, em apps/web/src/lib/auth.tsx). */
    public function me(): array
    {
        $c = Ctx::get();
        $user = User::admin()->with('preferences')->findOrFail($c->userId);
        $session = $c->sessionId ? Session::admin()->find($c->sessionId) : null;
        $restricted = $c->impersonatedBy || $session?->kind === 'PORTAL';
        $memberships = $restricted ? collect() : Membership::admin()->where('userId', $c->userId)->where('status', 'ACTIVE')->where('isCustomerPortal', false)
            ->whereHas('tenant', static fn ($q) => $q->whereNull('deletedAt'))->with('tenant:id,name,status')->get();
        $office = $c->tenantId ? Tenant::admin()->with('subscription.plan')->findOrFail($c->tenantId) : null;
        $install = InstallationState::admin()->where('id', 1)->first(['firstSuperAdminId']);
        $tenant = null;
        $plan = null;
        if ($office) {
            $daysLeft = $office->trialEndsAt ? max(0, (int) ceil(($office->trialEndsAt->getTimestampMs() - Js::now()) / 86400000)) : null;
            $readOnly = $office->status === 'SUSPENDED' || $office->status === 'CANCELED' || ($office->status === 'TRIAL' && $daysLeft === 0);
            // O cliente do Portal não vê o plano, o consumo nem a assinatura do escritório com o Orvya: o portal só usa o
            // escritório para a identidade da sessão (X-Orvya-Context).
            $tenant = $session?->kind === 'PORTAL'
                ? ['id' => $office->id, 'name' => $office->name, 'status' => null, 'trialEndsAt' => null, 'trialDaysLeft' => null, 'readOnly' => $readOnly, 'subscriptionStatus' => null]
                : [
                    'id' => $office->id,
                    'name' => $office->name,
                    'status' => $office->status,
                    'trialEndsAt' => $office->trialEndsAt,
                    'trialDaysLeft' => $office->status === 'TRIAL' ? $daysLeft : null,
                    'readOnly' => $readOnly,
                    'subscriptionStatus' => $office->subscription?->status,
                ];
            $plan = $session?->kind === 'PORTAL' ? null : $this->limits->summaries([$office])[$office->id];
        }
        $features = FeatureAccess::forPlan((array) ($office?->subscription?->plan?->features ?? []));
        // Atendimento do suporte do Orvya (Super Admin › Atendimento): a SPA só mostra o menu quando a chave vem `true`,
        // então uma API anterior ao módulo não exibe o item.
        if ($user->platformRole !== 'NONE') {
            // Git pelo painel (Super Admin › Repositório): só onde as rotas existem (desenvolvimento).
            if (config('orvya.git_panel_enabled')) {
                $features['gitPanel'] = true;
            }
        }
        $isPrimary = $install?->firstSuperAdminId === $user->id;
        $preferences = $user->preferences ? PreferenceView::forContext($user->preferences, ! $restricted) : null;

        return [
            'sessionKind' => $session?->kind ?? 'APP',
            'user' => [
                'id' => $user->id, 'name' => $user->name, 'nickname' => $user->nickname, 'email' => $user->email,
                'welcomeOabPending' => $user->welcomeOabPending, 'platformRole' => $user->platformRole,
                'platformAreas' => $isPrimary ? Permissions::PLATFORM_AREAS : $user->platformAreas,
                'isPrimarySuperAdmin' => $isPrimary,
                // Super Admin › CLI (docs/modulos/cli.md): ligada por pessoa, nunca pelo perfil, e só publicada a quem a tem.
                ...($user->cliAccess && ! $c->impersonatedBy ? ['cliAccess' => true] : []),
                'hasPhoto' => Js::truthy($user->photoKey),
                'hasPassword' => self::hasOwnPassword($user),
                'phone' => $user->phone,
                // Confirmação por SMS anterior à remoção (11/2026), só informativa: o celular vale confirmado ou não.
                'phoneVerifiedAt' => $user->phone ? $user->phoneVerifiedAt : null,
                'google' => $user->googleSub ? ['email' => $user->googleEmail, 'linkedAt' => $user->googleLinkedAt] : null,
                'apple' => $user->appleSub ? ['email' => $user->appleEmail, 'linkedAt' => $user->appleLinkedAt] : null,
            ],
            'tenant' => $tenant,
            'membership' => $c->member,
            'memberships' => $memberships->map(static fn ($m) => ['tenantId' => $m->tenantId, 'tenantName' => $m->tenant->name, 'tenantStatus' => $m->tenant->status])->all(),
            'impersonation' => $session?->impersonatedBy ? ['by' => $session->impersonatedBy, 'mode' => $session->impersonationMode, 'endsAt' => $session->impersonationEndsAt, 'reason' => $session->impersonationReason] : null,
            'plan' => $plan,
            'features' => $features === [] ? new stdClass : $features,
            // O token do feed é credencial permanente do usuário: não pode sair em sessão de impersonação.
            'preferences' => $preferences,
            // A versão em execução, e não a gravada no banco: publicações feitas fora do Super Admin não atualizam o registro.
            'appVersion' => config('orvya.app_version'),
            // Chat do suporte (Libredesk desde 10/12/2026; antes o Chatwoot): no app dos escritórios e no Super Admin
            // (desde 04/12/2026), na própria sessão — nunca no portal do cliente nem em impersonação.
            'supportChat' => ($session?->kind ?? 'APP') === 'APP' && ! $c->impersonatedBy ? SupportChat::for($user) : null,
        ];
    }

    public function switchTenant(string $tenantId, ?string $expected = null): void
    {
        $c = Ctx::get();
        if ($c->impersonatedBy) {
            throw Errors::forbidden('Encerre a impersonação antes de trocar de escritório.');
        }
        Db::adminTx(function () use ($c, $tenantId, $expected) {
            $user = $this->lockIdentity($c->userId);
            $session = $this->lockSession($user->id, $c->sessionId);
            if (! $session || $session->kind !== 'APP' || $session->impersonatedBy) {
                throw Errors::unauthenticated();
            }
            SessionService::assertContext($session, $expected);
            $m = Membership::admin()->where('tenantId', $tenantId)->where('userId', $user->id)->with('tenant:id,deletedAt')->first();
            if (! $m || $m->status !== 'ACTIVE' || $m->isCustomerPortal || $m->tenant->deletedAt) {
                throw Errors::notFound('Escritório não encontrado.');
            }
            $session->update(['tenantId' => $tenantId]);
            $user->update(['lastTenantId' => $tenantId]);
            $this->provisioning->ensureUserDefaults($tenantId, $user->id);
        });
    }

    public function logout(Request $req): void
    {
        $id = $this->sessions->idFromRequest($req);
        if ($id) {
            $s = Session::admin()->find($id);
            if ($s) {
                SessionService::assertContext($s, $req->headers->get('X-Orvya-Context'));
            }
            if ($s?->impersonatedBy) {
                // Sair da filha não pode deixar a sessão do painel viva com o cookie restrito ao retorno.
                if (! $s->revokedAt) {
                    $this->sessions->endImpersonation($s, $this->audit, true);
                }
                ResponseCookies::queue(Cookie::create(SessionService::PARENT_COOKIE)->withValue('')->withExpires(1)->withPath(SessionService::PARENT_PATH));
            } else {
                $this->sessions->revoke($id);
                if ($s) {
                    Ctx::get()->userId = $s->userId;
                    $this->audit->log(['action' => 'auth.logout', 'entity' => 'User', 'entityId' => $s->userId, 'tenantId' => $s->tenantId]);
                }
            }
        }
        $this->sessions->clear();
    }

    /**
     * Recuperação pela tela: o código segue por e-mail, que também traz o link. A resposta tem sempre o mesmo
     * formato, exista a conta ou não.
     *
     * @return array{token: string, expiresAt: Carbon, resendAt: Carbon}
     */
    public function forgotPassword(Request $req, string $email): array
    {
        $emailHash = Crypto::sha256(mb_strtolower($email, 'UTF-8'));
        $this->rate->hit('forgot:ip:'.$req->ip(), 5, 900);
        $this->rate->hit("forgot:email:$emailHash", 10, 3600);
        try {
            $this->rate->hit("forgot:cooldown:EMAIL:$emailHash", 1, 60);
        } catch (AppError $e) {
            throw $e->status === 429 ? new AppError(429, 'RESET_RESEND_WAIT', 'Aguarde um minuto entre os envios de código.') : $e;
        }
        $token = Crypto::token();
        $now = Carbon::now();
        $this->sendPasswordReset($email, $token);

        return [
            'token' => $token,
            'expiresAt' => $now->copy()->addMilliseconds(self::RESET_EMAIL_TTL_MS),
            'resendAt' => $now->copy()->addMilliseconds(60000),
        ];
    }

    /**
     * Envia por e-mail o link (e, com `requestToken`, o código) ao titular, sem revelar se a conta existe. Quem chama
     * aplica os limites.
     */
    public function sendPasswordReset(string $email, ?string $requestToken = null): void
    {
        $user = User::admin()->where('email', mb_strtolower($email, 'UTF-8'))->first();
        if (! $user || ! $user->isActive) {
            return;
        }
        $token = Crypto::token(32);
        $code = $requestToken ? self::randomCode() : null;
        $requestHash = $requestToken ? Crypto::sha256($requestToken) : null;
        $issued = PasswordResetIssue::forIdentity($user, [
            'tokenHash' => Crypto::sha256($token), 'channel' => 'EMAIL',
            'requestTokenHash' => $requestHash, 'codeHash' => $code ? $this->verificationHash("reset:$requestHash", $code) : null,
            'expiresAt' => Carbon::now()->addMilliseconds(self::RESET_EMAIL_TTL_MS),
        ]);
        if (! $issued) {
            return;
        }
        $url = config('orvya.app_url').'/reset-password/'.$token;
        $codeHtml = $code ? '<p>Se preferir, informe este código na tela de recuperação de senha:</p>'.MailTemplates::mailCode($code) : '';
        $this->mail->send([
            'to' => $user->email,
            'template' => 'password.reset',
            'subject' => 'Redefinição de senha — Orvya',
            'html' => MailTemplates::mailTemplate('password.reset', 'Redefina sua senha', '<p>Olá, '.MailTemplates::escapeHtml($user->name).'.</p><p>Recebemos uma solicitação para redefinir a senha da sua conta. Use o botão abaixo para escolher uma nova senha.</p>'.$codeHtml.'<p>'.($code ? 'O link e o código são válidos por <strong>1 hora</strong> e podem ser usados uma única vez.' : 'O link é válido por <strong>1 hora</strong> e pode ser usado uma única vez.').'</p><p>Se não fez esta solicitação, ignore esta mensagem. Sua senha permanecerá a mesma.</p><p>Se o link expirar, solicite uma nova redefinição na tela de acesso.</p>', ['label' => 'Redefinir senha', 'url' => $url]),
        ]);
    }

    public function resetPassword(Request $req, string $token, string $password): void
    {
        $invalid = static fn () => Errors::rule('TOKEN_INVALID', 'Link inválido ou expirado. Solicite uma nova redefinição.');
        $row = PasswordResetToken::admin()->where('tokenHash', Crypto::sha256($token))->first();
        if (! $row || $row->usedAt || $row->expiresAt->lt(Carbon::now())) {
            throw $invalid();
        }
        $this->completePasswordReset($req, $row, $password, $invalid);
    }

    /**
     * Recuperação pela tela: token do pedido + código de seis dígitos (cinco tentativas por pedido).
     *
     * Conta inexistente ou desativada não gera pedido (`sendPasswordReset`): toda recusa sai
     * com o mesmo código e a mesma mensagem, como no código de acesso, para que a conferência do código não revele
     * se o e-mail tem conta. O prazo de cada código a tela já conhece pela resposta de `forgot-password`.
     */
    public function resetPasswordWithCode(Request $req, string $requestToken, string $code, string $password): void
    {
        $requestHash = Crypto::sha256($requestToken);
        $this->rate->hit('reset-code:ip:'.$req->ip(), 40, 600);
        $this->rate->hit("reset-code:$requestHash", 10, 600);
        $invalid = static fn () => new AppError(422, 'RESET_CODE_INVALID', self::RESET_CODE_INVALID);
        $row = Db::adminTx(function () use ($requestHash, $code) {
            Db::admin()->select('SELECT "id" FROM "PasswordResetToken" WHERE "requestTokenHash" = ? FOR UPDATE', [$requestHash]);
            $row = PasswordResetToken::admin()->where('requestTokenHash', $requestHash)->first();
            if (! $row || $row->usedAt || ! $row->codeHash || $row->expiresAt->getTimestampMs() <= Js::now() || $row->attempts >= self::MAX_CODE_ATTEMPTS) {
                return null;
            }
            if (! Crypto::safeEqual($row->codeHash, $this->verificationHash("reset:$requestHash", $code))) {
                // Retorna sem lançar para que a tentativa seja confirmada no banco.
                PasswordResetToken::admin()->where('id', $row->id)->update(['attempts' => Database::raw('"attempts" + 1')]);

                return null;
            }

            return $row;
        });
        if (! $row) {
            throw $invalid();
        }
        $this->completePasswordReset($req, $row, $password, $invalid);
    }

    /** @param  Closure(): AppError  $invalid */
    private function completePasswordReset(Request $req, PasswordResetToken $row, string $password, Closure $invalid): void
    {
        $user = User::admin()->findOrFail($row->userId);
        $problem = Password::passwordProblem($password, $user->email);
        if ($problem) {
            throw Errors::field('password', $problem);
        }
        $passwordHash = self::hashPassword($password);
        Db::adminTx(function () use ($row, $user, $password, $passwordHash, $invalid) {
            // Todos os resgates do usuário seguem User → token; tokens distintos não podem formar um ciclo de locks.
            $current = $this->lockIdentity($user->id);
            // Mesma regra de sendPasswordReset: o token emitido antes da desativação não reativa a credencial.
            if (! $current->isActive) {
                throw $invalid();
            }
            $currentProblem = Password::passwordProblem($password, $current->email);
            if ($currentProblem) {
                throw Errors::field('password', $currentProblem);
            }
            $now = Carbon::now();
            $claimed = PasswordResetToken::admin()->where('id', $row->id)->whereNull('usedAt')->where('expiresAt', '>', $now)->update(['usedAt' => $now]);
            if (! $claimed) {
                throw $invalid();
            }
            // O link e o código do e-mail comprovam o endereço.
            $verified = $row->channel === 'EMAIL' && ! $current->emailVerifiedAt ? ['emailVerifiedAt' => $now] : [];
            User::admin()->where('id', $user->id)->update(['passwordHash' => $passwordHash, 'passwordChangedAt' => $now, 'failedLoginCount' => 0, 'lockedUntil' => null] + $verified);
            PasswordResetToken::admin()->where('userId', $user->id)->whereNull('usedAt')->update(['usedAt' => $now]);
            Session::admin()->where('userId', $user->id)->whereNull('revokedAt')->update(['revokedAt' => $now]);
            $this->rotateIcalToken($user->id);
        });
        LibredeskSyncService::passwordChanged($user->id);
        // Quem comprovou o e-mail não fica preso à trava do próprio IP.
        $this->clearLoginAttempts($req, $user->email);
        Ctx::get()->userId = $user->id;
        $this->audit->log(['action' => 'auth.password.reset', 'entity' => 'User', 'entityId' => $user->id, 'tenantId' => null, 'after' => ['channel' => $row->channel]]);
    }

    /** Assinaturas de calendário param até o usuário copiar o novo endereço em Meu perfil. */
    private function rotateIcalToken(string $userId): void
    {
        UserPreference::admin()->where('userId', $userId)->update(['icalToken' => self::newIcalToken()]);
    }

    /** Convite pendente e utilizável (mesma regra para senha e Google). */
    public function usableInvite(string $token): Membership
    {
        $m = Membership::admin()->where('inviteTokenHash', Crypto::sha256($token))->with(['user', 'tenant:id,name,deletedAt'])->first();
        if (! $m || $m->status !== 'INVITED' || ! $m->user->isActive || $m->tenant->deletedAt || ! $m->inviteExpiresAt || $m->inviteExpiresAt->lt(Carbon::now())) {
            throw Errors::rule('TOKEN_INVALID', 'Convite inválido ou expirado. Peça um novo convite ao administrador.');
        }

        return $m;
    }

    /**
     * Quem já tem conta confirma a senha no convite, sem criar outra. A conta só com a Apple também: o convite não tem o botão
     * da Apple, e criar a senha pelo link entregaria a conta a quem recebeu o convite.
     */
    private static function inviteConfirmsPassword(User $user): bool
    {
        return self::hasOwnPassword($user) || ($user->appleSub && ! $user->googleSub);
    }

    /** @return array<string, mixed> */
    public function inviteInfo(string $token): array
    {
        $m = $this->usableInvite($token);

        return [
            'email' => $m->user->email, 'name' => MemberIdentity::memberName($m, $m->user), 'tenantName' => $m->tenant->name,
            'hasPassword' => self::inviteConfirmsPassword($m->user),
            'requiresGoogle' => ! $m->user->passwordChangedAt && (bool) $m->user->googleSub,
            'portal' => $m->isCustomerPortal,
            // Conta só da Apple: a tela manda definir a senha por e-mail em vez de pedir uma que a pessoa nunca teve.
            'requiresApple' => $m->user->appleSub && ! $m->user->googleSub && ! self::hasOwnPassword($m->user),
        ];
    }

    /** @return array{redirectTo: string} */
    public function acceptInvite(Request $req, string $token, string $name, string $password): array
    {
        $m = $this->usableInvite($token);
        $this->rate->hit("invite:password:user:{$m->userId}", 10, 900);
        $userHasPassword = self::inviteConfirmsPassword($m->user);
        if (! $userHasPassword && $m->user->googleSub) {
            throw Errors::rule('GOOGLE_SIGNIN_REQUIRED', 'Esta conta usa o Google. Aceite com Google ou defina sua senha por e-mail em "Esqueceu a senha?".');
        }
        if (! $userHasPassword) {
            $problem = Password::passwordProblem($password, $m->user->email);
            if ($problem) {
                throw Errors::field('password', $problem);
            }
        } elseif (! self::verifyPassword($m->user->passwordHash, $password)) {
            throw Errors::field('password', 'Senha incorreta. Use a senha da sua conta Orvya existente.');
        }
        $userData = $userHasPassword ? null : ['name' => $name, 'passwordHash' => self::hashPassword($password), 'passwordChangedAt' => Carbon::now()];

        return $this->activateInvite($req, $m, $userData);
    }

    /**
     * Ativa o vínculo do convite (uso único, atômico) e abre a sessão no escritório convidado.
     *
     * @param  array<string, mixed>|null  $userData
     * @param  (Closure(): void)|null  $check  executado dentro da transação
     * @return array{redirectTo: string}
     */
    public function activateInvite(Request $req, Membership $m, ?array $userData, ?Closure $check = null): array
    {
        $writeCookie = static function (): void {};
        $session = Db::adminTx(function () use ($req, $m, $userData, $check, &$writeCookie) {
            $current = $this->lockIdentity($m->userId);
            if (! $current->isActive || $current->email !== $m->user->email || $current->passwordHash !== $m->user->passwordHash || $current->googleSub !== $m->user->googleSub) {
                throw Errors::rule('TOKEN_INVALID', 'Sua conta foi alterada. Abra novamente o convite e confirme sua identidade.');
            }
            if (isset($userData['passwordHash']) && ! $this->isUnclaimedInvitee($current)) {
                throw Errors::field('password', 'Defina a senha da sua conta em "Esqueceu a senha?" e abra o convite novamente.');
            }
            $this->assertAccessOpen($current->platformRole);
            $claimed = Membership::admin()->where('id', $m->id)->where('status', 'INVITED')->where('inviteTokenHash', $m->inviteTokenHash)->where('inviteExpiresAt', '>', Carbon::now())
                ->whereHas('tenant', static fn ($q) => $q->whereNull('deletedAt'))
                ->update(['status' => 'ACTIVE', 'acceptedAt' => Carbon::now(), 'inviteTokenHash' => null, 'inviteExpiresAt' => null]);
            if (! $claimed) {
                throw Errors::rule('TOKEN_INVALID', 'Convite inválido ou expirado. Peça um novo convite ao administrador.');
            }
            if ($check) {
                $check();
            }
            // O aceite abre a sessão: conta como acesso ("Último acesso" do escritório e do painel).
            User::admin()->where('id', $m->userId)->update(($userData ?? []) + ['lastLoginAt' => Carbon::now()]);
            if (! $m->isCustomerPortal) {
                $this->provisioning->ensureUserDefaults($m->tenantId, $m->userId);
            }

            return $this->sessions->create($req, ['userId' => $m->userId, 'tenantId' => $m->tenantId, 'kind' => $m->isCustomerPortal ? 'PORTAL' : 'APP'], function (Closure $write) use (&$writeCookie) {
                $writeCookie = $write;
            });
        });
        $writeCookie();
        $ctx = Ctx::get();
        $ctx->userId = $m->userId;
        $ctx->tenantId = $m->tenantId;
        $ctx->sessionId = $session->id;
        $this->audit->log(['action' => 'membership.invite.accepted', 'entity' => 'Membership', 'entityId' => $m->id]);

        return ['redirectTo' => $m->isCustomerPortal ? '/portal' : '/app/workspace'];
    }

    public function changePassword(string $currentPassword, string $newPassword): void
    {
        $c = Ctx::get();
        $this->limitPasswordCheck($c->userId);
        $user = User::admin()->findOrFail($c->userId);
        if (! self::verifyPassword($user->passwordHash, $currentPassword)) {
            throw Errors::field('currentPassword', self::hasOwnPassword($user) ? 'Senha atual incorreta.' : 'Sua conta ainda não tem senha. Saia e defina uma em "Esqueceu a senha?", na tela de login.');
        }
        $problem = Password::passwordProblem($newPassword, $user->email);
        if ($problem) {
            throw Errors::field('newPassword', $problem);
        }
        $passwordHash = self::hashPassword($newPassword);
        Db::adminTx(function () use ($user, $c, $passwordHash) {
            $current = $this->lockIdentity($user->id);
            $session = $this->lockSession($user->id, $c->sessionId);
            if (! $session || $current->passwordHash !== $user->passwordHash) {
                throw Errors::unauthenticated();
            }
            $now = Carbon::now();
            User::admin()->where('id', $user->id)->update(['passwordHash' => $passwordHash, 'passwordChangedAt' => $now]);
            // A impersonação própria depende do pai revalidado em lockSession para continuar e retornar ao painel.
            $keep = [$session->id];
            if ($session->impersonatedBy === $user->id && $session->parentSessionId) {
                $keep[] = $session->parentSessionId;
            }
            Session::admin()->where('userId', $user->id)->whereNull('revokedAt')->whereNotIn('id', $keep)->update(['revokedAt' => $now]);
            PasswordResetToken::admin()->where('userId', $user->id)->whereNull('usedAt')->update(['usedAt' => $now]);
            $this->rotateIcalToken($user->id);
        });
        $this->audit->log(['action' => 'auth.password.change', 'entity' => 'User', 'entityId' => $user->id]);
        LibredeskSyncService::passwordChanged($user->id);
    }

    /**
     * Celular da conta em Meu perfil, sem confirmação por SMS (removida em 11/2026). Trocar o número apaga a confirmação
     * antiga, que não vale para o número novo.
     *
     * @return array{phone: string}
     */
    public function updatePhone(string $phone): array
    {
        $c = Ctx::get();
        if ($c->impersonatedBy) {
            throw Errors::forbidden('Encerre a impersonação antes de alterar o celular.');
        }
        $previous = Db::adminTx(function () use ($c, $phone) {
            $current = $this->lockIdentity($c->userId);
            if ($current->phone !== $phone) {
                User::admin()->where('id', $current->id)->update(['phone' => $phone, 'phoneVerifiedAt' => null]);
            }

            return $current->phone;
        });
        if ($previous !== $phone) {
            $this->audit->log([
                'action' => 'auth.phone.changed', 'entity' => 'User', 'entityId' => $c->userId, 'tenantId' => null,
                'before' => $previous ? ['phoneLast4' => Phone::last4($previous)] : null, 'after' => ['phoneLast4' => Phone::last4($phone)],
            ]);
        }

        return ['phone' => $phone];
    }

    /** Confirmação de senha em rota autenticada: sessão roubada não vira oráculo de força bruta. */
    public function limitPasswordCheck(string $userId): void
    {
        $this->rate->hit("pwcheck:user:$userId", self::PASSWORD_CHECK_MAX, self::PASSWORD_CHECK_WINDOW_S);
    }

    /** @return list<array<string, mixed>> */
    public function listSessions(): array
    {
        $c = Ctx::get();
        $rows = Session::admin()->where('userId', $c->userId)->whereNull('revokedAt')->where('expiresAt', '>', Carbon::now())->whereNull('impersonatedBy')->orderByDesc('lastSeenAt')->get();

        return $rows->map(static fn ($s) => [
            'id' => substr($s->id, 0, 16), 'ip' => $s->ip, 'userAgent' => $s->userAgent, 'createdAt' => $s->createdAt, 'lastSeenAt' => $s->lastSeenAt, 'current' => $s->id === $c->sessionId,
        ])->all();
    }

    public function revokeSession(string $shortId): void
    {
        $c = Ctx::get();
        // Mesmo formato devolvido por listSessions: prefixo curto não pode casar com uma sessão qualquer.
        if (preg_match('/^[a-f0-9]{16}$/D', $shortId) !== 1) {
            throw Errors::notFound('Sessão não encontrada.');
        }
        $s = Session::admin()->where('userId', $c->userId)->where('id', 'like', Db::likeEscape($shortId).'%')->whereNull('revokedAt')->first();
        if (! $s) {
            throw Errors::notFound('Sessão não encontrada.');
        }
        $this->sessions->revoke($s->id);
        $this->audit->log(['action' => 'auth.session.revoke', 'entity' => 'Session', 'entityId' => $shortId]);
    }

    /** @return array<string, mixed> */
    public function signup(Request $req, array $input): array
    {
        $this->assertSignupOpen($req);
        $existing = User::admin()->where('email', $input['email'])->first();
        if ($existing && ! $this->isUnclaimedInvitee($existing)) {
            throw Errors::field('email', self::SIGNUP_EXISTS);
        }
        $problem = Password::passwordProblem($input['password'], $input['email']);
        if ($problem) {
            throw Errors::field('password', $problem);
        }
        $passwordHash = self::hashPassword($input['password']);
        $officeName = Js::truthy($input['officeName'] ?? null) ? Js::trim($input['officeName']) : '';
        $sources = $input['attribution']['sources'] ?? [];
        $user = [
            'email' => $input['email'],
            'name' => $input['name'],
            'phone' => $input['phone'] ?? null,
            'passwordHash' => $passwordHash,
            'passwordChangedAt' => Js::isoFromMs(Js::now()),
            'signupSources' => $sources,
            'signupSourceOther' => isset($input['attribution']) && in_array('OTHER', $sources, true) ? $input['attribution']['other'] : null,
            'signupProcessVolume' => $input['processVolume'] ?? null,
        ];

        return $this->beginOfficeSignup([
            'officeName' => $officeName !== '' ? $officeName : mb_substr('Escritório de '.$input['name'], 0, 120),
            'user' => $user,
            // Origem que chegou pela URL ao cadastro (UTM, clique, códigos, entrada e referência), saneada.
            'origin' => Origin::sanitize(is_array($input['origin'] ?? null) ? $input['origin'] : null),
            'channel' => 'EMAIL',
        ]);
    }

    /**
     * Usuário pré-registrado por convite de terceiro: nunca definiu senha nem Google, não tem papel de
     * plataforma nem vínculo ativo. Quem comprovar o e-mail no cadastro (código por e-mail ou Google) assume a
     * identidade; os convites seguem pendentes.
     */
    public function isUnclaimedInvitee(User $user): bool
    {
        if (! str_starts_with($user->passwordHash, '!invite:') || $user->passwordChangedAt || $user->googleSub || $user->platformRole !== 'NONE' || ! $user->isActive) {
            return false;
        }

        return ! Membership::admin()->where('userId', $user->id)->where('status', 'ACTIVE')->count();
    }

    private function verificationHash(string $tokenHash, string $code): string
    {
        return Crypto::hmac((string) config('orvya.encryption_key'), "$tokenHash:$code");
    }

    private static function randomCode(): string
    {
        return str_pad((string) random_int(0, 999999), 6, '0', STR_PAD_LEFT);
    }

    /** @return array{to: string, subject: string, template: string, html: string} */
    private function verificationMail(string $email, string $code): array
    {
        return [
            'to' => $email, 'subject' => 'Confirme seu e-mail no Orvya', 'template' => 'signup-verification',
            'html' => MailTemplates::mailTemplate('signup-verification', 'Confirme seu e-mail', '<p>Para continuar seu cadastro no Orvya, informe o código abaixo na página de verificação:</p>'.MailTemplates::mailCode($code).'<p>O código é válido por <strong>15 minutos</strong>. Não compartilhe este código com outras pessoas.</p><p>Se não iniciou este cadastro, ignore esta mensagem. Você não precisa realizar nenhuma ação.</p>'),
        ];
    }

    private static function encodePayload(array $input): string
    {
        return Crypto::encrypt(json_encode($input, Controller::JSON_FLAGS));
    }

    private static function decodePayload(string $payloadEnc): array
    {
        $input = json_decode(Crypto::decrypt($payloadEnc), true, 512, JSON_THROW_ON_ERROR);
        // Pré-cadastros gravados antes da remoção do gênero do usuário (11/2026) ainda trazem a chave; a coluna não existe mais.
        unset($input['user']['gender']);

        return $input;
    }

    /**
     * Nenhuma identidade ou sessão é criada antes da confirmação do código, que sai por e-mail. O celular é opcional
     * desde 12/2026 (a etapa própria saiu do cadastro) e, quando informado, não é confirmado (a confirmação por SMS foi
     * removida em 11/2026).
     *
     * @param  array{officeName: string, user: array<string, mixed>}  $input
     * @return array{token: string, email: string, phone: ?string, expiresAt: Carbon, resendAt: Carbon}
     */
    public function beginOfficeSignup(array $input): array
    {
        $token = Crypto::token();
        $tokenHash = Crypto::sha256($token);
        $code = self::randomCode();
        $expiresAt = Carbon::now()->addMilliseconds(15 * 60000);
        ['pending' => $pending, 'out' => $out] = Db::adminTx(function () use ($input, $tokenHash, $code, $expiresAt) {
            // Remove cadastros abandonados há mais de um dia.
            PendingSignup::admin()->where('createdAt', '<', Carbon::now()->subMilliseconds(86400000))->delete();
            $pending = PendingSignup::admin()->create([
                'tokenHash' => $tokenHash, 'email' => $input['user']['email'], 'payloadEnc' => self::encodePayload($input),
                'codeHash' => $this->verificationHash($tokenHash, $code), 'expiresAt' => $expiresAt, 'channel' => 'EMAIL',
            ]);

            return ['pending' => $pending, 'out' => $this->mail->persist($this->verificationMail($pending->email, $code))];
        });
        $this->mail->enqueuePersisted($out);

        return $this->signupChallenge($token, $pending, $input['user']['phone'] ?? null);
    }

    /** @return array{token: string, email: string, phone: ?string, expiresAt: Carbon, resendAt: Carbon} */
    private function signupChallenge(string $token, PendingSignup $pending, ?string $phone): array
    {
        return [
            'token' => $token, 'email' => $pending->email, 'phone' => $phone,
            'expiresAt' => $pending->expiresAt, 'resendAt' => $pending->sentAt->copy()->addMilliseconds(60000),
        ];
    }

    /**
     * Novo código por e-mail, com o e-mail ou o celular corrigido. Um pré-cadastro antigo com o código enviado por SMS
     * passa a receber o código no e-mail.
     *
     * @return array{token: string, email: string, phone: ?string, expiresAt: Carbon, resendAt: Carbon}
     */
    public function resendSignup(Request $req, string $token, ?string $email = null, ?string $phone = null): array
    {
        $tokenHash = Crypto::sha256($token);
        $this->rate->hit('signup:resend:ip:'.$req->ip(), 20, 3600);
        $this->rate->hit("signup:resend:$tokenHash", 10, 3600);
        ['pending' => $pending, 'out' => $out, 'input' => $input] = Db::adminTx(function () use ($tokenHash, $email, $phone) {
            Db::admin()->select('SELECT id FROM "PendingSignup" WHERE "tokenHash" = ? FOR UPDATE', [$tokenHash]);
            $current = PendingSignup::admin()->where('tokenHash', $tokenHash)->first();
            if ($current?->completedTenantId) {
                throw Errors::rule('SIGNUP_COMPLETED', 'Cadastro confirmado. Entre na sua conta.');
            }
            if (! $current || $current->createdAt->getTimestampMs() < Js::now() - 86400000) {
                throw Errors::rule('SIGNUP_EXPIRED', 'Seu cadastro expirou. Preencha seus dados novamente.');
            }
            if ($current->sentAt->getTimestampMs() > Js::now() - 60000) {
                throw new AppError(429, 'SIGNUP_RESEND_WAIT', 'Aguarde um minuto entre os envios de código.');
            }
            $input = self::decodePayload($current->payloadEnc);
            $google = ! empty($input['user']['googleSub']);
            $target = $email ?? $current->email;
            if ($google && $target !== $current->email) {
                throw Errors::field('email', 'O e-mail do cadastro com Google não pode ser alterado.');
            }
            $existing = User::admin()->where('email', $target)->first();
            if ($existing && ! $this->isUnclaimedInvitee($existing)) {
                throw Errors::field('email', self::SIGNUP_EXISTS);
            }
            $input['user']['email'] = $target;
            if ($phone !== null) {
                $input['user']['phone'] = $phone;
            }
            $code = self::randomCode();
            $current->update([
                'email' => $target, 'payloadEnc' => self::encodePayload($input), 'codeHash' => $this->verificationHash($tokenHash, $code),
                'attempts' => 0, 'sentAt' => Carbon::now(), 'expiresAt' => Carbon::now()->addMilliseconds(15 * 60000), 'channel' => 'EMAIL',
            ]);

            return ['pending' => $current, 'out' => $this->mail->persist($this->verificationMail($target, $code)), 'input' => $input];
        });
        $this->mail->enqueuePersisted($out);

        return $this->signupChallenge($token, $pending, $input['user']['phone'] ?? null);
    }

    /** @return array{redirectTo: string} */
    /** `$remember`: o app do iPhone pede a sessão longa ("Lembrar de mim"), como no login pelo app; o web não envia. */
    public function verifySignup(Request $req, string $token, string $code, bool $remember = false): array
    {
        $tokenHash = Crypto::sha256($token);
        $this->rate->hit('signup:verify:ip:'.$req->ip(), 40, 600);
        $this->assertAccessOpen('NONE');
        $writeCookie = static function (): void {};
        $result = Db::adminTx(function () use ($req, $tokenHash, $code, $remember, &$writeCookie) {
            Db::admin()->select('SELECT id FROM "PendingSignup" WHERE "tokenHash" = ? FOR UPDATE', [$tokenHash]);
            $pending = PendingSignup::admin()->where('tokenHash', $tokenHash)->first();
            // O código de um pré-cadastro antigo enviado por SMS não comprova o e-mail: a pessoa pede um novo, por e-mail.
            if (! $pending || $pending->expiresAt->getTimestampMs() <= Js::now() || $pending->channel !== 'EMAIL') {
                return ['error' => 'SIGNUP_CODE_EXPIRED'];
            }
            if ($pending->attempts >= self::MAX_CODE_ATTEMPTS) {
                return ['error' => 'SIGNUP_CODE_LOCKED'];
            }
            if (! Crypto::safeEqual($pending->codeHash, $this->verificationHash($tokenHash, $code))) {
                PendingSignup::admin()->where('id', $pending->id)->update(['attempts' => Database::raw('"attempts" + 1')]);

                return ['error' => 'SIGNUP_CODE_INVALID'];
            }
            if ($pending->completedTenantId && $pending->completedUserId) {
                $identity = $this->lockIdentity($pending->completedUserId);
                if (! $identity->isActive) {
                    throw Errors::forbidden('Seu acesso está desativado.');
                }
                $membership = Membership::admin()->where('tenantId', $pending->completedTenantId)->where('userId', $pending->completedUserId)->first();
                if ($membership?->status !== 'ACTIVE') {
                    throw Errors::forbidden('Seu acesso está desativado.');
                }
                $sessionId = $this->sessions->idFromRequest($req);
                $session = $sessionId ? Session::admin()->find($sessionId) : null;
                $hasSession = $session?->userId === $identity->id && $session->tenantId === $pending->completedTenantId && ! $session->revokedAt && $session->expiresAt->gt(Carbon::now());

                return [
                    'userId' => $pending->completedUserId, 'tenantId' => $pending->completedTenantId, 'sessionId' => $hasSession ? $session->id : null,
                    'redirectTo' => $hasSession ? '/app/workspace' : '/login?signup=confirmed', 'repeated' => true,
                ];
            }
            Db::admin()->statement('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ['signup-email:'.$pending->email]);
            // Código confirmado: só aqui o pré-registro por convite pode ser assumido, com a identidade travada.
            $existing = User::admin()->where('email', $pending->email)->first(['id']);
            $claimed = $existing ? $this->lockIdentity($existing->id) : null;
            $input = self::decodePayload($pending->payloadEnc);
            if ($claimed && ! $this->isUnclaimedInvitee($claimed)) {
                throw Errors::field('email', self::SIGNUP_EXISTS);
            }
            if (! empty($input['user']['googleSub'])) {
                Db::admin()->statement('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ['signup-google:'.$input['user']['googleSub']]);
                if (User::admin()->where('googleSub', $input['user']['googleSub'])->exists()) {
                    throw Errors::conflict('GOOGLE_ACCOUNT_EXISTS', 'Esta conta Google já possui cadastro no Orvya. Entre com o Google.');
                }
            }
            // O código do e-mail comprova o endereço.
            $input['user']['emailVerifiedAt'] = Carbon::now();
            ['user' => $user, 'tenant' => $tenant, 'trial' => $trial] = $this->provisionOffice($input, $claimed?->id);
            $session = $this->sessions->create($req, ['userId' => $user->id, 'tenantId' => $tenant->id, 'remember' => $remember], function (Closure $write) use (&$writeCookie) {
                $writeCookie = $write;
            });
            User::admin()->where('id', $user->id)->update(['lastLoginAt' => Carbon::now(), 'lastTenantId' => $tenant->id]);
            PendingSignup::admin()->where('id', $pending->id)->update(['completedTenantId' => $tenant->id, 'completedUserId' => $user->id]);
            MarketingEvents::signup($tenant->id, $trial);

            return [
                'userId' => $user->id, 'tenantId' => $tenant->id, 'sessionId' => $session->id, 'redirectTo' => '/app/workspace',
                'google' => ! empty($input['user']['googleSub']),
            ];
        });
        if (isset($result['error'])) {
            throw self::codeError($result['error']);
        }
        $writeCookie();
        $this->applyToCtx($result);
        if (empty($result['repeated'])) {
            $this->audit->log(['action' => 'tenant.signup', 'entity' => 'Tenant', 'entityId' => $result['tenantId'], 'after' => ['emailVerified' => true] + ($result['google'] ? ['provider' => 'GOOGLE'] : [])]);
            app(OdsignProvisioningService::class)->enqueue($result['tenantId'], $result['userId']);
        }

        return ['redirectTo' => $result['redirectTo']];
    }

    private static function codeError(string $error): AppError
    {
        return new AppError(422, $error, match ($error) {
            'SIGNUP_CODE_INVALID' => 'Código incorreto. Confira os seis dígitos.',
            'SIGNUP_CODE_LOCKED' => 'Limite de tentativas atingido. Solicite um novo código.',
            default => 'O código expirou. Solicite um novo código.',
        });
    }

    /** @param array{userId: string, tenantId: string, sessionId: ?string} $result */
    private function applyToCtx(array $result): void
    {
        $ctx = Ctx::get();
        $ctx->userId = $result['userId'];
        $ctx->tenantId = $result['tenantId'];
        $ctx->sessionId = $result['sessionId'];
    }

    /**
     * Cadastro pelo Google ou pela Apple: o provedor já verificou o e-mail e o estado protegido fornece a identidade.
     *
     * @param  array{officeName: string, user: array<string, mixed>}  $input
     * @param  'GOOGLE'|'APPLE'  $provider
     * @return array{redirectTo: string}
     */
    public function completeProviderOfficeSignup(Request $req, array $input, string $provider = 'GOOGLE', bool $remember = false): array
    {
        $this->assertAccessOpen('NONE');
        $subKey = $provider === 'APPLE' ? 'appleSub' : 'googleSub';
        [$code, $message] = $provider === 'APPLE'
            ? ['APPLE_ACCOUNT_EXISTS', 'Sua conta já foi criada. Entre com a Apple.']
            : ['GOOGLE_ACCOUNT_EXISTS', 'Sua conta já foi criada. Entre com o Google.'];
        $writeCookie = static function (): void {};
        $result = Db::adminTx(function () use ($req, $input, $subKey, $provider, $code, $message, $remember, &$writeCookie) {
            Db::admin()->statement('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ['signup-email:'.$input['user']['email']]);
            Db::admin()->statement('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ['signup-'.strtolower($provider).':'.$input['user'][$subKey]]);
            $found = User::admin()->where('email', $input['user']['email'])->first(['id']);
            $existing = $found ? $this->lockIdentity($found->id) : null;
            if ($existing && ! $this->isUnclaimedInvitee($existing)) {
                throw Errors::conflict($code, $message);
            }
            if (User::admin()->where($subKey, $input['user'][$subKey])->exists()) {
                throw Errors::conflict($code, $message);
            }
            $input['user']['emailVerifiedAt'] = Carbon::now();
            ['user' => $user, 'tenant' => $tenant, 'trial' => $trial] = $this->provisionOffice($input, $existing?->id);
            MarketingEvents::signup($tenant->id, $trial);
            // O app do iPhone mantém a sessão (como "Lembrar de mim"), como no login pelo app.
            $session = $this->sessions->create($req, ['userId' => $user->id, 'tenantId' => $tenant->id, 'remember' => $remember], function (Closure $write) use (&$writeCookie) {
                $writeCookie = $write;
            });
            User::admin()->where('id', $user->id)->update(['lastLoginAt' => Carbon::now(), 'lastTenantId' => $tenant->id]);

            return ['userId' => $user->id, 'tenantId' => $tenant->id, 'sessionId' => $session->id, 'redirectTo' => '/app/workspace'];
        });
        $writeCookie();
        $this->applyToCtx($result);
        $this->audit->log(['action' => 'tenant.signup', 'entity' => 'Tenant', 'entityId' => $result['tenantId'], 'after' => ['emailVerified' => true, 'provider' => $provider]]);
        app(OdsignProvisioningService::class)->enqueue($result['tenantId'], $result['userId']);

        return ['redirectTo' => $result['redirectTo']];
    }

    /** Cadastro de escritório aberto (GlobalSetting `signup.enabled`) e limite por IP. */
    public function assertSignupOpen(Request $req): void
    {
        $enabled = $this->settings->get('signup.enabled', false);
        if (! Js::truthy($enabled)) {
            throw Errors::forbidden('O cadastro de novos escritórios está desativado.', 'SIGNUP_DISABLED');
        }
        $this->rate->hit('signup:ip:'.$req->ip(), 5, 3600);
    }

    /**
     * @param  array{officeName: string, user: array<string, mixed>, origin?: array<string, string>, channel?: string}  $input
     * @return array{user: User, tenant: Tenant, trial: bool}
     */
    private function provisionOffice(array $input, ?string $claimedUserId = null): array
    {
        $planCode = $this->settings->get('signup.trialPlanCode', CommercialOffer::DEFAULT_TRIAL_PLAN_CODE);
        if ($claimedUserId) {
            $user = User::admin()->findOrFail($claimedUserId);
            $user->update($input['user']);
        } else {
            $user = User::admin()->create($input['user']);
        }
        // Pré-registros de escritório não têm preferências; os do Super Admin já têm.
        UserPreference::upsertOne(['userId' => $user->id], self::defaultPreferences($user->id), ['userId' => $user->id], 'admin');
        $evaluationEnabled = Js::truthy($this->settings->get('signup.trialEnabled', true));
        if (! $evaluationEnabled) {
            // Sem avaliação: começa direto na oferta gratuita configurada, em vez de uma avaliação já vencida
            // (somente leitura até o `trial.expire` da madrugada aplicar o mesmo plano).
            $general = $this->settings->get('billing.general', []);
            $fallbackCode = is_array($general) ? ($general['trialFallbackPlanCode'] ?? null) : null;
            $fallback = Js::truthy($fallbackCode) ? Plan::admin()->with('prices')->where('code', $fallbackCode)->first() : null;
            if ($fallback && BillingUtil::isPermanentlyFreePlan($fallback)) {
                $tenant = $this->tenants->create(['name' => $input['officeName'], 'planCode' => $fallback->code, 'trial' => false, 'owner' => ['userId' => $user->id]]);
                $this->recordOrigin($tenant->id, $user->id, $input, false);
                app(OdsignProvisioningService::class)->prepare($tenant->id, $user->id);

                return ['user' => $user, 'tenant' => $tenant, 'trial' => false];
            }
        }
        // Sem oferta gratuita, a avaliação desativada deixa o escritório aguardando a contratação de um plano.
        $tenant = $this->tenants->create(['name' => $input['officeName'], 'planCode' => $planCode, 'trial' => true] + ($evaluationEnabled ? [] : ['trialDays' => 0]) + ['owner' => ['userId' => $user->id]]);
        $this->recordOrigin($tenant->id, $user->id, $input, $evaluationEnabled);
        // Assinatura digital: a conta ODSign do escritório é criada logo depois do commit (enqueueOdsign).
        app(OdsignProvisioningService::class)->prepare($tenant->id, $user->id);

        return ['user' => $user, 'tenant' => $tenant, 'trial' => $evaluationEnabled];
    }

    /**
     * Origem do escritório recém-criado ("TenantAttribution"), num ponto de salvamento: sem ela, o cadastro segue.
     *
     * @param  array<string, mixed>  $input
     */
    private function recordOrigin(string $tenantId, string $userId, array $input, bool $trial): void
    {
        $channel = match (true) {
            ($input['channel'] ?? null) === 'GOOGLE' || ! empty($input['user']['googleSub']) => 'GOOGLE',
            ! empty($input['user']['appleSub']) => 'APPLE',
            default => 'EMAIL',
        };
        app(AttributionService::class)->recordSignup($tenantId, $userId, is_array($input['origin'] ?? null) ? $input['origin'] : [], $channel, $trial);
    }
}
