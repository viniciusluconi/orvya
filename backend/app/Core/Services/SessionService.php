<?php

namespace App\Core\Services;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Http\ResponseCookies;
use App\Core\Shared\Permissions;
use App\Core\Support\Crypto;
use App\Models\InstallationState;
use App\Models\Membership;
use App\Models\Session;
use App\Models\Tenant;
use App\Models\User;
use Closure;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Symfony\Component\HttpFoundation\Cookie;

/** Sessão no servidor: cookie opaco de 256 bits, com apenas o sha256 gravado no banco. */
class SessionService
{
    public const SESSION_COOKIE = 'orvya_sid';

    public const CSRF_COOKIE = 'orvya_csrf';

    public const PARENT_COOKIE = 'orvya_sid_parent';

    public const PARENT_PATH = '/api/v1/superadmin/impersonation';

    private const SLIDING_MS = 12 * 3600 * 1000;

    private const ABSOLUTE_REMEMBER_MS = 30 * 24 * 3600 * 1000;

    private const ABSOLUTE_DEFAULT_MS = 24 * 3600 * 1000;

    public static function secureCookies(): bool
    {
        return str_starts_with((string) config('orvya.app_url'), 'https://');
    }

    /**
     * @param  array{userId: string, tenantId?: string|null, remember?: bool, kind?: string, impersonation?: array{by: string, mode: string, reason?: string|null, endsAt: Carbon, parentSessionId?: string|null}}  $data
     * @param  (Closure(Closure(): void): void)|null  $deferCookie  fluxos em transação só publicam o cookie após o commit
     */
    public function create(Request $req, array $data, ?Closure $deferCookie = null): Session
    {
        $token = Crypto::token(32);
        $now = Carbon::now();
        $remember = ! empty($data['remember']);
        $absolute = $now->copy()->addMilliseconds($remember ? self::ABSOLUTE_REMEMBER_MS : self::ABSOLUTE_DEFAULT_MS);
        $impersonation = $data['impersonation'] ?? null;

        $attributes = [
            'id' => Crypto::sha256($token),
            'kind' => $data['kind'] ?? 'APP',
            'userId' => $data['userId'],
            'tenantId' => $data['tenantId'] ?? null,
            'remember' => $remember,
            'ip' => $req->ip(),
            'userAgent' => mb_substr((string) $req->header('user-agent', ''), 0, 300),
            'expiresAt' => $impersonation ? $impersonation['endsAt'] : self::slidingEnd(self::skipsIdleLimit($req, $remember), $now, $absolute),
            'absoluteExpiresAt' => $impersonation ? $impersonation['endsAt'] : $absolute,
            'impersonatedBy' => $impersonation['by'] ?? null,
            'impersonationMode' => $impersonation['mode'] ?? null,
            'impersonationReason' => $impersonation['reason'] ?? null,
            'impersonationEndsAt' => $impersonation['endsAt'] ?? null,
            'parentSessionId' => $impersonation['parentSessionId'] ?? null,
        ];
        if ($remember && ! $impersonation) {
            $attributes['expiresAt'] = $absolute;
        }
        $session = Session::admin()->create($attributes);

        $writeCookie = function () use ($token, $remember) {
            ResponseCookies::queue(new Cookie(self::SESSION_COOKIE, $token, $remember ? time() + (int) (self::ABSOLUTE_REMEMBER_MS / 1000) : 0, '/', null, self::secureCookies(), true, false, Cookie::SAMESITE_LAX));
        };
        if ($deferCookie) {
            $deferCookie($writeCookie);
        } else {
            $writeCookie();
        }

        return $session;
    }

    public function idFromRequest(Request $req): ?string
    {
        $token = $req->cookies->get(self::SESSION_COOKIE);

        return $token ? Crypto::sha256((string) $token) : null;
    }

    private function load(string $id): ?Session
    {
        return Session::admin()->with('user')->find($id);
    }

