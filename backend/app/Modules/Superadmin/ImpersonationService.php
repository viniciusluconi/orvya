<?php

namespace App\Modules\Superadmin;

use App\Core\Context\Ctx;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Http\ResponseCookies;
use App\Core\Services\AuditService;
use App\Core\Services\RateLimitService;
use App\Core\Services\SessionService;
use App\Core\Services\SettingsService;
use App\Core\Support\Crypto;
use App\Core\Support\Js;
use App\Models\Membership;
use App\Models\Session;
use App\Models\Tenant;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Symfony\Component\HttpFoundation\Cookie;

/** "Entrar como escritório": sessão filha marcada e restauração da sessão do painel. */
class ImpersonationService
{
    public function __construct(
        private SessionService $sessions,
        private AuditService $audit,
        private RateLimitService $rate,
        private SettingsService $settings,
    ) {}

    public function start(Request $req, string $tenantId, array $input): array
    {
        $c = Ctx::get();
        $tenant = Tenant::admin()->find($tenantId);
        if (! $tenant) {
            throw Errors::notFound('Escritório não encontrado.', 'TENANT_NOT_FOUND');
        }
        if ($tenant->deletedAt) {
            throw Errors::conflict('TENANT_DELETED', 'Não é possível entrar em um escritório excluído.');
        }
        $target = $input['targetUserId'] ?? null;
        $mode = Js::truthy($target) ? 'READ_ONLY' : $input['mode'];
        if ($mode === 'READ_WRITE' && $c->platformRole !== 'SUPER_ADMIN') {
            throw Errors::forbidden('Seu papel permite apenas impersonação somente leitura.');
        }
        $this->rate->hit("sa:sensitive:{$c->userId}", 10, 600);
        $userId = $c->userId;
        if (Js::truthy($target)) {
            $m = Membership::admin()->where('tenantId', $tenantId)->where('userId', $target)->first();
            if (! $m || $m->status !== 'ACTIVE' || $m->isCustomerPortal) {
                throw Errors::field('targetUserId', 'Usuário não é membro ativo do escritório.');
            }
            $userId = $target;
        }
        $security = $this->settings->get('security', []);
        $max = Js::number(is_array($security) ? ($security['impersonationMaxMinutes'] ?? 120) : 120);
        $minutes = min($input['minutes'], $max, 120);
        $endsAt = Carbon::now()->addMilliseconds((int) ($minutes * 60000));
        $parentToken = $req->cookies->get(SessionService::SESSION_COOKIE);
        $this->sessions->create($req, ['userId' => $userId, 'tenantId' => $tenantId, 'impersonation' => ['by' => $c->userId, 'mode' => $mode, 'reason' => $input['reason'], 'endsAt' => $endsAt, 'parentSessionId' => $c->sessionId]]);
        if ($parentToken) {
            ResponseCookies::queue(new Cookie(SessionService::PARENT_COOKIE, $parentToken, 0, SessionService::PARENT_PATH, null, SessionService::secureCookies(), true, false, Cookie::SAMESITE_STRICT));
        }
        $this->audit->log(['action' => 'tenant.impersonate.start', 'entity' => 'Tenant', 'entityId' => $tenantId, 'tenantId' => $tenantId, 'after' => ['mode' => $mode, 'minutes' => $minutes, 'targetUserId' => $target, 'endsAt' => $endsAt], 'reason' => $input['reason']]);

        return ['redirectTo' => '/app/workspace', 'expiresAt' => $endsAt, 'mode' => $mode];
    }

    /** Encerra a impersonação (chamado da sessão filha) e restaura o cookie da sessão do painel. */
    public function end(Request $req): array
    {
        $c = Ctx::get();
        if (! $c->impersonatedBy || ! $c->sessionId) {
            throw Errors::conflict('NOT_IMPERSONATING', 'Esta sessão não é uma impersonação.');
        }
        $child = Session::admin()->findOrFail($c->sessionId);
        $this->sessions->endImpersonation($child, $this->audit);
        $parentToken = $req->cookies->get(SessionService::PARENT_COOKIE);
        ResponseCookies::queue(Cookie::create(SessionService::PARENT_COOKIE)->withValue('')->withExpires(1)->withPath(SessionService::PARENT_PATH));
        $parent = $parentToken ? Session::admin()->find(Crypto::sha256((string) $parentToken)) : null;
        $now = Carbon::now();
        $valid = $parent && ! $parent->revokedAt && $parent->expiresAt->gt($now) && $parent->userId === $child->impersonatedBy && (! $child->parentSessionId || $child->parentSessionId === $parent->id);
        if (! $valid) {
            $this->sessions->clear();

            return ['redirectTo' => '/login'];
        }
        ResponseCookies::queue(new Cookie(SessionService::SESSION_COOKIE, (string) $parentToken, $parent->remember ? $parent->absoluteExpiresAt : 0, '/', null, SessionService::secureCookies(), true, false, Cookie::SAMESITE_LAX));

        return ['redirectTo' => $child->tenantId ? "/superadmin/tenants/{$child->tenantId}" : '/superadmin'];
    }

    public function assertNotImpersonating(): void
    {
        if (Ctx::get()->impersonatedBy) {
            throw new AppError(404, 'NOT_FOUND', 'Registro não encontrado.');
        }
    }
}
