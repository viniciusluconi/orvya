<?php

namespace App\Modules\Superadmin;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Services\AppleIdService;
use App\Core\Services\AuditService;
use App\Core\Services\MailService;
use App\Core\Services\MailTemplates;
use App\Core\Services\RateLimitService;
use App\Core\Services\SessionService;
use App\Core\Services\StorageService;
use App\Core\Shared\Permissions;
use App\Core\Support\Crypto;
use App\Core\Support\Js;
use App\Core\Support\MemberRemoval;
use App\Core\Support\Pagination;
use App\Core\Support\PasswordResetIssue;
use App\Core\Support\UserDeletion;
use App\Models\AuditLog;
use App\Models\InstallationState;
use App\Models\LibredeskAgent;
use App\Models\Membership;
use App\Models\PasswordResetToken;
use App\Models\Session;
use App\Models\Tenant;
use App\Models\User;
use App\Models\UserPreference;
use App\Modules\Auth\AuthService;
use App\Modules\Email\Suppressions;
use App\Modules\Subscription\TenantLifecycleService;
use App\Modules\Superadmin\Libredesk\LibredeskSyncService;
use Illuminate\Support\Carbon;
use Throwable;

/** Usuários globais e Super Admins. */
class UsersAdminService
{
    public function __construct(
        private AuditService $audit,
        private MailService $mail,
        private TenantLifecycleService $lifecycle,
        private RateLimitService $rate,
        private StorageService $storage,
    ) {}

    private static function lastSA(): AppError
    {
        return Errors::conflict('LAST_SUPER_ADMIN', 'Não é possível remover o último Super Admin.');
    }

    private function libredesk(): LibredeskSyncService
    {
        return app(LibredeskSyncService::class);
    }

    /** Depois do commit: o agente do Libredesk acompanha a mudança, se o usuário tem ou já teve acesso a ele. */
    private function syncLibredesk(string $userId): void
    {
        $l = $this->libredesk();
        if ($l->configured() && (User::admin()->where('id', $userId)->where('libredeskAccess', true)->exists() || LibredeskAgent::admin()->where('userId', $userId)->exists())) {
            $l->enqueue($userId);
        }
    }

    private function where(array $q)
    {
        $w = User::admin();
        $status = $q['status'] ?? null;
        if ($status === 'ACTIVE') {
            $w->where('isActive', true);
        }
        if ($status === 'INACTIVE') {
            $w->where('isActive', false);
        }
        if ($status === 'LOCKED') {
            $w->where('lockedUntil', '>', Carbon::now());
        }
        if (Js::truthy($q['role'] ?? null)) {
            $w->whereIn('platformRole', explode(',', $q['role']));
        }
        if (Js::truthy($q['tenantId'] ?? null)) {
            $w->whereHas('memberships', static fn ($m) => $m->where('tenantId', $q['tenantId']));
        }
        if (($q['neverLoggedIn'] ?? null) === '1') {
            $w->whereNull('lastLoginAt');
        }
        $term = isset($q['q']) ? Js::trim($q['q']) : '';
        if (mb_strlen($term) >= 2) {
            $w->where(static fn ($x) => $x->whereRaw(Db::textLike('name'), ['%'.Db::likeEscape($term).'%'])->orWhere('email', 'like', '%'.Db::likeEscape(mb_strtolower($term)).'%'));
        }

        return $w;
    }

    private static function locked(User $u): ?Carbon
    {
        return $u->lockedUntil && $u->lockedUntil->gt(Carbon::now()) ? $u->lockedUntil : null;
    }

    private function rows($query): array
    {
        return $query->with(['memberships' => static fn ($m) => $m->where('isCustomerPortal', false)->with('tenant:id,name')])->get()->map(static fn ($u) => [
            'id' => $u->id, 'name' => $u->name, 'email' => $u->email, 'platformRole' => $u->platformRole, 'isActive' => $u->isActive, 'lockedUntil' => self::locked($u),
            'lastLoginAt' => $u->lastLoginAt, 'createdAt' => $u->createdAt,
            'tenants' => $u->memberships->map(static fn ($m) => ['id' => $m->tenant->id, 'name' => $m->tenant->name, 'status' => $m->status])->values()->all(),
        ])->values()->all();
    }

