<?php

namespace App\Modules\Office;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Services\MailService;
use App\Core\Services\MailTemplates;
use App\Core\Support\Crypto;
use App\Core\Support\Js;
use App\Core\Support\MemberIdentity;
use App\Core\Support\MemberRemoval;
use App\Models\Contact;
use App\Models\Membership;
use App\Models\Tenant;
use App\Models\User;
use App\Modules\Email\Suppressions;
use App\Modules\Tenants\PlanLimitsService;
use Closure;
use Collator;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Carbon;

/** Usuários do escritório e clientes do portal (Admin › Acesso). Convites com token sha256 e validade de 7 dias. */
class MembersService
{
    private const INVITE_DAYS = 7;

    private const USER_LIMIT_MESSAGE = 'Você atingiu o limite de usuários do seu plano. Faça o upgrade do seu plano para adicionar mais usuários.';

    private const USER_FIELDS = ['id', 'name', 'email', 'lastLoginAt', 'nickname'];

    public function __construct(
        private MailService $mail,
        private AuditService $audit,
        private PlanLimitsService $limits,
        private OfficeService $office,
    ) {}

    /**
     * Busca por nome só alcança quem aceitou; do convidado, valem o nome digitado aqui e o e-mail. A política de
     * User esconde o convidado do papel do escritório, então o e-mail dele é resolvido em `$invitedByEmail`.
     *
     * @param  list<string>  $invitedByEmail
     */
    private static function memberSearch(string $term, array $invitedByEmail): Closure
    {
        $like = '%'.Db::likeEscape($term).'%';

        return static fn ($q) => $q
            ->where(static fn ($accepted) => $accepted->whereNot(MemberIdentity::unaccepted())->whereHas('user', static fn ($u) => $u->select('id')->where(static fn ($w) => $w->whereRaw(Db::textLike('name'), [$like])->orWhere('email', 'ilike', $like))))
            ->orWhere(static fn ($invited) => $invited->where(MemberIdentity::unaccepted())->where(static fn ($s) => $s->whereRaw(Db::textLike('inviteName'), [$like])->orWhereIn('userId', $invitedByEmail)));
    }

    /** @return array<string, mixed> */
    private function view(Membership $m): array
    {
        return [
            'id' => $m->id,
            'userId' => $m->userId,
            'name' => MemberIdentity::memberName($m, $m->user),
            'email' => $m->user->email,
            'profile' => $m->profile,
            'isAdmin' => $m->isAdmin,
            'canAccessFinancial' => $m->canAccessFinancial,
            'canAccessHonoraries' => $m->canAccessHonoraries,
            'status' => $m->status,
            'isCustomerPortal' => $m->isCustomerPortal,
            'contactId' => $m->contactId,
            'inviteExpiresAt' => $m->inviteExpiresAt,
            'inviteCancelled' => $m->status === 'INACTIVE' && ! $m->acceptedAt,
            'lastLoginAt' => MemberIdentity::isUnaccepted($m) ? null : $m->user->lastLoginAt,
            'createdAt' => $m->createdAt,
            'isMe' => $m->userId === Ctx::get()->userId,
        ];
    }

    /** Ids dos convidados (vínculo não aceito neste escritório) cujo e-mail contém o termo; nunca de outro escritório. */
    private function searchWhere(string $term): Closure
    {
        $tenantId = Ctx::tenantId();
        $ids = User::admin()->where('email', 'ilike', '%'.Db::likeEscape($term).'%')
            ->whereHas('memberships', static fn ($m) => $m->where('tenantId', $tenantId)->where(MemberIdentity::unaccepted()))
            ->limit(200)->pluck('id')->all();

        return self::memberSearch($term, $ids);
    }

    /**
     * Os vínculos já vêm filtrados pelo escritório; o usuário é lido à parte porque a política de `User`
     * oculta convidados, e um `with` em relação obrigatória falharia nessas linhas. `view` decide o que sai.
     *
     * @param  Collection<int, Membership>  $rows
     * @return Collection<int, Membership>
     */
    private function withUsers(Collection $rows): Collection
    {
        $ids = $rows->pluck('userId')->unique()->values()->all();
        $byId = User::admin()->whereIn('id', $ids)->get(self::USER_FIELDS)->keyBy('id');

        return $rows->each(static fn (Membership $r) => $r->setRelation('user', $byId->get($r->userId)));
    }

