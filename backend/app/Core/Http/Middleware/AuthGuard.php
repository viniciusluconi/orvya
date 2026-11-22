<?php

namespace App\Core\Http\Middleware;

use App\Core\Context\Ctx;
use App\Core\Context\MemberCtx;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Http\Attributes\AllowImpersonationWrite;
use App\Core\Http\Attributes\AllowPendingPhone;
use App\Core\Http\Attributes\AllowReadOnly;
use App\Core\Http\Attributes\AnySession;
use App\Core\Http\Attributes\DuringInstall;
use App\Core\Http\Attributes\NoTenant;
use App\Core\Http\Attributes\PortalRoute;
use App\Core\Http\Attributes\PublicRoute;
use App\Core\Http\Attributes\RequireOffice;
use App\Core\Http\Attributes\RequirePlatform;
use App\Core\Http\Attributes\RequirePlatformAreas;
use App\Core\Http\Attributes\SkipCsrf;
use App\Core\Http\RouteMeta;
use App\Core\Services\InstallationStateService;
use App\Core\Services\SessionService;
use App\Core\Services\SettingsService;
use App\Core\Services\SmsMaisService;
use App\Core\Shared\Permissions;
use App\Core\Support\Crypto;
use App\Core\Support\Network;
use App\Models\InstallationState;
use App\Models\Membership;
use App\Models\Session;
use App\Models\TeamMember;
use App\Models\Tenant;
use App\Modules\Auth\AuthController;
use App\Modules\Auth\PhoneVerificationService;
use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Symfony\Component\HttpFoundation\Response;
use Throwable;

/**
 * Guard global: instalação pendente, CSRF, sessão, celular confirmado (SMS+), escritório ativo e vínculo,
 * modo somente leitura e permissões de escritório e de plataforma. Rota sem atributo exige sessão e escritório.
 */
class AuthGuard
{
    private const MUTATING = ['POST', 'PUT', 'PATCH', 'DELETE'];

    public function __construct(
        private SessionService $sessions,
        private InstallationStateService $install,
        private SettingsService $settings,
        private SmsMaisService $sms,
    ) {}

    public function handle(Request $request, Closure $next): Response
    {
        $this->authorize($request, RouteMeta::of($request->route()));

        return $next($request);
    }