    public function list(array $q): array
    {
        $paging = Pagination::adminPaging($q);
        $where = $this->where($q);
        $total = (clone $where)->count();
        foreach (Pagination::parseSort($q['sort'] ?? null, ['name', 'email', 'lastLoginAt', 'createdAt'], ['createdAt' => 'desc']) as $column => $direction) {
            $where->orderBy($column, $direction);
        }

        return ['data' => $this->rows($where->offset($paging['skip'])->limit($paging['take'])), 'page' => $paging['page'], 'pageSize' => $paging['pageSize'], 'total' => $total];
    }

    public function csv(array $q): string
    {
        $where = $this->where($q);
        if ((clone $where)->count() > 100000) {
            throw Errors::rule('EXPORT_TOO_LARGE', 'Refine os filtros (máx. 100.000 linhas).');
        }

        return SuperadminUtil::toCsv(
            ['Nome', 'E-mail', 'Escritórios', 'Papel de plataforma', 'Status', 'Último login', 'Criado em'],
            array_map(static fn ($u) => [$u['name'], $u['email'], implode(', ', array_column($u['tenants'], 'name')), Schemas::PLATFORM_ROLE_LABEL[$u['platformRole']], $u['isActive'] ? ($u['lockedUntil'] ? 'Bloqueado' : 'Ativo') : 'Inativo', SuperadminUtil::brDateTime($u['lastLoginAt']), SuperadminUtil::brDateTime($u['createdAt'])], $this->rows($where->orderBy('createdAt', 'desc'))),
        );
    }

    private function find(string $id): User
    {
        $u = User::admin()->find($id);
        if (! $u) {
            throw Errors::notFound('Usuário não encontrado.', 'USER_NOT_FOUND');
        }

        return $u;
    }

    private static function firstAdmin(): ?string
    {
        return InstallationState::admin()->where('id', 1)->value('firstSuperAdminId');
    }

    private function assertNotPrimary(string $userId): void
    {
        if (self::firstAdmin() === $userId) {
            throw Errors::conflict('PRIMARY_SUPER_ADMIN_PROTECTED', 'O superadministrador criado na instalação é protegido e sempre terá acesso total.');
        }
    }

    private function assertCanManageUser(User $user): void
    {
        $c = Ctx::get();
        if ($user->platformRole !== 'NONE' && ! Permissions::hasPlatformPermission($c->platformRole, 'platform.superadmins.manage', ['platformAreas' => $c->platformAreas ?? [], 'isPrimarySuperAdmin' => $c->isPrimarySuperAdmin])) {
            throw Errors::forbidden('Somente superadministradores com acesso total podem gerenciar contas de plataforma.');
        }
    }

    public function detail(string $id): array
    {
        $u = $this->find($id);
        $first = self::firstAdmin();
        $ms = Membership::admin()->with('tenant:id,name,ownerUserId')->where('userId', $id)->orderBy('createdAt', 'asc')->get();
        $sessions = Session::admin()->where('userId', $id)->whereNull('revokedAt')->where('expiresAt', '>', Carbon::now())->orderBy('lastSeenAt', 'desc')->limit(50)->get();
        $tenants = Tenant::admin()->whereIn('id', $sessions->pluck('tenantId')->filter()->all())->get(['id', 'name'])->keyBy('id');
        $current = Ctx::get()->sessionId;

        return [
            'user' => ['id' => $u->id, 'name' => $u->name, 'email' => $u->email, 'platformRole' => $u->platformRole, 'isPrimary' => $first === $u->id, 'isActive' => $u->isActive, 'lockedUntil' => self::locked($u), 'lastLoginAt' => $u->lastLoginAt, 'createdAt' => $u->createdAt, 'failedLoginCount' => $u->failedLoginCount, 'signupSources' => $u->signupSources, 'signupSourceOther' => $u->signupSourceOther, 'signupProcessVolume' => $u->signupProcessVolume, 'signupGoal' => $u->signupGoal, 'emailVerifiedAt' => $u->emailVerifiedAt],
            'memberships' => $ms->map(static fn ($m) => ['id' => $m->id, 'tenantId' => $m->tenantId, 'tenantName' => $m->tenant->name, 'profile' => $m->profile, 'isAdmin' => $m->isAdmin, 'canAccessFinancial' => $m->canAccessFinancial, 'canAccessHonoraries' => $m->canAccessHonoraries, 'status' => $m->status, 'isOwner' => $m->tenant->ownerUserId === $id, 'isCustomerPortal' => $m->isCustomerPortal])->values()->all(),
            'sessions' => $sessions->map(static fn ($s) => ['id' => substr($s->id, 0, 16), 'createdAt' => $s->createdAt, 'lastSeenAt' => $s->lastSeenAt, 'ip' => $s->ip, 'userAgent' => $s->userAgent, 'tenantName' => $tenants->get($s->tenantId)?->name, 'impersonation' => (bool) $s->impersonatedBy, 'current' => $s->id === $current])->values()->all(),
        ];
    }