    private static function collator(): Collator
    {
        return new Collator('pt_BR');
    }

    public function list(array $q): array
    {
        $term = isset($q['q']) ? Js::trim($q['q']) : '';
        $query = Membership::query()->where('isCustomerPortal', false);
        if ($q['activeOnly']) {
            $query->where('status', 'ACTIVE');
        }
        if ($term !== '') {
            $query->where($this->searchWhere($term));
        }
        // Ordena pelo nome exibido: ordenar no banco revelaria a posição do nome global do convidado.
        $open = MemberRemoval::openActivities(Ctx::tenantId());
        $views = $this->withUsers($query->get())->map(fn (Membership $r) => $this->view($r) + ($open[$r->userId] ?? ['openActivities' => 0, 'ownOpenActivities' => 0, 'openTeams' => []]))->all();
        $collator = self::collator();
        usort($views, static fn ($a, $b) => $collator->compare($a['name'], $b['name']));

        return $views;
    }

    private function findMember(string $id): Membership
    {
        $m = Membership::query()->where('id', $id)->first();
        if (! $m) {
            throw Errors::notFound('Usuário não encontrado.');
        }

        return $this->withUsers(new Collection([$m]))->first();
    }

    /**
     * Contato ativo, lido com FOR SHARE até o fim da transação. A exclusão do contato grava `deletedAt` e depois
     * desativa os acessos dele: com a linha compartilhada, ou a exclusão espera esta gravação (e desativa o acesso
     * gravado aqui), ou esta leitura espera a exclusão e vê o contato excluído.
     */
    private static function lockActiveContact(?string $contactId): bool
    {
        return $contactId !== null && Contact::query()->where('id', $contactId)->whereNull('deletedAt')->sharedLock()->first(['id']) !== null;
    }

    /**
     * Um acesso ao portal por contato, e só de contato que ainda existe. Excluir o contato (ou a limpeza de conta)
     * desativa o acesso dele; reativar ou reenviar não pode devolver ao cliente os processos, faturas e documentos do
     * contato excluído, nem deixar dois acessos valendo para o mesmo contato. Chamar sob `withMembersLock`.
     */
    private function assertPortalContactAvailable(Membership $m): void
    {
        if (! self::lockActiveContact($m->contactId)) {
            throw Errors::rule('PORTAL_CONTACT_REMOVED', 'O contato deste cliente foi excluído. Para liberar o portal, convide o cliente a partir de um contato ativo.');
        }
        $other = Membership::query()->where('contactId', $m->contactId)->where('isCustomerPortal', true)->where('status', '!=', 'INACTIVE')->where('id', '!=', $m->id)->exists();
        if ($other) {
            throw Errors::rule('PORTAL_CONTACT_HAS_ACCESS', 'Este contato já possui outro acesso ao portal. Desative o outro acesso antes.');
        }
    }

    /** Vaga de usuário (limite `maxUsers` do plano). */
    private function assertSeat(): void
    {
        ['limits' => $limits, 'usage' => $usage] = $this->limits->summary();
        if ($limits['maxUsers'] < $usage['users'] + 1) {
            throw Errors::planLimit(self::USER_LIMIT_MESSAGE, ['limit' => 'maxUsers', 'used' => $usage['users'], 'max' => $limits['maxUsers'], 'remaining' => max(0, $limits['maxUsers'] - $usage['users'])]);
        }
    }