    public function resolve(Request $req): ?Session
    {
        $id = $this->idFromRequest($req);
        if (! $id) {
            return null;
        }
        $s = $this->load($id);
        $now = Carbon::now();
        if (! $s || $s->revokedAt || $s->expiresAt->lt($now) || $s->absoluteExpiresAt->lt($now) || ! $s->user->isActive) {
            return null;
        }
        // "Manter conectado neste aparelho" vale até o limite absoluto, com ou sem uso: as 12 h são só de quem não marcou a
        // caixa. Quem já estava conectado ganha o prazo no primeiro uso.
        if ($s->remember && ! $s->impersonatedBy && ($s->expiresAt->lt($s->absoluteExpiresAt) || $now->diffInMilliseconds($s->lastSeenAt, true) > 5 * 60 * 1000)) {
            Session::admin()->where('id', $id)->update(['lastSeenAt' => $now, 'expiresAt' => $s->absoluteExpiresAt]);
            $s->lastSeenAt = $now;
            $s->expiresAt = $s->absoluteExpiresAt;
            $s->syncOriginal();
        }
        if ($s->impersonatedBy && ! $this->canImpersonate($s, $now)) {
            return null;
        }
        $untilAbsolute = self::skipsIdleLimit($req, $s->remember);
        // Renova no máximo a cada 5 minutos. A sessão aberta sem o cabeçalho passa à janela do app já no primeiro uso por
        // ele: esperar os 5 minutos a deixaria vencer se a pessoa fechasse o app antes disso.
        $due = $now->diffInMilliseconds($s->lastSeenAt, true) > 5 * 60 * 1000 || ($untilAbsolute && $s->expiresAt->lt($s->absoluteExpiresAt));
        if (! $s->impersonatedBy && $due) {
            // Só estende: um pedido do app que chega sem o cabeçalho (o do tempo real, por exemplo) não devolve a sessão às 12 h.
            $expiresAt = self::slidingEnd($untilAbsolute, $now, $s->absoluteExpiresAt)->max($s->expiresAt);
            Session::admin()->where('id', $id)->update(['lastSeenAt' => $now, 'expiresAt' => $expiresAt]);
            $s->lastSeenAt = $now;
            $s->expiresAt = $expiresAt;
            $s->syncOriginal();
        }

        return $s;
    }

    /**
     * O app novo do iPhone se identifica em toda requisição (`X-Orvya-App: ios/2.0.0`); o web e o app antigo não enviam o
     * cabeçalho. Nele, a sessão lembrada não termina por 12 h sem uso, que obrigaria a entrar de novo a cada manhã.
     */
    private static function skipsIdleLimit(Request $req, bool $remember): bool
    {
        return $remember && preg_match('/^ios\/\d+(\.\d+){0,2}$/D', (string) $req->headers->get('X-Orvya-App')) === 1;
    }

    /** Até quando a sessão vale sem novo uso, sempre dentro do limite absoluto. */
    private static function slidingEnd(bool $untilAbsolute, Carbon $now, Carbon $absolute): Carbon
    {
        return $untilAbsolute ? $absolute : $now->copy()->addMilliseconds(self::SLIDING_MS)->min($absolute);
    }