    public function auditOf(string $id, array $q): array
    {
        $this->find($id);
        $paging = Pagination::adminPaging($q);
        $where = AuditLog::admin()->where(static fn ($x) => $x->where('actorId', $id)->orWhere(static fn ($y) => $y->where('entity', 'User')->where('entityId', $id)));
        $total = (clone $where)->count();

        return ['data' => SuperadminUtil::auditItems($where->orderBy('createdAt', 'desc')->offset($paging['skip'])->limit($paging['take'])->get()), 'page' => $paging['page'], 'pageSize' => $paging['pageSize'], 'total' => $total];
    }

    /** Trava os Super Admins ativos e garante que ao menos um permaneça (regra R1). */
    private function assertNotLastSuperAdmin(string $userId): void
    {
        $rows = Db::admin()->select('SELECT id FROM "User" WHERE "platformRole" = \'SUPER_ADMIN\' AND "isActive" = true ORDER BY id FOR UPDATE');
        $ids = array_map(static fn ($r) => $r->id, $rows);
        if (in_array($userId, $ids, true) && count($ids) <= 1) {
            throw self::lastSA();
        }
    }

    public function update(string $id, array $input): array
    {
        $u = $this->find($id);
        $this->assertNotPrimary($id);
        $this->assertCanManageUser($u);
        $email = $input['email'] ?? null;
        $previousEmail = $u->email;
        if (Js::truthy($email) && $email !== $u->email && User::admin()->where('email', $email)->exists()) {
            throw new AppError(409, 'EMAIL_TAKEN', 'Este e-mail já está em uso.', ['fieldErrors' => [['path' => 'email', 'message' => 'Este e-mail já está em uso.']]]);
        }
        Db::adminTx(function () use ($u, $id, $input) {
            $active = $input['isActive'] ?? null;
            $wasActive = $u->isActive;
            if ($active === false && $wasActive && $u->platformRole === 'SUPER_ADMIN') {
                $this->assertNotLastSuperAdmin($id);
            }
            $before = ['name' => $u->name, 'email' => $u->email, 'isActive' => $wasActive];
            $changedEmail = isset($input['email']) && $input['email'] !== $u->email;
            $u->update($input + ($changedEmail ? ['emailVerifiedAt' => null] : []));
            if ($changedEmail || $active === false) {
                PasswordResetToken::admin()->where('userId', $id)->whereNull('usedAt')->update(['usedAt' => Carbon::now()]);
            }
            if ($changedEmail) {
                Membership::admin()->where('userId', $id)->where('status', 'INVITED')->update(['inviteTokenHash' => null, 'inviteExpiresAt' => null]);
            }
            if ($active === false) {
                Session::admin()->where('userId', $id)->whereNull('revokedAt')->update(['revokedAt' => Carbon::now()]);
                foreach (Membership::admin()->where('userId', $id)->where('status', 'ACTIVE')->where('isCustomerPortal', false)->pluck('tenantId') as $tenantId) {
                    MemberRemoval::handOverPublicationSearches($tenantId);
                }
            }
            $action = $active === false && $wasActive ? 'user.deactivate' : ($active === true && ! $wasActive ? 'user.reactivate' : 'user.update');
            $this->audit->log(['action' => $action, 'entity' => 'User', 'entityId' => $id, 'tenantId' => null, 'before' => $before, 'after' => Js::obj($input)]);
        });
        $this->syncLibredesk($id);
        if (Js::truthy($email) && $email !== $previousEmail) {
            foreach ([$previousEmail, $email] as $to) {
                $this->mail->send(['to' => $to, 'template' => 'user.email.changed', 'subject' => 'Seu e-mail de acesso foi alterado — Orvya', 'html' => MailTemplates::mailTemplate('user.email.changed', 'E-mail de acesso alterado', '<p>Olá, '.MailTemplates::escapeHtml($u->name).'.</p><p>Um administrador alterou o endereço de e-mail usado para acessar sua conta no Orvya.</p><p>Enviamos este aviso ao endereço anterior e ao novo endereço cadastrado para que você possa verificar a alteração.</p><p>Se reconhece esta operação, utilize o novo endereço na próxima vez que entrar.</p>', ['label' => 'Acessar minha conta', 'url' => config('orvya.app_url').'/login'])]);
            }
        }

        return $this->detail($id);
    }

