<?php

namespace App\Modules\SupportMcp;

use App\Core\Services\AuditService;
use App\Core\Services\RateLimitService;
use App\Core\Services\SessionService;
use App\Core\Shared\Enums;
use App\Models\Membership;
use App\Modules\Auth\AuthService;
use App\Modules\Email\EmailAdminService;
use App\Modules\Email\Suppressions;
use App\Modules\Superadmin\TenantsAdminService;
use App\Modules\Superadmin\UsersAdminService;
use App\Modules\Tenants\PlanLimitsService;
use Illuminate\Support\Carbon;

/** Ferramentas do assistente do atendimento. Cada uma age só como a pessoa confirmada e no escritório dela. */
class SupportTools
{
    private const ACTIONS_PER_HOUR = 40;

    private const ACCESS_EMAILS_PER_HOUR = 3;

    private const ID_PATTERN = '/^[A-Za-z0-9_:-]{1,120}$/D';

    public const OFFICE_STATUS = ['TRIAL' => 'teste grátis', 'ACTIVE' => 'ativo', 'PAST_DUE' => 'pagamento atrasado', 'SUSPENDED' => 'suspenso (somente leitura)', 'CANCELED' => 'cancelado (somente leitura)'];

    public function __construct(
        private AppAsPerson $app,
        private SupportBilling $billing,
        private SupportDiagnosis $diagnosis,
        private PlanLimitsService $limits,
        private RateLimitService $rate,
        private AuditService $audit,
    ) {}

    /** @param array<string, mixed> $arguments */
    public function run(string $name, array $arguments): mixed
    {
        $input = array_filter(array_map(static fn ($value) => is_string($value) ? trim($value) : null, $arguments), static fn ($value) => $value !== null && $value !== '');
        $person = SupportPerson::find($input['cliente'] ?? null, $input['escritorio'] ?? null);

        return AssistantView::of(match ($name) {
            'resumo_da_conta' => $this->summary($person),
            'diagnosticar_conta' => $this->diagnosis->run($person),
            'consultar_app' => $this->read($person, $input),
            'executar_no_app' => $this->act($person, $input),
            'corrigir_acesso' => $this->fixAccess($person, $input['acao'] ?? ''),
            'cobranca_do_plano' => $this->billing->invoices($person, $input),
            'alterar_assinatura' => $this->billing->subscription($person, $input),
            'estornar_fatura' => $this->billing->refund($person, $input),
        });
    }

    /** @return array<string, mixed> */
    private function summary(SupportPerson $person): array
    {
        $user = $person->user;
        $email = EmailAdminService::selfStatus($user->email);

        return [
            'pessoa' => [
                'nome' => $user->name,
                'email' => $user->email,
                'conta_ativa' => $user->isActive,
                'login_bloqueado_ate' => $user->lockedUntil?->isFuture() ? $user->lockedUntil->toIso8601String() : null,
                'ultimo_acesso' => $user->lastLoginAt?->toIso8601String(),
                'entra_com_google' => $user->googleSub !== null,
                'entra_com_apple' => $user->appleSub !== null,
                'emails_do_orvya_bloqueados' => $email['blocked'],
                'motivo_do_bloqueio_de_emails' => $email['detail'] ?? null,
            ],
            'escritorios' => $person->memberships->map(fn (Membership $m) => $this->office($m))->values()->all(),
            'escritorio_da_conversa' => $person->membership ? $this->currentOffice($person, $person->membership) : 'nenhum com acesso ativo',
        ];
    }

    /** @return array<string, mixed> */
    private function office(Membership $member): array
    {
        return [
            'nome' => $member->tenant->name,
            'acesso' => match (true) {
                $member->isCustomerPortal => 'cliente do escritório, só no portal',
                $member->status === 'INVITED' => 'convite pendente',
                $member->status === 'ACTIVE' => 'ativo',
                default => 'desativado por um administrador do escritório',
            },
            'convite_vale_ate' => $member->status === 'INVITED' ? $member->inviteExpiresAt?->toIso8601String() : null,
        ];
    }