    public static function assertContext(Session $session, ?string $expected): void
    {
        if ($expected === null || $expected === '') {
            return;
        }
        $identity = json_encode([$session->userId, $session->tenantId, $session->kind, $session->impersonationMode], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        if ($expected !== $identity) {
            throw new AppError(409, 'SESSION_CONTEXT_CHANGED', 'A sessão ou o escritório mudou em outra aba. Atualize o contexto antes de continuar.');
        }
    }

    /**
     * O cookie traz uma sessão de impersonação já encerrada. Quem encerrou ("Voltar ao painel") já trocou o cookie pela
     * sessão do painel: uma requisição atrasada que ainda leva o cookie antigo não pode apagar o novo (`clear`), senão
     * o Super Admin cai no login.
     */
    public function isEndedImpersonation(Request $req): bool
    {
        $id = $this->idFromRequest($req);
        $s = $id ? Session::admin()->find($id, ['id', 'impersonatedBy', 'revokedAt']) : null;

        return $s !== null && $s->impersonatedBy !== null && $s->revokedAt !== null;
    }

    public function clear(): void
    {
        ResponseCookies::queue(Cookie::create(self::SESSION_COOKIE)->withValue('')->withExpires(1)->withPath('/'));
    }

    public function canImpersonate(Session $s, Carbon $now): bool
    {
        if (! $s->impersonatedBy || ! $s->impersonationEndsAt || $s->impersonationEndsAt->lte($now)
            || ! in_array($s->impersonationMode ?? '', ['READ_ONLY', 'READ_WRITE'], true)
            || ($s->userId !== $s->impersonatedBy && $s->impersonationMode !== 'READ_ONLY')) {
            return false;
        }
        $actor = User::admin()->find($s->impersonatedBy);
        $firstAdmin = InstallationState::admin()->where('id', 1)->value('firstSuperAdminId');
        $parent = $s->parentSessionId ? Session::admin()->find($s->parentSessionId) : null;
        if (! $actor?->isActive) {
            return false;
        }
        if ($s->parentSessionId && (! $parent || $parent->userId !== $actor->id || $parent->impersonatedBy
            || $parent->kind !== 'APP' || $parent->revokedAt || $parent->expiresAt->lte($now) || $parent->absoluteExpiresAt->lte($now))) {
            return false;
        }
        $access = ['platformAreas' => $actor->platformAreas ?? [], 'isPrimarySuperAdmin' => $firstAdmin === $actor->id];
        $permission = $s->impersonationMode === 'READ_WRITE' ? 'platform.impersonate' : 'platform.impersonate.readonly';

        return Permissions::hasPlatformPermission($actor->platformRole, $permission, $access) && Permissions::hasPlatformArea($access, 'CLIENTS');
    }

    /** Streams duram além de uma requisição: consulta a autorização atual. */
    public function canStream(string $sessionId, string $userId, string $tenantId): bool
    {
        $s = $this->load($sessionId);
        $now = Carbon::now();
        if (! $s || $s->userId !== $userId || $s->tenantId !== $tenantId || $s->kind !== 'APP' || $s->revokedAt
            || $s->expiresAt->lte($now) || $s->absoluteExpiresAt->lte($now) || ! $s->user->isActive) {
            return false;
        }
        $tenant = Tenant::admin()->find($tenantId);
        if (! $tenant || $tenant->deletedAt) {
            return false;
        }
        if ($s->impersonatedBy) {
            if (! $this->canImpersonate($s, $now)) {
                return false;
            }
            if ($s->impersonatedBy === $userId) {
                return true;
            }
        }
        $member = Membership::admin()->where('tenantId', $tenantId)->where('userId', $userId)->first();
        if (! $member || $member->status !== 'ACTIVE' || $member->isCustomerPortal) {
            return false;
        }
        $blocked = $tenant->status === 'SUSPENDED' || $tenant->status === 'CANCELED'
            || ($tenant->status === 'TRIAL' && $tenant->trialEndsAt && $tenant->trialEndsAt->lte($now));

        return ! $blocked || $member->isAdmin;
    }

    public function revoke(string $id): void
    {
        Session::admin()->where('id', $id)->whereNull('revokedAt')->update(['revokedAt' => Carbon::now()]);
    }

    public function revokeAllForUser(string $userId, ?string $exceptId = null): int
    {
        return Db::adminTx(function () use ($userId, $exceptId) {
            $query = Session::admin()->where('userId', $userId)->whereNull('revokedAt');
            if ($exceptId) {
                $query->where('id', '!=', $exceptId);
            }

            return self::revokeSessions($query);
        });
    }

    /**
     * Revoga sob a mesma ordem User → Session das mudanças de credenciais, inclusive entre usuários.
     * Chamar dentro de transação na conexão do `$sessions`.
     *
     * @param  Builder<Session>  $sessions
     */
    public static function revokeSessions($sessions): int
    {
        $targets = (clone $sessions)->get(['id', 'userId']);
        if ($targets->isEmpty()) {
            return 0;
        }
        $connection = $sessions->getModel()->getConnection();
        $userIds = $targets->pluck('userId')->unique()->values()->all();
        $connection->select('SELECT "id" FROM "User" WHERE "id" IN ('.implode(',', array_fill(0, count($userIds), '?')).') ORDER BY "id" FOR UPDATE', $userIds);

        // Não incluir sessões surgidas durante a espera: seus usuários podem não estar travados.
        return (clone $sessions)->whereIn('id', $targets->pluck('id')->all())->update(['revokedAt' => Carbon::now()]);
    }

    /** Rotina única de saída da impersonação, com o papel atual de quem operava. */
    public function endImpersonation(Session $child, AuditService $audit, bool $withParent = false): void
    {
        $operator = User::admin()->find($child->impersonatedBy);
        $ctx = Ctx::get();
        $ctx->userId = $child->impersonatedBy;
        $ctx->platformRole = $operator?->platformRole;
        $ctx->impersonatedBy = null;
        $ctx->impersonationMode = null;
        $ctx->member = null;
        $ids = $withParent && $child->parentSessionId ? [$child->id, $child->parentSessionId] : [$child->id];
        Db::adminTx(function () use ($ids, $child, $audit, $withParent) {
            self::revokeSessions(Session::admin()->whereIn('id', $ids)->whereNull('revokedAt'));
            $after = ['durationSeconds' => (int) round(Carbon::now()->diffInSeconds($child->createdAt, true)), 'mode' => $child->impersonationMode];
            if ($withParent) {
                $after['parentRevoked'] = (bool) $child->parentSessionId;
            }
            $audit->log(['action' => 'tenant.impersonate.stop', 'entity' => 'Tenant', 'entityId' => $child->tenantId, 'tenantId' => $child->tenantId, 'after' => $after]);
        });
    }

    /** Garante o cookie CSRF legível pela SPA (double-submit). */
    public function ensureCsrf(Request $req): string
    {
        $ctx = Ctx::get();
        $token = $req->cookies->get(self::CSRF_COOKIE) ?? $ctx->csrfToken;
        if (! $token) {
            $token = Crypto::token(24);
            $ctx->csrfToken = $token;
            ResponseCookies::queue(new Cookie(self::CSRF_COOKIE, $token, 0, '/', null, self::secureCookies(), false, false, Cookie::SAMESITE_STRICT));
        }

        return (string) $token;
    }
}