    public function remove(string $id): array
    {
        if ($id === Ctx::get()->userId) {
            throw Errors::rule('SELF_DELETE', 'Use outra conta de administrador para excluir esta conta.');
        }
        $this->assertNotPrimary($id);
        ['photoKey' => $photoKey, 'appleRefreshTokenEnc' => $appleToken] = Db::adminTx(function () use ($id) {
            Db::admin()->select('SELECT id FROM "User" WHERE "platformRole" = \'SUPER_ADMIN\' ORDER BY id FOR UPDATE');
            Db::admin()->select('SELECT id FROM "User" WHERE id = ? FOR UPDATE', [$id]);
            $user = User::admin()->find($id);
            if (! $user) {
                throw Errors::notFound('Usuário não encontrado.');
            }
            $this->assertCanManageUser($user);
            if ($user->platformRole === 'SUPER_ADMIN') {
                $this->assertNotLastSuperAdmin($id);
            }

            return UserDeletion::deleteWithinTransaction($user, $this->audit, 'user.delete');
        });
        app(AppleIdService::class)->revokeEncrypted($appleToken);
        // O vínculo ficou sem usuário: a sincronização completa desativa o agente no Libredesk.
        if (LibredeskAgent::admin()->whereNull('userId')->exists()) {
            $this->libredesk()->enqueue();
        }
        if ($photoKey) {
            try {
                $this->storage->remove($photoKey);
            } catch (Throwable) {
                // O arquivo órfão não impede a exclusão já confirmada.
            }
        }

        return ['removed' => true];
    }