    /** @return array<string, mixed> */
    private function currentOffice(SupportPerson $person, Membership $member): array
    {
        $tenant = $member->tenant;
        $summary = $this->limits->summary($tenant->id);

        return [
            'nome' => $tenant->name,
            'situacao' => self::OFFICE_STATUS[$tenant->status] ?? $tenant->status,
            'teste_gratis_ate' => $tenant->status === 'TRIAL' ? $tenant->trialEndsAt?->toIso8601String() : null,
            'teste_encerrado' => $tenant->status === 'TRIAL' && $tenant->trialEndsAt?->isPast(),
            'perfil_da_pessoa' => Enums::ACCESS_PROFILE_LABEL[$member->profile] ?? $member->profile,
            'administrador' => $member->isAdmin,
            'acessa_financeiro' => $member->canAccessFinancial,
            'acessa_honorarios' => $member->canAccessHonoraries || $member->canAccessFinancial,
            'administradores' => $person->administratorNames(),
            'plano' => $summary['limits']['planName'] ?? null,
            'funcoes_do_plano' => array_keys(array_filter((array) ($summary['limits']['features'] ?? []))),
            'limites' => ['usuarios' => $summary['limits']['maxUsers'], 'processos_monitorados' => $summary['limits']['monitoredLawsuits'], 'nomes_de_publicacoes' => $summary['limits']['publicationNames']],
            'uso' => ['usuarios' => $summary['usage']['users'], 'processos_monitorados' => $summary['usage']['monitoredLawsuits'], 'monitoramentos_suspensos' => $summary['usage']['suspendedMonitorings'], 'nomes_de_publicacoes' => $summary['usage']['publicationNames']],
        ];
    }

    /** @param array<string, string> $input */
    private function read(SupportPerson $person, array $input): mixed
    {
        $area = AppCatalog::AREAS[$input['area'] ?? ''] ?? throw new SupportToolDenied('Área desconhecida.');
        $accountId = isset($input['conta_id']) ? self::id($input['conta_id']) : null;
        if (isset($input['id']) && isset($area['item'])) {
            return $this->app->call($person, 'GET', str_replace('{id}', self::id($input['id']), $area['item']), ['accountId' => $accountId]);
        }
        if (! isset($area['list'])) {
            throw new SupportToolDenied('Informe o id para consultar esta área.');
        }
        $filters = ($area['defaults'] ?? []) + array_filter([
            'q' => $input['busca'] ?? null, 'from' => $input['de'] ?? null, 'to' => $input['ate'] ?? null,
            'cursor' => $input['pagina'] ?? null, 'accountId' => $accountId,
        ]);
        $method = $area['method'] ?? 'GET';
        $page = null;
        // A página pedida ao app tem o tamanho que o assistente vê: se a resposta fosse cortada depois, a página seguinte pularia itens.
        foreach (AssistantView::LIST_SIZES as $size) {
            $query = $filters + ['limit' => $size];
            $page = $method === 'GET'
                ? $this->app->call($person, 'GET', $area['list'], $query)
                : $this->app->call($person, $method, $area['list'], [], $query);
            if (AssistantView::fitsPage($page, $size)) {
                break;
            }
        }

        return $page;
    }

    /**
     * @param  array<string, string>  $input
     * @return array<string, mixed>
     */
    private function act(SupportPerson $person, array $input): array
    {
        $action = AppCatalog::ACTIONS[$input['acao'] ?? ''] ?? throw new SupportToolDenied('Ação desconhecida.');
        $this->rate->hit("support-mcp:actions:{$person->user->id}", self::ACTIONS_PER_HOUR, 3600);
        $path = $action[1];
        if (str_contains($path, '{id}')) {
            $path = str_replace('{id}', self::id($input['id'] ?? ''), $path);
        }
        $body = $action[3] ?? [];
        foreach ($action[2] ?? [] as $field => $parameter) {
            $body[$field] = $input[$parameter] ?? throw new SupportToolDenied("Informe $parameter para esta ação.");
        }
        $result = $this->app->call($person, $action[0], $path, [], $body);

        return ['feito' => true, 'resultado' => $result];
    }