    private function authorize(Request $req, RouteMeta $meta): void
    {
        $ctx = Ctx::get();
        $method = $req->getMethod();
        $mutating = in_array($method, self::MUTATING, true);

        if (! $meta->has(DuringInstall::class) && ! $this->install->isCompleted()) {
            throw new AppError(503, 'INSTALL_REQUIRED', 'A instalação do Orvya ainda não foi concluída.');
        }

        if ($mutating && ! $meta->has(SkipCsrf::class)) {
            $header = $req->headers->get('X-CSRF-Token');
            $cookie = $req->cookies->get(SessionService::CSRF_COOKIE);
            if (! is_string($cookie) || ! is_string($header) || $cookie === '' || $header === '' || ! Crypto::safeEqual($cookie, $header)) {
                throw new AppError(403, 'CSRF_INVALID', 'Sessão inválida. Recarregue a página.');
            }
        }

        if ($meta->has(PublicRoute::class)) {
            try {
                $s = $this->sessions->resolve($req);
            } catch (Throwable) {
                $s = null;
            }
            if ($s) {
                $ctx->userId = $s->userId;
                $ctx->sessionId = $s->id;
                $ctx->platformRole = $s->user->platformRole;
            }

            return;
        }

        $expected = $req->headers->get('X-Orvya-Context');
        $isAuthMe = $req->route()?->getActionName() === AuthController::class.'@me';
        $session = $this->sessions->resolve($req);
        if (! $session) {
            $this->sessions->clear();
            throw Errors::unauthenticated();
        }

        // Este header só restringe o contexto esperado; nunca concede autorização.
        // Vazio é ignorado, como o `if (expected && ...)` do original (REV-018).
        if (! $isAuthMe) {
            SessionService::assertContext($session, $expected);
        }

        $isPortal = $meta->has(PortalRoute::class);
        if (! $meta->has(AnySession::class) && $isPortal !== ($session->kind === 'PORTAL')) {
            throw Errors::notFound();
        }

        $ctx->userId = $session->userId;
        $ctx->userName = $session->user->name;
        $ctx->platformRole = $session->user->platformRole;
        $ctx->platformAreas = $session->user->platformAreas;
        $ctx->sessionId = $session->id;
        $ctx->impersonatedBy = $session->impersonatedBy ?: null;
        $ctx->impersonationMode = $session->impersonationMode ?: null;

        // Com o SMS+ ligado, o aplicativo só abre depois de o celular ser confirmado por SMS (PhoneVerificationService).
        if (! $meta->has(AllowPendingPhone::class) && PhoneVerificationService::pending($session, $this->sms)) {
            throw new AppError(403, 'PHONE_VERIFICATION_REQUIRED', 'Confirme seu celular para continuar.');
        }

        $platform = $meta->get(RequirePlatform::class)?->permission;
        if ($platform) {
            if ($session->impersonatedBy) {
                throw Errors::notFound();
            }
            $firstAdmin = InstallationState::admin()->where('id', 1)->value('firstSuperAdminId');
            $access = ['platformAreas' => $session->user->platformAreas ?? [], 'isPrimarySuperAdmin' => $firstAdmin === $session->userId];
            $ctx->isPrimarySuperAdmin = $access['isPrimarySuperAdmin'];
            if (! Permissions::hasPlatformPermission($session->user->platformRole, $platform, $access)) {
                if ($session->user->platformRole === 'NONE') {
                    throw Errors::notFound();
                }
                throw Errors::forbidden();
            }
            // Depois da permissão: quem não é da plataforma segue recebendo 404, sem saber da lista.
            $security = $this->settings->get('security', []);
            if (! Network::ipAllowed($req->ip(), is_array($security) ? ($security['superadminIpAllowlist'] ?? null) : null)) {
                throw Errors::forbidden('Seu IP não tem acesso ao painel.', 'IP_NOT_ALLOWED');
            }
            // Rotas de plataforma novas exigem acesso total até receberem uma área explícita.
            $explicit = $meta->get(RequirePlatformAreas::class)?->areas;
            $areas = $explicit ?? Permissions::PLATFORM_AREAS;
            foreach ($areas as $area) {
                if (! Permissions::hasPlatformArea($access, $area)) {
                    throw Errors::forbidden('Você não tem acesso a esta área do painel.');
                }
            }
            // Área Operação (versões, servidor, funcionalidades, buscas judiciais, índices, Anthropic): só com a lista de
            // IPs do painel preenchida. A própria lista (Configurações › Segurança) continua editável para ser cadastrada.
            if ($explicit === ['OPERATIONS'] && ! self::operationsAllowed(is_array($security) ? $security : [])) {
                throw Errors::forbidden(self::OPERATIONS_MESSAGE, 'OPERATIONS_IP_ALLOWLIST_REQUIRED');
            }

            return;
        }

        if ($mutating && $session->impersonationMode === 'READ_ONLY' && ! $meta->has(AllowImpersonationWrite::class)) {
            throw new AppError(403, 'IMPERSONATION_READ_ONLY', 'Modo somente leitura: alterações estão bloqueadas.');
        }

        $noTenant = $meta->has(NoTenant::class);
        if ($session->tenantId) {
            $this->applyTenant($session, $ctx, $meta, $mutating, $noTenant);
        }

        // A sessão do portal só serve ao acesso do cliente a este escritório. Sem ele (acesso desativado, contato excluído,
        // limpeza de conta, escritório excluído), ela é encerrada: aberta sem escritório, prenderia a tela no aviso de
        // contexto alterado (o escritório da sessão não bate com o de /auth/me).
        if ($session->kind === 'PORTAL' && ! $ctx->member) {
            $this->sessions->revoke($session->id);
            $this->sessions->clear();
            throw Errors::unauthenticated();
        }

        // /auth/me vai informar escritório nulo. A próxima troca de escritório precisa aceitar essa identidade,
        // mesmo se o escritório anterior foi excluído. Não sobrescreva uma troca já confirmada em outra aba.
        if ($isAuthMe && $session->kind === 'APP' && ! $session->impersonatedBy && $session->tenantId && ! $ctx->member) {
            Session::admin()->whereKey($session->id)->where('tenantId', $session->tenantId)->update(['tenantId' => null]);
        }

        if (! $noTenant && ! $ctx->tenantId) {
            throw Errors::noTenant();
        }

        $action = $meta->get(RequireOffice::class)?->action;
        if ($action && ! ($ctx->member && Permissions::can($ctx->member, $action))) {
            throw Errors::forbidden();
        }
    }