    public function passwordReset(string $id, string $delivery): array
    {
        $u = $this->find($id);
        $this->assertNotPrimary($id);
        $this->assertCanManageUser($u);
        if ($delivery === 'LINK') {
            $this->rate->hit('sa:sensitive:'.Ctx::get()->userId, 10, 600);
        }
        if ($delivery === 'EMAIL' && ! $this->mail->smtpSettings()) {
            throw new AppError(503, 'SMTP_NOT_CONFIGURED', 'O SMTP não está configurado. Gere um link de redefinição.');
        }
        if ($delivery === 'EMAIL') {
            Suppressions::assertDeliverable($u->email, 'password.reset');
        }
        $token = Crypto::token(32);
        $expiresAt = Carbon::now()->addHour();
        if (! PasswordResetIssue::forIdentity($u, ['tokenHash' => Crypto::sha256($token), 'expiresAt' => $expiresAt])) {
            throw Errors::rule('RESET_UNAVAILABLE', 'Confira se a conta continua ativa e se o e-mail está atualizado.');
        }
        $link = config('orvya.app_url')."/reset-password/$token";
        if ($delivery === 'EMAIL') {
            $this->mail->send(['to' => $u->email, 'template' => 'password.reset', 'subject' => 'Redefinição de senha — Orvya', 'html' => MailTemplates::mailTemplate('password.reset', 'Redefina sua senha', '<p>Olá, '.MailTemplates::escapeHtml($u->name).'.</p><p>Um administrador do Orvya solicitou o envio deste link para você escolher uma nova senha.</p><p>O link é válido por <strong>1 hora</strong> e pode ser usado uma única vez.</p><p>Se não reconhece esta solicitação, não use o link e fale com o suporte. Sua senha só será alterada ao concluir a redefinição.</p><p>Se o link expirar, solicite um novo na tela de acesso.</p>', ['label' => 'Redefinir senha', 'url' => $link])]);
            $this->audit->log(['action' => 'user.password_reset.send', 'entity' => 'User', 'entityId' => $id, 'tenantId' => null]);

            return ['sent' => true];
        }
        $this->audit->log(['action' => 'user.password_reset.link', 'entity' => 'User', 'entityId' => $id, 'tenantId' => null]);

        return ['link' => $link, 'expiresAt' => $expiresAt];
    }

    /**
     * Ação em lote, item a item, com as mesmas regras da ação individual (inclusive quem pode gerenciar contas de
     * plataforma). Encerrar as próprias sessões fica de fora: seria sair do painel no meio da operação.
     *
     * @param  list<string>  $ids
     */
    public function bulk(string $action, array $ids): array
    {
        $users = User::admin()->whereIn('id', $ids)->get(['id', 'name'])->keyBy('id');
        $results = [];
        foreach (array_values(array_unique($ids)) as $id) {
            $name = $users->get($id)?->name;
            try {
                if (! $name) {
                    throw Errors::notFound('Usuário não encontrado.', 'USER_NOT_FOUND');
                }
                match ($action) {
                    'revoke-sessions' => Ctx::get()->userId === $id ? throw Errors::rule('SELF_SESSIONS', 'Suas próprias sessões não entram no lote.') : $this->revokeSessions($id),
                    'unlock' => $this->unlock($id),
                    'password-reset' => $this->passwordReset($id, 'EMAIL'),
                };
                $results[] = ['id' => $id, 'name' => $name, 'ok' => true];
            } catch (AppError $e) {
                $results[] = ['id' => $id, 'name' => $name, 'ok' => false, 'error' => $e->getMessage()];
            } catch (Throwable $e) {
                report($e);
                $results[] = ['id' => $id, 'name' => $name, 'ok' => false, 'error' => 'Falha inesperada; tente este item individualmente.'];
            }
        }
        $ok = count(array_filter($results, static fn ($r) => $r['ok']));

        return ['ok' => $ok, 'failed' => count($results) - $ok, 'results' => $results];
    }

    public function revokeSessions(string $id, ?string $sessionId = null): array
    {
        $this->assertCanManageUser($this->find($id));
        $count = Db::adminTx(static function () use ($id, $sessionId) {
            $query = Session::admin()->where('userId', $id)->whereNull('revokedAt');
            if (Js::truthy($sessionId)) {
                $query->where('id', 'like', Db::likeEscape($sessionId).'%');
            }

            return SessionService::revokeSessions($query);
        });
        $this->audit->log(['action' => 'user.sessions.revoke', 'entity' => 'User', 'entityId' => $id, 'tenantId' => null, 'after' => ['revoked' => $count, 'sessionId' => $sessionId]]);

        return ['revoked' => $count];
    }

    public function unlock(string $id): array
    {
        $user = $this->find($id);
        $this->assertCanManageUser($user);
        Db::adminTx(function () use ($user, $id) {
            $user->update(['failedLoginCount' => 0, 'lockedUntil' => null]);
            $this->audit->log(['action' => 'user.unlock', 'entity' => 'User', 'entityId' => $id, 'tenantId' => null]);
        });
        $emailHash = Crypto::sha256(mb_strtolower($user->email));
        try {
            $this->rate->reset(AuthService::loginEmailRateKey($emailHash));
            $this->rate->resetPrefix(AuthService::loginPairRatePrefix($emailHash));
        } catch (Throwable) {
            throw new AppError(503, 'RATE_LIMIT_UNAVAILABLE', 'A trava de login não pôde ser removida agora. Tente novamente em instantes.');
        }

        return $this->detail($id);
    }

