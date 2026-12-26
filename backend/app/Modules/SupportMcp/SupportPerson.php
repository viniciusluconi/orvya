<?php

namespace App\Modules\SupportMcp;

use App\Core\Context\Ctx;
use App\Core\Context\MemberCtx;
use App\Core\Context\RequestCtx;
use App\Models\Membership;
use App\Models\TeamMember;
use App\Models\User;
use App\Modules\Auth\AuthService;
use Illuminate\Support\Collection;

/**
 * Quem está no atendimento e o escritório da conversa. A identidade vem sempre do Chatwoot (id do login assinado pelo app ou
 * e-mail confirmado por código), nunca do que a pessoa escreve.
 */
final class SupportPerson
{
    /** Identifica o atendimento nas sessões temporárias e na auditoria. */
    public const USER_AGENT = 'Orvya Atendimento (assistente)';

    /** @var list<string>|null as equipes da pessoa neste escritório, lidas uma vez */
    private ?array $teamIds = null;

    /** @param Collection<int, Membership> $memberships vínculos em escritórios não excluídos */
    private function __construct(
        public readonly User $user,
        public readonly Collection $memberships,
        public readonly ?Membership $membership,
    ) {}

    public static function find(mixed $customer, mixed $office): self
    {
        $value = is_string($customer) ? trim($customer) : '';
        if ($value === '') {
            throw new SupportToolDenied('A identidade da pessoa não foi confirmada.');
        }
        $user = str_contains($value, '@')
            ? User::admin()->where('email', mb_strtolower($value, 'UTF-8'))->first()
            : User::admin()->find($value);
        if (! $user) {
            throw new SupportToolDenied('Esta consulta não encontrou um cadastro para esta pessoa. Não conclua que ela não tem conta no Orvya: confira se entra com outro e-mail e siga ajudando com a central de ajuda.');
        }
        if ($user->platformRole !== 'NONE') {
            throw new SupportToolDenied('Contas da equipe do Orvya não são atendidas por aqui. Para ver ou resolver algo de um escritório, a pessoa precisa entrar no app com um usuário desse escritório.');
        }
        $memberships = Membership::admin()->with('tenant')->where('userId', $user->id)
            ->whereHas('tenant', static fn ($query) => $query->whereNull('deletedAt'))->orderBy('createdAt')->get();

        return new self($user, $memberships, self::chooseOffice($user, $memberships, is_string($office) ? trim($office) : ''));
    }

    /** @param Collection<int, Membership> $memberships */
    private static function chooseOffice(User $user, Collection $memberships, string $office): ?Membership
    {
        $usable = $memberships->filter(static fn (Membership $m) => $m->status === 'ACTIVE' && ! $m->isCustomerPortal);
        if ($office === '') {
            return $usable->firstWhere('tenantId', app(AuthService::class)->pickTenant($user->id, $user->lastTenantId));
        }
        $chosen = $usable->first(static fn (Membership $m) => $m->tenantId === $office || mb_strtolower($m->tenant->name) === mb_strtolower($office));
        if (! $chosen) {
            throw new SupportToolDenied('A pessoa não participa desse escritório. Escritórios dela: '.($usable->pluck('tenant.name')->implode(', ') ?: 'nenhum').'.');
        }

        return $chosen;
    }

    /** O vínculo ativo com o escritório, exigido em tudo que é do escritório. */
    public function member(): Membership
    {
        if (! $this->user->isActive) {
            throw new SupportToolDenied('A conta desta pessoa está desativada.');
        }
        if (! $this->membership) {
            throw new SupportToolDenied('Esta pessoa não tem acesso ativo a um escritório. Confira no resumo da conta se o convite está pendente, se o acesso foi desativado ou se ela é cliente de um escritório.');
        }

        return $this->membership;
    }

    public function administrator(): Membership
    {
        $member = $this->member();
        if (! $member->isAdmin) {
            throw new SupportToolDenied('Só um administrador do escritório pode tratar do plano e das cobranças. Administradores: '.$this->administratorNames().'.');
        }

        return $member;
    }

    public function administratorNames(): string
    {
        return Membership::admin()->with('user:id,name')->where('tenantId', $this->membership?->tenantId)->where('isAdmin', true)->where('status', 'ACTIVE')
            ->limit(5)->get()->pluck('user.name')->implode(', ');
    }

    /**
     * Executa um serviço da plataforma com a pessoa como autora na auditoria.
     *
     * @template T
     *
     * @param  callable(): T  $fn
     * @return T
     */
    public function run(callable $fn): mixed
    {
        $current = Ctx::get();
        $ctx = new RequestCtx($current->requestId, $current->ip, self::USER_AGENT);
        $ctx->userId = $this->user->id;
        $ctx->userName = $this->user->name;
        $ctx->platformRole = $this->user->platformRole;
        if ($this->membership) {
            $this->teamIds ??= TeamMember::admin()->where('tenantId', $this->membership->tenantId)->where('userId', $this->user->id)->pluck('teamId')->all();
            $ctx->tenantId = $this->membership->tenantId;
            $ctx->member = MemberCtx::from($this->membership, $this->teamIds);
        }

        return Ctx::run($ctx, $fn);
    }
}