    /**
     * Vagas e "último administrador" são regras sobre o conjunto de vínculos: a verificação e a gravação ocorrem
     * na mesma transação, sob um bloqueio do escritório, para que pedidos simultâneos vejam o resultado um do outro.
     */
    private function withMembersLock(Closure $fn): mixed
    {
        $tenantId = Ctx::tenantId();

        return Db::tx(static function () use ($fn, $tenantId) {
            Db::app()->statement('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ["$tenantId:memberships"]);

            return $fn();
        });
    }

    /** Usuário global pelo e-mail; cria com senha inutilizável (definida ao aceitar o convite). */
    private function findOrCreateUser(string $email, string $name): User
    {
        return Db::adminTx(function () use ($email, $name) {
            // Mesmo bloqueio da confirmação do cadastro, inclusive para convites de escritórios distintos.
            Db::admin()->statement('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ['signup-email:'.$email]);
            $user = User::admin()->firstOrCreate(['email' => $email], ['name' => $name, 'passwordHash' => '!invite:'.Crypto::token(24)]);
            if ($user->wasRecentlyCreated) {
                $this->audit->log(['action' => 'user.create.invite', 'entity' => 'User', 'entityId' => $user->id, 'after' => ['email' => $email, 'name' => $name]]);
            }

            return $user;
        });
    }

    /** @return array{token: string, inviteTokenHash: string, inviteExpiresAt: Carbon} */
    private function newInvite(): array
    {
        $token = Crypto::token(32);

        return ['token' => $token, 'inviteTokenHash' => Crypto::sha256($token), 'inviteExpiresAt' => Carbon::now()->addMilliseconds(self::INVITE_DAYS * 86400000)];
    }

    /**
     * Acesso desativado do portal com o mesmo e-mail, que o convite novo reaproveita: o vínculo é um por pessoa no
     * escritório. Qualquer outro vínculo recusa o convite. Chamar sob `withMembersLock`.
     */
    private static function reusableAccess(string $userId): ?Membership
    {
        $m = Membership::query()->where('userId', $userId)->first();
        if ($m && ! ($m->isCustomerPortal && $m->status === 'INACTIVE')) {
            throw Errors::field('email', 'Este e-mail já possui um vínculo com o escritório. Confira a lista de acessos.');
        }

        return $m;
    }

    /**
     * Grava o convite pendente. No vínculo reaproveitado, o aceite anterior não vale: só o convite novo abre o acesso.
     *
     * @param  array{token: string, inviteTokenHash: string, inviteExpiresAt: Carbon}  $inv
     * @param  array<string, mixed>  $data
     */
    private static function saveInvite(?Membership $previous, string $tenantId, string $userId, array $inv, array $data): Membership
    {
        $data += ['status' => 'INVITED', 'invitedById' => Ctx::userId(), 'inviteTokenHash' => $inv['inviteTokenHash'], 'inviteExpiresAt' => $inv['inviteExpiresAt']];
        if (! $previous) {
            return Membership::query()->create(['tenantId' => $tenantId, 'userId' => $userId] + $data);
        }
        $previous->forceFill($data + ['acceptedAt' => null, 'createdAt' => Carbon::now()])->save();

        return $previous;
    }

    private function sendInvite(string $userId, string $name, string $token, bool $portal): void
    {
        $tenantId = Ctx::tenantId();
        // A troca do e-mail invalida os convites. Leia o destino após gravar o token, nunca da cópia anterior ao bloqueio.
        $email = User::admin()->whereKey($userId)->whereHas('memberships', static fn ($m) => $m->where('tenantId', $tenantId)->where('inviteTokenHash', Crypto::sha256($token)))->value('email');
        if ($email === null) {
            return;
        }
        $tenantName = Tenant::admin()->where('id', $tenantId)->value('name');
        $inviter = Ctx::get()->userName ?? 'O administrador';
        $url = config('orvya.app_url')."/invite/$token";
        $e = MailTemplates::escapeHtml(...);
        $office = $e($tenantName ?? 'escritório');
        $days = self::INVITE_DAYS;
        $body = $portal
            ? "<p>Olá, {$e($name)}.</p><p>{$e($inviter)} convidou você para o <strong>Portal do Cliente</strong> do escritório <strong>$office</strong> no Orvya.</p><p>No portal, você poderá consultar as informações que o escritório disponibilizar para você, conforme suas permissões.</p><p>O convite é válido por <strong>$days dias</strong>. Se expirar, solicite um novo convite ao escritório.</p>"
            : "<p>Olá, {$e($name)}.</p><p>{$e($inviter)} convidou você para o escritório <strong>$office</strong> no Orvya, a plataforma de gestão para escritórios de advocacia.</p><p>Aceite o convite para acessar o ambiente com as permissões definidas pelo administrador.</p><p>O convite é válido por <strong>$days dias</strong>. Se expirar, solicite um novo convite a quem enviou.</p>";
        $this->mail->send([
            'to' => $email,
            'tenantId' => $tenantId,
            'template' => $portal ? 'portal.invite' : 'membership.invite',
            'subject' => $portal ? 'Acesso ao Portal do Cliente — '.($tenantName ?? 'Orvya') : 'Convite para o escritório '.($tenantName ?? '').' — Orvya',
            'html' => MailTemplates::mailTemplate($portal ? 'portal.invite' : 'membership.invite', $portal ? 'Seu acesso ao Portal do Cliente' : 'Você foi convidado para o Orvya', $body, ['label' => $portal ? 'Acessar o portal' : 'Aceitar convite', 'url' => $url]),
        ]);
    }

    public function invite(array $input): array
    {
        $tenantId = Ctx::tenantId();
        $existingUser = User::admin()->where('email', $input['email'])->first();
        if ($existingUser) {
            $m = Membership::query()->where('userId', $existingUser->id)->first();
            if ($m?->isCustomerPortal && $m->status !== 'INACTIVE') {
                throw Errors::field('email', 'Este e-mail já está cadastrado como cliente do portal. Desative o acesso dele em Clientes antes de convidar.');
            }
            if ($m?->status === 'INACTIVE' && ! $m->isCustomerPortal) {
                throw Errors::field('email', $m->acceptedAt ? 'Este usuário está desativado. Reative-o na lista de usuários.' : 'Este convite foi cancelado. Reenvie-o na lista de usuários.');
            }
            if ($m && ! $m->isCustomerPortal) {
                throw Errors::field('email', 'Este e-mail já possui acesso ao escritório.');
            }
        }
        Suppressions::assertDeliverable($input['email'], 'membership.invite', 'email');
        // Falha cedo, sem criar o usuário global; a verificação que vale é a repetida sob o bloqueio.
        $this->assertSeat();
        $user = $existingUser ?? $this->findOrCreateUser($input['email'], $input['name']);
        $inv = $this->newInvite();
        $m = $this->withMembersLock(function () use ($tenantId, $user, $input, $inv) {
            $this->assertSeat();
            $previous = self::reusableAccess($user->id);
            $before = $previous?->contactId;
            $row = self::saveInvite($previous, $tenantId, $user->id, $inv, [
                'inviteName' => $input['name'],
                'profile' => $input['profile'],
                'isCustomerPortal' => false,
                'contactId' => null,
                'isAdmin' => $input['profile'] === 'COLLABORATOR' ? false : $input['isAdmin'],
                'canAccessFinancial' => $input['canAccessFinancial'],
                'canAccessHonoraries' => $input['canAccessHonoraries'],
            ]);
            $this->audit->log(['action' => 'membership.invite', 'entity' => 'Membership', 'entityId' => $row->id, 'before' => $previous ? ['isCustomerPortal' => true, 'contactId' => $before] : null, 'after' => ['email' => $user->email, 'profile' => $row->profile, 'isAdmin' => $row->isAdmin, 'canAccessFinancial' => $row->canAccessFinancial, 'canAccessHonoraries' => $row->canAccessHonoraries]], 'pgsql');

            return $row;
        });
        $this->sendInvite($user->id, $input['name'], $inv['token'], false);
        $m->setRelation('user', $user);

        return $this->view($m);
    }

    public function resendInvite(string $id): array
    {
        $m = $this->findMember($id);
        if (! MemberIdentity::isUnaccepted($m)) {
            throw Errors::rule('NOT_INVITED', 'Este usuário já aceitou o convite.');
        }
        // Antes de trocar o token: o convite que a pessoa já tem continua valendo.
        Suppressions::assertDeliverable($m->user->email, $m->isCustomerPortal ? 'portal.invite' : 'membership.invite');
        $inv = $this->newInvite();
        $this->withMembersLock(function () use ($id, $m, $inv) {
            $current = Membership::query()->where('id', $id)->where('tenantId', $m->tenantId)->first();
            if (! $current) {
                throw Errors::notFound('Usuário não encontrado.');
            }
            if (! MemberIdentity::isUnaccepted($current)) {
                throw Errors::rule('NOT_INVITED', 'Este usuário já aceitou o convite.');
            }
            // Convite cancelado volta a ser pendente e passa a ocupar vaga de novo.
            if ($current->status === 'INACTIVE' && ! $current->isCustomerPortal) {
                $this->assertSeat();
            }
            if ($current->isCustomerPortal) {
                $this->assertPortalContactAvailable($current);
            }
            // O aceite usa um UPDATE condicional e pode terminar depois da leitura acima.
            if (! Membership::query()->where('id', $id)->where(MemberIdentity::unaccepted())->update(['status' => 'INVITED', 'inviteTokenHash' => $inv['inviteTokenHash'], 'inviteExpiresAt' => $inv['inviteExpiresAt']])) {
                throw Errors::rule('NOT_INVITED', 'Este usuário já aceitou o convite.');
            }
            $this->audit->log(['action' => 'membership.invite.resend', 'entity' => 'Membership', 'entityId' => $id], 'pgsql');
        });
        $this->sendInvite($m->userId, MemberIdentity::memberName($m, $m->user), $inv['token'], $m->isCustomerPortal);

        return ['ok' => true, 'inviteExpiresAt' => $inv['inviteExpiresAt']];
    }

    /**
     * O perfil e as permissões que valem depois da mudança: o Colaborador nunca administra o escritório.
     *
     * @param  array<string, mixed>  $current
     * @param  array<string, mixed>  $input
     * @return array{profile: string, isAdmin: bool, canAccessFinancial: bool, canAccessHonoraries: bool}
     */
    public static function accessAfter(array $current, array $input): array
    {
        $after = [];
        foreach (['profile', 'isAdmin', 'canAccessFinancial', 'canAccessHonoraries'] as $field) {
            $after[$field] = $input[$field] ?? $current[$field];
        }
        if ($after['profile'] === 'COLLABORATOR') {
            if (($input['isAdmin'] ?? null) === true) {
                throw Errors::field('isAdmin', 'O perfil Colaborador não pode ser administrador.');
            }
            $after['isAdmin'] = false;
        }

        return $after;
    }

    public function update(string $id, array $input): array
    {
        $m = $this->findMember($id);
        $transferTo = $input['transferTo'] ?? null;
        if ($transferTo !== null && (($input['status'] ?? null) !== 'INACTIVE' || $transferTo === $m->userId || ! MemberRemoval::canReceive($m->tenantId, $transferTo))) {
            throw Errors::field('transferTo', 'Escolha outra pessoa ativa do escritório para receber as atividades.');
        }
        $pick = static fn (Membership $x) => ['profile' => $x->profile, 'isAdmin' => $x->isAdmin, 'canAccessFinancial' => $x->canAccessFinancial, 'canAccessHonoraries' => $x->canAccessHonoraries, 'status' => $x->status];
        ['before' => $before, 'updated' => $updated] = $this->withMembersLock(function () use ($id, $m, $input, $pick) {
            // Relê sob o bloqueio: outro pedido pode ter alterado este vínculo ou os demais administradores.
            $current = Membership::query()->where('id', $id)->where('tenantId', $m->tenantId)->first();
            if (! $current) {
                throw Errors::notFound('Usuário não encontrado.');
            }
            $access = self::accessAfter($pick($current), $input);
            $profile = $access['profile'];
            $isAdmin = $access['isAdmin'] && ! $current->isCustomerPortal;
            $status = $input['status'] ?? $current->status;
            // Como na exclusão (SELF_DELETE): quem desativaria o próprio acesso pede a outro administrador.
            if ($status === 'INACTIVE' && $current->status !== 'INACTIVE' && $current->userId === Ctx::userId()) {
                throw Errors::rule('SELF_DEACTIVATE', 'Peça a outro administrador para desativar seu acesso.');
            }
            // ACTIVE só nasce do aceite: nem convite pendente nem convite cancelado viram vínculo por aqui.
            if ($status === 'ACTIVE' && $current->status === 'INVITED') {
                throw Errors::rule('INVITE_PENDING', 'O usuário ficará ativo ao aceitar o convite.');
            }
            if ($status === 'ACTIVE' && $current->status === 'INACTIVE' && ! $current->acceptedAt) {
                throw Errors::rule('INVITE_NOT_ACCEPTED', 'Este convite foi cancelado. Reenvie o convite para que o usuário aceite.');
            }
            if ($status === 'ACTIVE' && $current->status !== 'ACTIVE' && ! $current->isCustomerPortal) {
                $this->assertSeat();
            }
            if ($status === 'ACTIVE' && $current->status !== 'ACTIVE' && $current->isCustomerPortal) {
                $this->assertPortalContactAvailable($current);
            }
            // Não permitir remover o último administrador ativo. Como na exclusão (MemberRemoval), só conta quem ainda
            // consegue entrar: conta global desativada não administra o escritório. A conexão administrativa lê
            // `User.isActive`, que o papel do escritório não enxerga; o bloqueio acima serializa as duas.
            if ($current->isAdmin && $current->status === 'ACTIVE' && (! $isAdmin || $status !== 'ACTIVE')) {
                $others = Membership::admin()->where('tenantId', $m->tenantId)->where('isAdmin', true)->where('status', 'ACTIVE')->where('isCustomerPortal', false)->where('id', '!=', $id)
                    ->whereHas('user', static fn ($u) => $u->where('isActive', true))->count();
                if ($others === 0) {
                    throw Errors::rule('LAST_ADMIN', 'O escritório precisa de pelo menos um administrador ativo.');
                }
            }
            $office = Tenant::query()->where('id', $m->tenantId)->firstOrFail(['ownerUserId']);
            if ($current->userId === $office->ownerUserId && ($status === 'INACTIVE' || ! $isAdmin)) {
                throw Errors::rule('OWNER_PROTECTED', 'O titular não pode ser desativado nem perder o acesso de administrador. Transfira a titularidade antes.');
            }
            if ($profile !== 'COORDINATOR' || $status !== 'ACTIVE') {
                MemberRemoval::assertOtherCoordinator($current);
            }
            $before = $pick($current);
            $previousStatus = $current->status;
            $current->update([
                'isAdmin' => $isAdmin,
                'status' => $status,
            ] + $access + ($status === 'INACTIVE' ? ['inviteTokenHash' => null, 'inviteExpiresAt' => null] : []));
            $action = $status !== $previousStatus ? 'membership.'.($status === 'INACTIVE' ? 'deactivate' : 'activate') : 'membership.update';
            $this->audit->log(['action' => $action, 'entity' => 'Membership', 'entityId' => $id, 'before' => $before, 'after' => $pick($current)], 'pgsql');

            return ['before' => $before, 'updated' => $current];
        });
        if ($updated->status === 'INACTIVE' && $before['status'] !== 'INACTIVE') {
            $this->office->revokeUserSessions($m->userId);
            MemberRemoval::handOverPublicationSearches($m->tenantId, Ctx::userId());
        }
        $moved = $transferTo === null ? null : Db::adminTx(static fn () => MemberRemoval::transferOpenActivities($m->tenantId, $m->userId, $transferTo, Ctx::userId()));
        $updated->setRelation('user', $m->user);

        return $this->view($updated) + ($moved === null ? [] : ['transferredActivities' => $moved['transferred'], 'keptActivities' => $moved['kept'], 'joinedTeams' => $moved['joinedTeams'], 'keptTeams' => $moved['keptTeams']]);
    }

    public function remove(string $id): array
    {
        $member = $this->findMember($id);
        if ($member->userId === Ctx::userId()) {
            throw Errors::rule('SELF_DELETE', 'Peça a outro administrador para excluir seu vínculo.');
        }

        // Sessões são globais; a exclusão usa a conexão administrativa após validar o vínculo via RLS.
        return Db::adminTx(function () use ($id, $member) {
            $tenantId = Ctx::tenantId();
            Db::admin()->statement('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ["$tenantId:memberships"]);
            $result = MemberRemoval::removeOfficeMembership($tenantId, $id, Ctx::userId());
            $this->audit->log(['action' => 'membership.delete', 'entity' => 'Membership', 'entityId' => $id, 'before' => ['userId' => $member->userId], 'after' => $result]);

            return ['removed' => true] + $result;
        });
    }

    // ---------------- Clientes do portal ----------------

    public function listPortalClients(array $q): array
    {
        $term = isset($q['q']) ? Js::trim($q['q']) : '';
        $query = Membership::query()->where('isCustomerPortal', true);
        if ($q['activeOnly']) {
            $query->where('status', 'ACTIVE');
        }
        if ($term !== '') {
            $query->where($this->searchWhere($term));
        }
        $rows = $query->orderByDesc('createdAt')->get();
        $contactIds = $rows->pluck('contactId')->filter()->values()->all();
        $byId = $contactIds !== [] ? Contact::query()->whereIn('id', $contactIds)->get(['id', 'name'])->pluck('name', 'id') : collect();

        return $this->withUsers($rows)->map(fn (Membership $r) => $this->view($r) + ['contactName' => $r->contactId ? ($byId[$r->contactId] ?? null) : null])->all();
    }

    public function invitePortalClient(array $input): array
    {
        $tenantId = Ctx::tenantId();
        $contact = Contact::query()->where('id', $input['contactId'])->whereNull('deletedAt')->first();
        if (! $contact) {
            throw Errors::field('contactId', 'Contato não encontrado.');
        }
        $already = Membership::query()->where('contactId', $contact->id)->where('isCustomerPortal', true)->where('status', '!=', 'INACTIVE')->first();
        if ($already) {
            throw Errors::field('contactId', 'Este contato já possui acesso ao portal.');
        }
        $existingUser = User::admin()->where('email', $input['email'])->first();
        if ($existingUser) {
            $m = Membership::query()->where('userId', $existingUser->id)->first();
            if ($m && ! $m->isCustomerPortal) {
                throw Errors::field('email', 'Este e-mail pertence a um usuário do escritório.');
            }
            if ($m && $m->status !== 'INACTIVE') {
                throw Errors::field('email', 'Este e-mail já possui acesso ao portal. Para mudar o contato, desative esse acesso em Clientes e convide de novo.');
            }
        }
        Suppressions::assertDeliverable($input['email'], 'portal.invite', 'email');
        $user = $existingUser ?? $this->findOrCreateUser($input['email'], $contact->name);
        $inv = $this->newInvite();
        $m = $this->withMembersLock(function () use ($tenantId, $user, $contact, $inv) {
            // Repetidas sob o bloqueio: o contato excluído ao mesmo tempo não recebe convite, e dois convites simultâneos
            // para o mesmo contato não passam juntos.
            if (! self::lockActiveContact($contact->id)) {
                throw Errors::field('contactId', 'Contato não encontrado.');
            }
            if (Membership::query()->where('contactId', $contact->id)->where('isCustomerPortal', true)->where('status', '!=', 'INACTIVE')->exists()) {
                throw Errors::field('contactId', 'Este contato já possui acesso ao portal.');
            }
            $previous = self::reusableAccess($user->id);
            $before = $previous?->contactId;
            $row = self::saveInvite($previous, $tenantId, $user->id, $inv, [
                'inviteName' => $contact->name,
                'profile' => 'COLLABORATOR',
                'isCustomerPortal' => true,
                'contactId' => $contact->id,
            ]);
            $this->audit->log(['action' => 'portal.invite', 'entity' => 'Membership', 'entityId' => $row->id, 'before' => $previous ? ['contactId' => $before] : null, 'after' => ['email' => $user->email, 'contactId' => $contact->id]], 'pgsql');

            return $row;
        });
        $this->sendInvite($user->id, $contact->name, $inv['token'], true);
        $m->setRelation('user', $user);

        return $this->view($m) + ['contactName' => $contact->name];
    }
}