    public function admins(): array
    {
        $first = self::firstAdmin();
        // Prisma ordena o enum pela posição declarada (NONE, SUPPORT, SUPER_ADMIN); desc coloca SUPER_ADMIN primeiro.
        $users = User::admin()->where('platformRole', '!=', 'NONE')->orderBy('platformRole', 'desc')->orderBy('name', 'asc')->get();
        $grantors = User::admin()->whereIn('id', $users->pluck('platformRoleGrantedById')->filter()->all())->get(['id', 'name'])->keyBy('id');
        $links = LibredeskSyncService::links($users->pluck('id')->all());

        return $users->map(static function ($u) use ($first, $grantors, $links) {
            $g = $u->platformRoleGrantedById ? $grantors->get($u->platformRoleGrantedById) : null;

            return [
                'id' => $u->id, 'name' => $u->name, 'email' => $u->email, 'platformRole' => $u->platformRole, 'isPrimary' => $first === $u->id,
                'platformAreas' => $first === $u->id ? Permissions::PLATFORM_AREAS : $u->platformAreas, 'isActive' => $u->isActive, 'lastLoginAt' => $u->lastLoginAt,
                'grantedAt' => $u->platformRoleGrantedAt, 'grantedBy' => $g ? ['id' => $g->id, 'name' => $g->name] : null,
                'libredesk' => LibredeskSyncService::view($u, $links[$u->id] ?? null),
                'cliAccess' => $u->cliAccess,
            ];
        })->values()->all();
    }

    private function adminView(string $id): ?array
    {
        return collect($this->admins())->firstWhere('id', $id);
    }

    public function lookup(?string $email = null): array
    {
        if (! Js::truthy($email)) {
            return ['user' => null];
        }
        $u = User::admin()->where('email', mb_strtolower(Js::trim($email)))->first(['id', 'name', 'email', 'platformRole']);

        return ['user' => $u];
    }

    private function notifyAll(string $subject, string $text): void
    {
        $this->lifecycle->notifySuperAdmins('superadmin.change', $subject, 'Acesso de plataforma alterado', '<p>'.MailTemplates::escapeHtml($text).'</p>');
    }