    private function applyTenant(object $session, object $ctx, RouteMeta $meta, bool $mutating, bool $noTenant): void
    {
        $tenant = Tenant::admin()->find($session->tenantId);
        if (! $tenant || $tenant->deletedAt) {
            return;
        }
        $membership = Membership::admin()->where('tenantId', $session->tenantId)->where('userId', $session->userId)->first();
        $teamIds = TeamMember::admin()->where('tenantId', $session->tenantId)->where('userId', $session->userId)->pluck('teamId')->all();

        $member = null;
        if ($session->impersonatedBy && $session->userId === $session->impersonatedBy) {
            $member = new MemberCtx($session->userId, 'COORDINATOR', true, true, true, $teamIds);
            $contactId = null;
        } elseif ($membership && $membership->status === 'ACTIVE' && $membership->isCustomerPortal === ($session->kind === 'PORTAL')) {
            $member = MemberCtx::from($membership, $teamIds);
            $contactId = $membership->contactId;
        }
        if (! $member) {
            return;
        }

        $ctx->tenantId = $tenant->id;
        if ($session->kind === 'PORTAL') {
            $ctx->portalContactId = $contactId ?? null;
        }
        $ctx->member = $member;

        $readOnlyTenant = $tenant->status === 'SUSPENDED' || $tenant->status === 'CANCELED'
            || ($tenant->status === 'TRIAL' && $tenant->trialEndsAt && $tenant->trialEndsAt->lt(Carbon::now()));
        if ($mutating && ! $meta->has(AllowReadOnly::class) && ! $noTenant) {
            if ($session->impersonationMode === 'READ_ONLY') {
                throw new AppError(403, 'IMPERSONATION_READ_ONLY', 'Modo somente leitura: alterações estão bloqueadas.');
            }
            if ($readOnlyTenant) {
                throw new AppError(403, 'TENANT_READ_ONLY', 'O escritório está em modo somente leitura. Regularize a assinatura.');
            }
        }
        if ($readOnlyTenant && ! $member->isAdmin && ! $noTenant && ! $session->impersonatedBy) {
            throw new AppError(403, 'TENANT_BLOCKED', 'O acesso ao escritório está bloqueado. Procure o administrador.');
        }
    }

    public const OPERATIONS_MESSAGE = 'A área Operação só abre com a lista de IPs do painel preenchida. Cadastre os seus endereços em Configurações › Segurança.';

    /**
     * A área Operação exige a lista de IPs do painel quando orvya.operations_require_ip_allowlist está ligada (padrão
     * em produção). O IP de quem pede já foi conferido contra a lista antes; aqui só se exige que ela exista.
     *
     * @param  array<string, mixed>  $security
     */
    public static function operationsAllowed(array $security): bool
    {
        if (! config('orvya.operations_require_ip_allowlist')) {
            return true;
        }
        $list = $security['superadminIpAllowlist'] ?? null;

        return is_array($list) && array_filter($list, static fn ($v) => is_string($v) && trim($v) !== '') !== [];
    }
}