    /** @return array<string, mixed> */
    private function fixAccess(SupportPerson $person, string $action): array
    {
        $user = $person->user;
        if (! $user->isActive) {
            throw new SupportToolDenied('A conta desta pessoa está desativada e não pode ser reativada por aqui.');
        }
        $this->rate->hit("support-mcp:actions:{$user->id}", self::ACTIONS_PER_HOUR, 3600);
        $result = match ($action) {
            'desbloquear_login' => $this->unlock($person),
            'enviar_redefinicao_de_senha' => $this->sendPasswordReset($person),
            'liberar_emails' => $this->releaseEmails($person),
            'reenviar_meu_convite' => $this->resendInvite($person),
            'encerrar_todas_as_sessoes' => ['sessoes_encerradas' => app(SessionService::class)->revokeAllForUser($user->id)],
            default => throw new SupportToolDenied('Ação desconhecida.'),
        };
        $person->run(fn () => $this->audit->log(['action' => 'support.access', 'entity' => 'User', 'entityId' => $user->id, 'after' => ['action' => $action], 'reason' => 'Pedido pela própria pessoa no atendimento']));

        return ['feito' => true] + $result;
    }

    /** @return array<string, mixed> */
    private function unlock(SupportPerson $person): array
    {
        $person->run(static fn () => app(UsersAdminService::class)->unlock($person->user->id));

        return ['orientacao' => 'O login está liberado. Se a pessoa não lembra a senha, envie a redefinição.'];
    }

    /** @return array<string, mixed> */
    private function sendPasswordReset(SupportPerson $person): array
    {
        $this->rate->hit("support-mcp:emails:{$person->user->id}", self::ACCESS_EMAILS_PER_HOUR, 3600);
        if (EmailAdminService::selfStatus($person->user->email)['blocked']) {
            throw new SupportToolDenied('Os e-mails do Orvya para esta pessoa estão bloqueados porque voltaram. Confirme com ela que a caixa de entrada funciona, use liberar_emails e envie de novo.');
        }
        $person->run(static fn () => app(AuthService::class)->sendPasswordReset($person->user->email));

        return ['enviado_para' => $person->user->email, 'validade' => '1 hora'];
    }

    /** @return array<string, mixed> */
    private function releaseEmails(SupportPerson $person): array
    {
        Suppressions::release($person->user->email);

        return ['email' => $person->user->email, 'orientacao' => 'Os próximos e-mails voltam a ser enviados. Os que falharam antes não são reenviados sozinhos.'];
    }

    /** @return array<string, mixed> */
    private function resendInvite(SupportPerson $person): array
    {
        $this->rate->hit("support-mcp:emails:{$person->user->id}", self::ACCESS_EMAILS_PER_HOUR, 3600);
        $invite = $person->memberships->first(static fn (Membership $m) => $m->status === 'INVITED' && ! $m->isCustomerPortal);
        if (! $invite) {
            throw new SupportToolDenied('Esta pessoa não tem convite pendente de um escritório. Se o convite é do portal do cliente ou o acesso foi desativado, quem resolve é um administrador do escritório.');
        }
        $person->run(static fn () => app(TenantsAdminService::class)->resendInvite($invite->tenantId, $invite->id));

        return ['escritorio' => $invite->tenant->name, 'enviado_para' => $person->user->email, 'enviado_em' => Carbon::now()->toIso8601String()];
    }

    public static function id(string $value): string
    {
        if (! preg_match(self::ID_PATTERN, $value)) {
            throw new SupportToolDenied('Informe um id devolvido por outra consulta.');
        }

        return $value;
    }
}