    public function grant(array $input): ?array
    {
        $this->rate->hit('sa:sensitive:'.Ctx::get()->userId, 10, 600);
        $u = User::admin()->where('email', $input['email'])->first();
        if ($u) {
            $this->assertNotPrimary($u->id);
        }
        if ($u && $u->platformRole !== 'NONE') {
            throw Errors::conflict('ALREADY_HAS_ROLE', 'Este usuário já possui papel de plataforma.');
        }
        $libredesk = ! empty($input['libredeskAccess']) && $input['role'] === 'SUPER_ADMIN';
        $libredeskRole = Js::truthy($input['libredeskRole'] ?? null) ? trim((string) $input['libredeskRole']) : null;
        if ($libredesk) {
            if (! $this->libredesk()->configured()) {
                throw new AppError(503, 'LIBREDESK_NOT_CONFIGURED', 'A integração com o Libredesk não está configurada (LIBREDESK_URL e LIBREDESK_API_KEY).');
            }
            if ($libredeskRole !== null) {
                $this->libredesk()->assertRoleExists($libredeskRole);
            }
        }
        $inviteLink = null;
        if (! $u) {
            if (! Js::truthy($input['name'] ?? null)) {
                throw Errors::field('name', 'Informe o nome.');
            }
            Suppressions::assertDeliverable($input['email'], 'superadmin.invite');
            $u = User::admin()->create(['email' => $input['email'], 'name' => $input['name'], 'passwordHash' => '!invite:'.Crypto::token(24)]);
            try {
                UserPreference::admin()->create(AuthService::defaultPreferences($u->id));
            } catch (Throwable) {
                // Preferências já existentes não impedem o convite.
            }
            $token = Crypto::token(32);
            if (! PasswordResetIssue::forIdentity($u, ['tokenHash' => Crypto::sha256($token), 'expiresAt' => Carbon::now()->addDays(7)])) {
                throw Errors::rule('RESET_UNAVAILABLE', 'Confira se a conta continua ativa e se o e-mail está atualizado.');
            }
            $inviteLink = config('orvya.app_url')."/reset-password/$token";
        }
        $me = Ctx::get();
        $areas = $input['platformAreas'] ?? Permissions::PLATFORM_AREAS;
        Db::adminTx(function () use ($u, $input, $areas, $me, $libredesk, $libredeskRole) {
            $before = ['platformRole' => $u->platformRole, 'platformAreas' => $u->platformAreas];
            $after = ['platformRole' => $input['role'], 'platformAreas' => $areas] + ($libredesk ? ['libredeskAccess' => true, 'libredeskRole' => $libredeskRole] : []);
            $u->update($after + ['platformRoleGrantedAt' => Carbon::now(), 'platformRoleGrantedById' => $me->userId]);
            $this->audit->log(['action' => 'superadmin.grant', 'entity' => 'User', 'entityId' => $u->id, 'tenantId' => null, 'before' => $before, 'after' => $after]);
        });
        $this->syncLibredesk($u->id);
        if ($inviteLink) {
            $this->mail->send(['to' => $u->email, 'template' => 'superadmin.invite', 'subject' => 'Convite para administrar a plataforma — Orvya', 'html' => MailTemplates::mailTemplate('superadmin.invite', 'Seu acesso à administração', '<p>Olá, '.MailTemplates::escapeHtml($u->name).'.</p><p>Um administrador concedeu a você acesso ao painel de administração do Orvya. Defina sua senha para começar.</p><p>O link é válido por <strong>7 dias</strong> e pode ser usado uma única vez. Se expirar, solicite um novo convite ao administrador.</p><p>Esse acesso permite operações administrativas conforme as permissões concedidas. Use uma senha exclusiva e mantenha suas credenciais protegidas.</p>', ['label' => 'Definir minha senha', 'url' => $inviteLink])]);
        }
        $this->notifyAll('Acesso de plataforma concedido — Orvya', ($me->userName ?? 'Um Super Admin').' concedeu acesso de '.Schemas::PLATFORM_ROLE_LABEL[$input['role']]." a {$u->name} ({$u->email}).");

        return $this->adminView($u->id);
    }

    /** Ninguém altera nem remove o próprio acesso de plataforma: evita perder o acesso por engano. */
    private function assertNotSelf(string $userId, string $what): void
    {
        if (Ctx::get()->userId === $userId) {
            throw Errors::rule('SELF_PLATFORM_ACCESS', "Você não pode {$what} o próprio acesso de plataforma. Peça a outro Super Admin com acesso total.");
        }
    }

    public function setRole(string $userId, string $role, ?array $areas = null): ?array
    {
        $u = $this->find($userId);
        $this->assertNotPrimary($userId);
        $this->assertNotSelf($userId, 'alterar');
        if ($u->platformRole === 'NONE') {
            throw Errors::notFound('Este usuário não possui papel de plataforma.');
        }
        $current = $u->platformAreas ?? [];
        $platformAreas = $areas ?? $current;
        if ($u->platformRole === $role && count($platformAreas) === count($current) && ! array_diff($platformAreas, $current)) {
            return $this->adminView($userId);
        }
        Db::adminTx(function () use ($u, $userId, $role, $platformAreas, $current) {
            $before = ['platformRole' => $u->platformRole, 'platformAreas' => $current];
            if ($u->platformRole === 'SUPER_ADMIN' && $role !== 'SUPER_ADMIN') {
                $this->assertNotLastSuperAdmin($userId);
            }
            // A CLI é só de Super Admin com Operação: sem isso, desliga, e só volta se alguém a ligar de novo.
            $keepsCli = $u->cliAccess && $role === 'SUPER_ADMIN' && in_array('OPERATIONS', $platformAreas, true);
            $u->update(['platformRole' => $role, 'platformAreas' => $platformAreas, 'cliAccess' => $keepsCli]);
            $this->audit->log(['action' => 'superadmin.update', 'entity' => 'User', 'entityId' => $userId, 'tenantId' => null, 'before' => $before, 'after' => ['platformRole' => $role, 'platformAreas' => $platformAreas]]);
        });
        $this->syncLibredesk($userId);
        $this->notifyAll('Papel de plataforma alterado — Orvya', (Ctx::get()->userName ?? 'Um Super Admin')." alterou o papel de {$u->name} para ".Schemas::PLATFORM_ROLE_LABEL[$role].'.');

        return $this->adminView($userId);
    }

    /**
     * Acesso à CLI (docs/modulos/cli.md), ligado por pessoa. Vale também para o administrador padrão e para si: a CLI nasce desligada
     * para todos, e quem a abre ainda precisa da senha do root do servidor.
     */
    public function setCli(string $userId, bool $access): ?array
    {
        $u = $this->find($userId);
        if ($u->platformRole === 'NONE') {
            throw Errors::notFound('Este usuário não possui papel de plataforma.');
        }
        if ($u->cliAccess === $access) {
            return $this->adminView($userId);
        }
        if ($access && ($u->platformRole !== 'SUPER_ADMIN' || ! (self::firstAdmin() === $userId || in_array('OPERATIONS', $u->platformAreas ?? [], true)))) {
            throw Errors::rule('CLI_NEEDS_OPERATIONS', 'A CLI só pode ser ligada para Super Admin com acesso à área Operação.');
        }
        Db::adminTx(function () use ($u, $userId, $access) {
            $u->update(['cliAccess' => $access]);
            $this->audit->log(['action' => $access ? 'superadmin.cli.grant' : 'superadmin.cli.revoke', 'entity' => 'User', 'entityId' => $userId, 'tenantId' => null, 'before' => ['cliAccess' => ! $access], 'after' => ['cliAccess' => $access]]);
        });
        $this->notifyAll($access ? 'Acesso à CLI concedido — Orvya' : 'Acesso à CLI removido — Orvya', (Ctx::get()->userName ?? 'Um Super Admin').($access ? ' ligou' : ' desligou')." a CLI do servidor para {$u->name} ({$u->email}).");

        return $this->adminView($userId);
    }

    public function revoke(string $userId): void
    {
        $u = $this->find($userId);
        $this->assertNotPrimary($userId);
        $this->assertNotSelf($userId, 'remover');
        if ($u->platformRole === 'NONE') {
            throw Errors::notFound('Este usuário não possui papel de plataforma.');
        }
        Db::adminTx(function () use ($u, $userId) {
            $before = ['platformRole' => $u->platformRole, 'platformAreas' => $u->platformAreas];
            if ($u->platformRole === 'SUPER_ADMIN') {
                $this->assertNotLastSuperAdmin($userId);
            }
            // Sem papel de plataforma, sem Libredesk e sem CLI: um novo acesso de plataforma não devolve o agente sozinho.
            $u->update(['platformRole' => 'NONE', 'platformAreas' => [], 'platformRoleGrantedAt' => null, 'platformRoleGrantedById' => null, 'libredeskAccess' => false, 'cliAccess' => false]);
            Session::admin()->where('userId', $userId)->whereNull('revokedAt')->update(['revokedAt' => Carbon::now()]);
            $this->audit->log(['action' => 'superadmin.revoke', 'entity' => 'User', 'entityId' => $userId, 'tenantId' => null, 'before' => $before, 'after' => ['platformRole' => 'NONE', 'platformAreas' => []]]);
        });
        $this->syncLibredesk($userId);
        $this->notifyAll('Acesso de plataforma removido — Orvya', (Ctx::get()->userName ?? 'Um Super Admin')." removeu o acesso de plataforma de {$u->name} ({$u->email}).");
    }
}
