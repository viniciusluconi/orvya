<?php

namespace App\Modules\Superadmin;

use App\Core\Context\Ctx;
use App\Core\Context\RequestCtx;
use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Jobs\JobsService;
use App\Core\Services\AuditService;
use App\Core\Services\MailService;
use App\Core\Services\MailTemplates;
use App\Core\Services\SessionService;
use App\Core\Services\SettingsService;
use App\Core\Services\StorageService;
use App\Core\Shared\Enums;
use App\Core\Shared\Permissions;
use App\Core\Shared\Validators;
use App\Core\Support\Crypto;
use App\Core\Support\Js;
use App\Core\Support\MemberRemoval;
use App\Core\Support\Pagination;
use App\Models\AuditLog;
use App\Models\FinancialAccount;
use App\Models\InstallationState;
use App\Models\Membership;
use App\Models\Plan;
use App\Models\PlatformInvoice;
use App\Models\Session;
use App\Models\Subscription;
use App\Models\Tenant;
use App\Models\TenantExport;
use App\Models\User;
use App\Models\UserPreference;
use App\Modules\Asaas\AsaasService;
use App\Modules\Auth\AuthService;
use App\Modules\Charges\ChargeProviderRegistry;
use App\Modules\Email\Suppressions;
use App\Modules\Subscription\BillingUtil;
use App\Modules\Subscription\Schemas as SubscriptionSchemas;
use App\Modules\Subscription\SubscriptionService;
use App\Modules\Subscription\TenantLifecycleService;
use App\Modules\Tenants\PlanLimitsService;
use App\Modules\Tenants\TenantProvisioningService;
use App\Modules\Tenants\TenantsService;
use Illuminate\Database\QueryException;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Throwable;

/** Gestão de escritórios pelo Super Admin. Toda mutação usa o papel admin e gera AuditLog. */
class TenantsAdminService
{
    private const INVITE_DAYS = 7;

    private const KEEP_ON_PURGE = ['Subscription', 'PlatformInvoice', 'AuditLog', 'WebhookEvent', 'ReconciliationItem'];

    private const SECRET_FIELD = '/(Enc|Hash|passwordHash)$/D';

    // Maior que o timeout do job longo: montar ou subir um ZIP pode levar todo o restante do job sem heartbeat.
    private const EXPORT_LEASE_MIN = 60;

    private const EXPORT_PAGE = 1000;

    public function __construct(
        private AuditService $audit,
        private TenantsService $tenants,
        private TenantProvisioningService $provisioning,
        private PlanLimitsService $limits,
        private TenantLifecycleService $lifecycle,
        private SubscriptionService $subs,
        private MailService $mail,
        private JobsService $jobs,
        private StorageService $storage,
        private SettingsService $settings,
        private ChargeProviderRegistry $charges,
    ) {}

    private function asaas(): AsaasService
    {
        return app(AsaasService::class);
    }

    private function exportDays(): int
    {
        $this->settings->invalidate('retention');
        $retention = $this->settings->get('retention', []);
        $days = is_array($retention) ? ($retention + ['exportDays' => 7])['exportDays'] : null;
        if ((! is_int($days) && ! is_string($days)) || filter_var($days, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1, 'max_range' => 30]]) === false) {
            throw new \UnexpectedValueException('Prazo de exportação inválido (exportDays).');
        }

        return (int) $days;
    }

    private static function csvList(?string $v): ?array
    {
        if ($v === null || $v === '') {
            return null;
        }
        $list = array_values(array_filter(explode(',', $v), static fn ($x) => $x !== ''));

        return $list;
    }

    private static function spDay(string $date): Carbon
    {
        return Carbon::parse("{$date}T00:00:00-03:00")->utc();
    }

    /** @param array<string, string> $q */
    private function applyWhere($w, array $q): void
    {
        $w->whereNull('purgedAt');
        $includeDeleted = $q['includeDeleted'] ?? null;
        if (($q['deleted'] ?? null) === 'only') {
            $w->whereNotNull('deletedAt');
        } elseif ($includeDeleted !== '1' && $includeDeleted !== 'true') {
            $w->whereNull('deletedAt');
        }
        // Seleção explícita (exportação dos escritórios marcados na lista).
        $ids = self::csvList($q['ids'] ?? null);
        if ($ids) {
            $w->whereIn('id', array_slice($ids, 0, 500));
        }
        $trialExpiring = ($q['trialExpiring'] ?? null) === '1';
        $status = self::csvList($q['status'] ?? null);
        if ($status && ! $trialExpiring) {
            // "Aguardando pagamento" é a situação da assinatura (primeira cobrança em aberto), não do escritório.
            $tenantStatuses = array_values(array_diff($status, ['PENDING_PAYMENT']));
            $pending = in_array('PENDING_PAYMENT', $status, true);
            $w->where(static function ($x) use ($tenantStatuses, $pending) {
                if ($tenantStatuses) {
                    $x->whereIn('status', $tenantStatuses);
                }
                if ($pending) {
                    $x->orWhereHas('subscription', static fn ($s) => $s->where('status', 'PENDING_PAYMENT'));
                }
            });
        }
        $plans = self::csvList($q['plan'] ?? null);
        $cycle = Js::truthy($q['cycle'] ?? null) ? $q['cycle'] : null;
        if ($plans || $cycle) {
            $w->whereHas('subscription', static function ($s) use ($plans, $cycle) {
                if ($plans) {
                    $s->whereHas('plan', static fn ($p) => $p->whereIn('code', $plans));
                }
                if ($cycle) {
                    $s->where('cycle', $cycle);
                }
            });
        }
        if ($trialExpiring) {
            $w->where('status', 'TRIAL')->where('trialEndsAt', '>=', Carbon::now())->where('trialEndsAt', '<=', Carbon::now()->addDays(7));
        }
        if (($q['delinquent'] ?? null) === '1') {
            $w->where(static fn ($x) => $x->where('status', 'PAST_DUE')->orWhere(static fn ($y) => $y->where('status', 'SUSPENDED')->where('suspendedReason', 'DELINQUENCY')));
        }
        if (Js::truthy($q['createdFrom'] ?? null)) {
            $w->where('createdAt', '>=', self::spDay($q['createdFrom']));
        }
        if (Js::truthy($q['createdTo'] ?? null)) {
            $w->where('createdAt', '<', self::spDay($q['createdTo'])->addDay());
        }
        $term = isset($q['q']) ? Js::trim($q['q']) : '';
        if (mb_strlen($term) >= 2) {
            $digits = Validators::documentTerm($term);
            $like = '%'.Db::likeEscape($term).'%';
            $lower = '%'.Db::likeEscape(mb_strtolower($term)).'%';
            $w->where(static function ($x) use ($like, $lower, $digits) {
                $x->whereRaw(Db::textLike('name'), [$like])->orWhere('slug', 'like', $lower);
                if (strlen($digits) >= 3) {
                    $x->orWhere('document', 'like', "%$digits%");
                }
                $x->orWhereHas('memberships', static fn ($m) => $m->whereHas('user', static fn ($u) => $u->where('email', 'like', $lower)));
            });
        }
    }

    /** Indicadores de Contas e usuários: escritórios por situação e pessoas por situação de acesso. */
    public function stats(): array
    {
        $base = static fn () => Tenant::admin()->whereNull('purgedAt')->whereNull('deletedAt');
        $byStatus = $base()->selectRaw('"status", count(*) AS n')->groupBy('status')->pluck('n', 'status')->map(static fn ($n) => (int) $n)->all();
        $now = Carbon::now();
        $users = static fn () => User::admin();

        return [
            'offices' => [
                'total' => array_sum($byStatus),
                'active' => $byStatus['ACTIVE'] ?? 0,
                'trial' => $byStatus['TRIAL'] ?? 0,
                'trialExpiring7d' => $base()->where('status', 'TRIAL')->where('trialEndsAt', '>=', $now)->where('trialEndsAt', '<=', $now->copy()->addDays(7))->count(),
                'pendingPayment' => $base()->whereHas('subscription', static fn ($s) => $s->where('status', 'PENDING_PAYMENT'))->count(),
                'delinquent' => $base()->where(static fn ($x) => $x->where('status', 'PAST_DUE')->orWhere(static fn ($y) => $y->where('status', 'SUSPENDED')->where('suspendedReason', 'DELINQUENCY')))->count(),
                'suspended' => $byStatus['SUSPENDED'] ?? 0,
                'canceled' => $byStatus['CANCELED'] ?? 0,
                'deleted' => Tenant::admin()->whereNull('purgedAt')->whereNotNull('deletedAt')->count(),
                'new30d' => $base()->where('createdAt', '>=', $now->copy()->subDays(30))->count(),
            ],
            'users' => [
                'total' => $users()->count(),
                'active' => $users()->where('isActive', true)->count(),
                'locked' => $users()->where('lockedUntil', '>', $now)->count(),
                'inactive' => $users()->where('isActive', false)->count(),
                'neverLoggedIn' => $users()->whereNull('lastLoginAt')->count(),
                'active7d' => $users()->where('lastLoginAt', '>=', $now->copy()->subDays(7))->count(),
            ],
        ];
    }

    public function list(array $q): array
    {
        $paging = Pagination::adminPaging($q);
        [$field, $dir] = array_pad(explode(':', $q['sort'] ?? 'createdAt:desc'), 2, null);
        $d = $dir === 'asc' ? 'asc' : 'desc';
        $base = Tenant::admin();
        $this->applyWhere($base, $q);
        $total = (clone $base)->count();
        $query = (clone $base)->with('subscription.plan.prices');
        $columns = ['name' => 'name', 'status' => 'status', 'createdAt' => 'createdAt', 'storage' => 'storageUsedBytes', 'nextDate' => 'trialEndsAt'];
        if ($field === 'plan') {
            $query->orderByRaw('(SELECT p."code" FROM "Subscription" s JOIN "Plan" p ON p."id" = s."planId" WHERE s."tenantId" = "Tenant"."id") '.$d);
        } elseif (isset($columns[$field])) {
            $query->orderBy($columns[$field], $d);
        } else {
            $query->orderBy('createdAt', 'desc');
        }
        if ($field === 'mrr') {
            $rows = $query->get()->sortBy(fn ($t) => $this->mrrOf($t), SORT_REGULAR, $d === 'desc')->slice($paging['skip'], $paging['take'])->values();
        } else {
            $rows = $query->offset($paging['skip'])->limit($paging['take'])->get();
        }

        return ['data' => $this->listItems($rows), 'page' => $paging['page'], 'pageSize' => $paging['pageSize'], 'total' => $total];
    }

    private function mrrOf(Tenant $t): float
    {
        $s = $t->subscription;
        if (! $s || $s->isComplimentary || ! in_array($s->status, ['ACTIVE', 'PAST_DUE'], true)) {
            return 0.0;
        }

        return BillingUtil::monthlyValue($s, $s->plan);
    }

    private function listItems($rows): array
    {
        $ids = $rows->pluck('id')->all();
        $owners = User::admin()->whereIn('id', $rows->pluck('ownerUserId')->filter()->all())->get(['id', 'name', 'email'])->keyBy('id');
        $users = Membership::admin()->selectRaw('"tenantId", count(*) as n')->whereIn('tenantId', $ids)->where('isCustomerPortal', false)->whereIn('status', ['ACTIVE', 'INVITED'])->groupBy('tenantId')->pluck('n', 'tenantId');

        return $rows->map(function (Tenant $t) use ($owners, $users) {
            $s = $t->subscription;
            $custom = (array) ($t->customLimits ?? []);
            $eff = static fn (string $k, $base) => PlanLimitsService::customActive($custom[$k] ?? null) ? Js::number($custom[$k]['value']) : $base;
            $owner = $t->ownerUserId ? $owners->get($t->ownerUserId) : null;

            return [
                'id' => $t->id,
                'name' => $t->name,
                'slug' => $t->slug,
                'document' => $t->document ? Validators::formatCpfCnpj($t->document) : null,
                'owner' => $owner ? ['id' => $owner->id, 'name' => $owner->name, 'email' => $owner->email] : null,
                'plan' => $s ? ['code' => $s->plan->code, 'name' => $s->plan->name, 'cycle' => $s->cycle, 'isComplimentary' => $s->isComplimentary] : null,
                'status' => $t->status,
                'suspendedReason' => $t->suspendedReason,
                'subscriptionStatus' => $s->status ?? null,
                'trialEndsAt' => $t->trialEndsAt,
                'currentPeriodEnd' => $s->currentPeriodEnd ?? null,
                'usage' => [
                    'users' => (int) ($users[$t->id] ?? 0),
                    'maxUsers' => $eff('maxUsers', $s->plan->maxUsers ?? 1),
                    'storageUsedBytes' => (string) $t->storageUsedBytes,
                ],
                'mrr' => BillingUtil::money2($this->mrrOf($t)),
                'deletedAt' => $t->deletedAt,
                'purgeScheduledAt' => $t->purgeScheduledAt,
                'createdAt' => $t->createdAt,
            ];
        })->values()->all();
    }

    public function csv(array $q): string
    {
        $base = Tenant::admin();
        $this->applyWhere($base, $q);
        if ((clone $base)->count() > 100000) {
            throw Errors::rule('EXPORT_TOO_LARGE', 'Refine os filtros (máx. 100.000 linhas).');
        }
        $rows = $this->listItems($base->with('subscription.plan.prices')->orderBy('createdAt', 'desc')->get());

        return SuperadminUtil::toCsv(
            ['Escritório', 'Identificador', 'CPF/CNPJ', 'Titular', 'E-mail do titular', 'Plano', 'Ciclo', 'Cortesia', 'Status', 'Usuários', 'Limite de usuários', 'Armazenamento (GB)', 'Trial até', 'Próx. vencimento', 'MRR', 'Criado em'],
            array_map(static fn ($r) => [
                $r['name'], $r['slug'], $r['document'] ?? '', $r['owner']['name'] ?? '', $r['owner']['email'] ?? '', $r['plan']['code'] ?? '',
                ($r['plan']['cycle'] ?? null) === 'YEARLY' ? 'Anual' : 'Mensal', ! empty($r['plan']['isComplimentary']) ? 'Sim' : 'Não',
                $r['deletedAt'] ? 'Excluído' : (Enums::TENANT_STATUS_LABEL[$r['status']] ?? ''), $r['usage']['users'], $r['usage']['maxUsers'],
                SuperadminUtil::brNum(Js::number($r['usage']['storageUsedBytes']) / 1024 ** 3), SuperadminUtil::brDate($r['trialEndsAt']), SuperadminUtil::brDate($r['currentPeriodEnd']),
                SuperadminUtil::brNum($r['mrr']), SuperadminUtil::brDate($r['createdAt']),
            ], $rows),
        );
    }

    private function find(string $id, bool $lock = false): Tenant
    {
        $query = Tenant::admin();
        $t = ($lock ? $query->lockForUpdate() : $query)->find($id);
        if (! $t) {
            throw Errors::notFound('Escritório não encontrado.', 'TENANT_NOT_FOUND');
        }

        return $t;
    }

    public function detail(string $id): array
    {
        $t = $this->find($id);
        $owner = $t->ownerUserId ? User::admin()->find($t->ownerUserId, ['id', 'name', 'email']) : null;
        $summary = $this->limits->summary($id);
        $audit = AuditLog::admin()->where('tenantId', $id)->orderBy('createdAt', 'desc')->limit(10)->get();
        $activeMembers = Membership::admin()->where('tenantId', $id)->where('status', 'ACTIVE')->where('isCustomerPortal', false)->count();
        $lastExport = TenantExport::admin()->where('tenantId', $id)->orderBy('createdAt', 'desc')->first();
        $recentExport = $this->recentDownloadableExport($id);
        $open = PlatformInvoice::admin()->where('tenantId', $id)->whereIn('status', ['PENDING', 'OVERDUE', 'AWAITING_RISK_ANALYSIS'])->orderBy('dueDate', 'asc')->get(['dueDate', 'value', 'status']);
        $s = Subscription::admin()->with('plan')->where('tenantId', $id)->first();
        $custom = (array) ($t->customLimits ?? []);
        $sources = [];
        foreach (array_keys(Schemas::LIMIT_LABEL) as $key) {
            $sources[$key] = PlanLimitsService::customActive($custom[$key] ?? null) ? 'CUSTOM' : 'PLAN';
        }
        $today = BillingUtil::dateOf(BillingUtil::todaySP());
        // Próximo vencimento: a fatura a vencer ou, sem ela, o fim do período. O que já venceu está no atraso.
        $nextDueAt = $open->first(static fn ($i) => $i->dueDate->gte($today))?->dueDate
            ?? ($s && $s->status !== 'CANCELED' && ! $s->isComplimentary && ! $s->cancelAt && $s->currentPeriodEnd?->gte($today) ? $s->currentPeriodEnd : null);
        $oldestOverdue = $open->firstWhere('status', 'OVERDUE');
        $overdueCents = 0;
        foreach ($open->where('status', 'OVERDUE') as $invoice) {
            $overdueCents += (int) round(((float) $invoice->value) * 100);
        }

        return array_merge($t->toArray(), [
            'storageUsedBytes' => (string) $t->storageUsedBytes,
            'owner' => $owner?->only(['id', 'name', 'email']),
            'billingSummary' => [
                'nextDueAt' => $nextDueAt,
                'overdueDays' => $oldestOverdue ? BillingUtil::daysBetween($oldestOverdue->dueDate, $today) : 0,
                'overdueValue' => number_format($overdueCents / 100, 2, '.', ''),
            ],
            'subscription' => $s ? $this->subs->subscriptionView($this->subs->load($id)) : null,
            'planLimits' => $s ? ['maxUsers' => $s->plan->maxUsers, 'monitoredLawsuits' => $s->plan->monitoredLawsuits, 'publicationNames' => $s->plan->publicationNames] : null,
            'limits' => $summary['limits'],
            'usage' => array_merge($summary['usage'], ['maxUsers' => $summary['usage']['users']]),
            'limitSources' => $sources,
            'recentAudit' => SuperadminUtil::auditItems($audit),
            'activeMembers' => $activeMembers,
            'lastExport' => $lastExport ? ['id' => $lastExport->id, 'status' => $lastExport->status, 'finishedAt' => $lastExport->finishedAt, 'expiresAt' => $lastExport->expiresAt] : null,
            'recentExport' => $recentExport ? ['id' => $recentExport->id, 'finishedAt' => $recentExport->finishedAt, 'expiresAt' => $recentExport->expiresAt] : null,
        ]);
    }

    /** @return array{token: string, inviteTokenHash: string, inviteExpiresAt: Carbon} */
    private function newInvite(): array
    {
        $token = Crypto::token(32);

        return ['token' => $token, 'inviteTokenHash' => Crypto::sha256($token), 'inviteExpiresAt' => Carbon::now()->addDays(self::INVITE_DAYS)];
    }

    private function sendInvite(string $email, string $name, string $tenantName, string $token): void
    {
        $this->mail->send([
            'to' => $email, 'template' => 'membership.invite', 'subject' => "Convite para o escritório $tenantName — Orvya",
            'html' => MailTemplates::mailTemplate('membership.invite', 'Você foi convidado para o Orvya', '<p>Olá, '.MailTemplates::escapeHtml($name).'.</p><p>A administração do Orvya convidou você para o escritório <strong>'.MailTemplates::escapeHtml($tenantName).'</strong>. O Orvya é uma plataforma de gestão para escritórios de advocacia.</p><p>Aceite para acessar o ambiente conforme as permissões concedidas. O convite é válido por <strong>'.self::INVITE_DAYS.' dias</strong>. Se expirar, solicite um novo à administração.</p>', ['label' => 'Aceitar convite', 'url' => config('orvya.app_url')."/invite/$token"]),
        ]);
    }

    private static function slugTaken(): AppError
    {
        return new AppError(409, 'SLUG_TAKEN', 'Este identificador já está em uso.', ['fieldErrors' => [['path' => 'slug', 'message' => 'Este identificador já está em uso.']]]);
    }

    public function create(array $input): array
    {
        $slug = $input['slug'] ?? null;
        if (Js::truthy($slug) && Tenant::admin()->where('slug', $slug)->exists()) {
            throw self::slugTaken();
        }
        $plan = Plan::admin()->with('prices')->where('code', $input['planCode'])->first();
        if (! $plan || ! $plan->isActive) {
            throw Errors::field('planCode', 'Selecione um plano.');
        }
        if (! $plan->prices->contains('cycle', $input['cycle'])) {
            throw Errors::field('cycle', 'Este plano não está disponível neste ciclo.');
        }
        $mode = $input['initialState']['mode'];
        $requestedDays = $input['initialState']['trialDays'] ?? null;
        $document = $input['document'] ?? null;
        if ($mode === 'PAID' && ! Js::truthy($document)) {
            throw Errors::field('document', 'Informe o CPF/CNPJ para emitir a cobrança.');
        }
        $actor = Ctx::get();
        $access = ['platformAreas' => $actor->platformAreas ?? [], 'isPrimarySuperAdmin' => $actor->isPrimarySuperAdmin];
        if (($mode !== 'TRIAL' || $requestedDays !== null) && $actor->userId && (! Permissions::hasPlatformArea($access, 'BILLING') || ! Permissions::hasPlatformPermission($actor->platformRole, 'platform.billing.write'))) {
            throw Errors::forbidden('É necessário acesso de alteração comercial para criar cobrança ou conceder cortesia.');
        }
        $ownerInput = $input['owner'];
        $ownerUser = Js::truthy($ownerInput['userId'] ?? null) ? User::admin()->find($ownerInput['userId']) : (Js::truthy($ownerInput['email'] ?? null) ? User::admin()->where('email', $ownerInput['email'])->first() : null);
        if ($ownerInput['mode'] === 'EXISTING' && ! $ownerUser) {
            throw Errors::field('owner.email', 'Usuário não encontrado. Use "Convidar novo".');
        }
        $invite = ! $ownerUser;
        if (! $ownerUser) {
            Suppressions::assertDeliverable($ownerInput['email'], 'membership.invite', 'owner.email');
            $ownerUser = $this->createInvitedUser($ownerInput['email'], $ownerInput['name']);
        }
        $inv = $invite ? $this->newInvite() : null;
        $tenant = Db::adminTx(function () use ($input, $plan, $mode, $ownerUser, $inv, $slug, $document, $requestedDays, $actor) {
            $t = $this->tenants->create([
                'name' => $input['name'], 'document' => $document, 'email' => $input['email'] ?? null, 'planCode' => $plan->code, 'cycle' => $input['cycle'],
                'complimentary' => $mode === 'COMPLIMENTARY', 'trial' => $mode !== 'COMPLIMENTARY', 'owner' => ['userId' => $ownerUser->id],
            ]);
            $trialDays = $mode === 'TRIAL' ? ($requestedDays ?? $this->settings->get('signup.trialDays', $plan->trialDays)) : null;
            $trialEndsAt = Js::truthy($trialDays) ? Carbon::now()->addDays((int) $trialDays) : null;
            $data = ['phone' => $input['phone'] ?? null, 'internalNotes' => $input['internalNotes'] ?? null];
            if (Js::truthy($slug)) {
                $data['slug'] = $slug;
            }
            if ($trialEndsAt) {
                $data['trialEndsAt'] = $trialEndsAt;
            }
            $t->update($data);
            if ($mode === 'PAID') {
                $t->update(['trialEndsAt' => Carbon::now()]);
                Subscription::admin()->where('tenantId', $t->id)->update([
                    'status' => 'PENDING_PAYMENT', 'contractedPrice' => (string) BillingUtil::planPrice($plan, $input['cycle']), 'billingType' => SubscriptionSchemas::DEFAULT_BILLING_TYPE,
                    'billingCustomer' => json_encode(['name' => $input['name'], 'cpfCnpj' => $document, 'email' => $input['email'] ?? $ownerUser->email, 'phone' => $input['phone'] ?? null], JSON_UNESCAPED_UNICODE),
                ]);
            }
            if ($trialEndsAt) {
                Subscription::admin()->where('tenantId', $t->id)->update(['currentPeriodEnd' => $trialEndsAt]);
            }
            if ($inv) {
                Membership::admin()->where('tenantId', $t->id)->where('userId', $ownerUser->id)->update(['status' => 'INVITED', 'acceptedAt' => null, 'invitedById' => $actor->userId, 'inviteTokenHash' => $inv['inviteTokenHash'], 'inviteExpiresAt' => $inv['inviteExpiresAt']]);
            }
            $this->audit->log(['action' => 'tenant.create', 'entity' => 'Tenant', 'entityId' => $t->id, 'tenantId' => $t->id, 'after' => array_merge($input, ['ownerUserId' => $ownerUser->id])]);

            return $t;
        });
        $warning = null;
        try {
            if ($inv) {
                $this->sendInvite($ownerUser->email, $ownerUser->name, $tenant->name, $inv['token']);
            } else {
                $this->mail->send(['to' => $ownerUser->email, 'template' => 'tenant.owner', 'subject' => "Você agora é titular do escritório {$tenant->name} — Orvya", 'html' => MailTemplates::mailTemplate('tenant.owner', 'Seu escritório no Orvya', '<p>Olá, '.MailTemplates::escapeHtml($ownerUser->name).'.</p><p>Você foi registrado como titular do escritório <strong>'.MailTemplates::escapeHtml($tenant->name).'</strong> no Orvya.</p><p>Acesse com sua conta para conferir o ambiente, os usuários e as condições da assinatura. Se não reconhece esse cadastro, fale com o suporte.</p>', ['label' => 'Acessar o Orvya', 'url' => config('orvya.app_url').'/login'])]);
            }
        } catch (Throwable) {
            $warning = 'Escritório criado. O envio do convite ou aviso precisa ser retomado em Pessoas.';
        }
        if ($mode === 'PAID') {
            try {
                $checkout = $this->subs->adminCheckout($tenant->id, ['planCode' => $plan->code, 'cycle' => $input['cycle'], 'billingType' => SubscriptionSchemas::DEFAULT_BILLING_TYPE, 'customer' => ['name' => $input['name'], 'cpfCnpj' => $document, 'email' => $input['email'] ?? $ownerUser->email, 'phone' => $input['phone'] ?? null, 'postalCode' => null, 'address' => null, 'addressNumber' => null, 'complement' => null, 'province' => null, 'city' => null, 'state' => null]]);
                if (empty($checkout['invoice']) && ($checkout['subscription']['status'] ?? null) === 'PENDING_PAYMENT') {
                    $warning = implode(' ', array_filter([$warning, 'Escritório criado. A emissão está em verificação; acompanhe a mesma contratação em Assinatura e cobranças.']));
                }
            } catch (Throwable $e) {
                $warning = "Escritório criado, mas a assinatura no provedor de pagamentos falhou: {$e->getMessage()}. Abra Assinatura e cobranças para corrigir os dados e verificar a mesma emissão.";
            }
        }
        $detail = $this->detail($tenant->id);
        if ($warning !== null) {
            $detail['warning'] = $warning;
        }

        return $detail;
    }

    private function createInvitedUser(string $email, string $name): User
    {
        $user = User::admin()->create(['email' => $email, 'name' => $name, 'passwordHash' => '!invite:'.Crypto::token(24)]);
        try {
            UserPreference::admin()->create(AuthService::defaultPreferences($user->id));
        } catch (Throwable) {
            // Preferências já existentes não impedem o convite.
        }

        return $user;
    }

    /**
     * O endereço gravado com as mudanças pedidas. O CEP fica em `zipCode`, o campo que o cadastro e os documentos leem;
     * `postalCode` é o nome antigo desta tela, ainda aceito.
     */
    private static function mergedAddress(array $current, array $sent): ?array
    {
        $address = array_merge($current, $sent);
        if (array_key_exists('postalCode', $address)) {
            $address['zipCode'] = $sent['postalCode'] ?? (array_key_exists('zipCode', $sent) ? $sent['zipCode'] : ($current['zipCode'] ?? $current['postalCode'] ?? null));
            unset($address['postalCode']);
        }

        return array_filter($address, static fn ($v) => $v !== null) === [] ? null : $address;
    }

    public function update(string $id, array $input): array
    {
        $t = $this->find($id);
        $slug = $input['slug'] ?? null;
        if (Js::truthy($slug) && $slug !== $t->slug && Tenant::admin()->where('slug', $slug)->exists()) {
            throw self::slugTaken();
        }
        if (is_array($input['address'] ?? null)) {
            $input['address'] = self::mergedAddress((array) ($t->address ?? []), $input['address']);
        }
        $before = [];
        foreach (array_keys($input) as $key) {
            $before[$key] = $t->getAttribute($key);
        }
        Db::adminTx(function () use ($t, $id, $input, $before) {
            $t->update($input);
            $this->audit->log(['action' => 'tenant.update', 'entity' => 'Tenant', 'entityId' => $id, 'tenantId' => $id, 'before' => $before, 'after' => $input]);
        });

        return $this->detail($id);
    }

    public function suspend(string $id, array $input): array
    {
        $t = $this->find($id);
        if ($t->deletedAt || ! in_array($t->status, ['TRIAL', 'ACTIVE', 'PAST_DUE'], true)) {
            throw Errors::conflict('INVALID_TENANT_STATE', 'O escritório não pode ser suspenso no status atual.');
        }
        $detail = $input['detail'] ?? null;
        Db::adminTx(function () use ($id, $t, $input, $detail) {
            $this->lifecycle->transition($id, 'SUSPENDED', 'MANUAL', ['suspendedReason' => $input['reason'], 'reason' => $detail]);
            if ($input['reason'] === 'DELINQUENCY') {
                Subscription::admin()->where('tenantId', $id)->whereIn('status', ['ACTIVE', 'PAST_DUE'])->update(['status' => 'SUSPENDED']);
            }
            $this->audit->log(['action' => 'tenant.suspend', 'entity' => 'Tenant', 'entityId' => $id, 'tenantId' => $id, 'before' => ['status' => $t->status], 'after' => ['status' => 'SUSPENDED', 'suspendedReason' => $input['reason']], 'reason' => $detail ?? $input['reason']]);
        });
        if ($input['notify']) {
            $this->lifecycle->notifyTenantAdmins($id, 'tenant-suspended', 'Acesso ao escritório suspenso — Orvya', 'Acesso suspenso', '<p>O acesso ao escritório <strong>'.MailTemplates::escapeHtml($t->name).'</strong> foi suspenso. '.($input['reason'] === 'DELINQUENCY' ? 'Regularize a assinatura para restabelecer o acesso.' : 'Entre em contato com o suporte.').'</p>');
        }

        return $this->detail($id);
    }

    public function reactivate(string $id, array $input): array
    {
        $t = $this->find($id);
        if ($t->deletedAt || ! in_array($t->status, ['SUSPENDED', 'CANCELED'], true)) {
            throw Errors::conflict('INVALID_TENANT_STATE', 'Somente escritórios suspensos ou cancelados podem ser reativados.');
        }
        $this->subs->reactivate($id, $input);

        return $this->detail($id);
    }

    public function endTrial(string $id, array $input): array
    {
        $t = $this->find($id);
        if ($t->status !== 'TRIAL' || $t->deletedAt) {
            throw Errors::conflict('INVALID_TENANT_STATE', 'Somente escritórios em teste grátis podem ter o teste encerrado.');
        }
        $before = $t->trialEndsAt;
        $trialEndsAt = Carbon::now()->subSecond();
        Db::adminTx(function () use ($t, $id, $before, $trialEndsAt, $input) {
            $t->update(['trialEndsAt' => $trialEndsAt]);
            Subscription::admin()->where('tenantId', $id)->where('status', 'TRIAL')->update(['currentPeriodEnd' => $trialEndsAt]);
            $this->audit->log(['action' => 'tenant.trial.end', 'entity' => 'Tenant', 'entityId' => $id, 'tenantId' => $id, 'before' => ['trialEndsAt' => $before], 'after' => ['trialEndsAt' => $trialEndsAt], 'reason' => $input['reason'] ?? null]);
        });

        return $this->detail($id);
    }

    public function extendTrial(string $id, array $input): array
    {
        return $this->subs->withLock($id, fn () => $this->extendTrialLocked($id, $input));
    }

    private function extendTrialLocked(string $id, array $input): array
    {
        $t = $this->find($id);
        $ok = $t->status === 'TRIAL' || ($t->status === 'SUSPENDED' && $t->suspendedReason === 'TRIAL_EXPIRED');
        if (! $ok || $t->deletedAt) {
            throw Errors::conflict('INVALID_TENANT_STATE', 'Somente escritórios em teste grátis, ou com o teste grátis encerrado, podem receber mais dias de teste.');
        }
        $status = $t->status;
        $before = $t->trialEndsAt;
        // Em andamento, os dias somam ao fim atual (estender); encerrado, contam a partir de agora (renovar).
        $running = $status === 'TRIAL' && $before && $before->gt(Carbon::now());
        $base = $running ? $before : Carbon::now();
        $trialEndsAt = $base->copy()->addDays((int) $input['days']);
        Db::adminTx(function () use ($t, $id, $status, $before, $trialEndsAt, $input) {
            $t->update(['trialEndsAt' => $trialEndsAt]);
            Subscription::admin()->where('tenantId', $id)->where('status', 'TRIAL')->update(['currentPeriodEnd' => $trialEndsAt]);
            if ($status === 'SUSPENDED') {
                $this->lifecycle->transition($id, 'TRIAL', 'TRIAL_EXTENSION');
            }
            $this->audit->log(['action' => 'tenant.trial.extend', 'entity' => 'Tenant', 'entityId' => $id, 'tenantId' => $id, 'before' => ['trialEndsAt' => $before, 'status' => $status], 'after' => ['trialEndsAt' => $trialEndsAt, 'days' => $input['days']], 'reason' => $input['reason'] ?? null]);
        });
        try {
            $done = $running ? 'estendido' : 'renovado';
            $this->lifecycle->notifyTenantAdmins($id, 'trial-extended', "Seu teste grátis foi $done — Orvya", 'Teste grátis '.$done, '<p>O teste grátis do escritório <strong>'.MailTemplates::escapeHtml($t->name).'</strong> foi '.$done.' até <strong>'.SuperadminUtil::brDate($trialEndsAt).'</strong>.</p><p>Consulte a gestão do plano para conferir as condições do teste e as opções de contratação.</p>');
        } catch (Throwable $e) {
            Log::warning('Extensão gravada; aviso pendente: '.get_class($e));
        }

        return $this->detail($id);
    }

    public function setLimits(string $id, array $input): array
    {
        $t = $this->find($id);
        $before = $t->customLimits;
        $cur = (array) ($before ?? []);
        $today = Carbon::now('America/Sao_Paulo')->toDateString();
        foreach ($input['limits'] as $key => $value) {
            if (Js::truthy($value['expiresAt'] ?? null) && $value['expiresAt'] < $today) {
                throw Errors::field("limits.$key.expiresAt", 'Escolha hoje ou uma data futura.');
            }
            if ($value === null) {
                unset($cur[$key]);
            } else {
                $cur[$key] = ['value' => $value['value'], 'expiresAt' => $value['expiresAt'] ?? null];
            }
        }
        Db::adminTx(function () use ($t, $id, $cur, $before, $input) {
            $t->update(['customLimits' => $cur ?: null]);
            $this->audit->log(['action' => 'tenant.limits.update', 'entity' => 'Tenant', 'entityId' => $id, 'tenantId' => $id, 'before' => $before, 'after' => Js::obj($cur), 'reason' => $input['reason'] ?? null]);
        });
        try {
            $this->limits->monitoringQuota($id);
        } catch (Throwable $e) {
            Log::warning("Cota de monitoramento de $id será reconciliada depois: {$e->getMessage()}");
        }

        return ['effectiveLimits' => $this->limits->limits($id)];
    }

    public function transferOwnership(string $id, string $newOwnerUserId): array
    {
        $t = $this->find($id);
        $previousOwner = $t->ownerUserId;
        $m = Membership::admin()->with('user')->where('tenantId', $id)->where('userId', $newOwnerUserId)->first();
        if (! $m || $m->status !== 'ACTIVE' || $m->isCustomerPortal) {
            throw Errors::rule('NOT_ACTIVE_MEMBER', 'O novo titular precisa ser um usuário ativo do escritório.');
        }
        Db::adminTx(function () use ($m, $t, $id, $newOwnerUserId, $previousOwner) {
            $m->update(['profile' => 'COORDINATOR', 'isAdmin' => true, 'canAccessFinancial' => true, 'canAccessHonoraries' => true]);
            $t->update(['ownerUserId' => $newOwnerUserId]);
            $this->audit->log(['action' => 'tenant.owner.transfer', 'entity' => 'Tenant', 'entityId' => $id, 'tenantId' => $id, 'before' => ['ownerUserId' => $previousOwner], 'after' => ['ownerUserId' => $newOwnerUserId]]);
        });
        $prev = $previousOwner ? User::admin()->find($previousOwner) : null;
        foreach (array_filter([$m->user, $prev]) as $u) {
            $this->mail->send(['to' => $u->email, 'template' => 'tenant.owner.transfer', 'subject' => 'Titularidade de escritório transferida — Orvya', 'html' => MailTemplates::mailTemplate('tenant.owner.transfer', 'Titularidade transferida', '<p>A titularidade do escritório <strong>'.MailTemplates::escapeHtml($t->name).'</strong> foi transferida para <strong>'.MailTemplates::escapeHtml($m->user->name).'</strong>.</p><p>Este aviso foi enviado ao titular anterior e ao novo titular para conferência da alteração.</p>', ['label' => 'Acessar o Orvya', 'url' => config('orvya.app_url').'/login'])]);
        }

        return $this->detail($id);
    }

    /**
     * Ação em lote, item a item, chamando as mesmas operações da ação individual (as regras de cada uma valem para
     * cada escritório). Devolve o resultado de cada item, com o motivo das falhas.
     *
     * @param  list<string>  $ids
     * @param  array<string, mixed>  $input  campos já validados pelo esquema da ação individual
     */
    public function bulk(string $action, array $ids, array $input): array
    {
        $tenants = Tenant::admin()->whereIn('id', $ids)->get(['id', 'name', 'deletedAt'])->keyBy('id');
        $results = [];
        foreach (array_values(array_unique($ids)) as $id) {
            $t = $tenants->get($id);
            try {
                if (! $t || $t->deletedAt) {
                    throw Errors::notFound('Escritório não encontrado.', 'TENANT_NOT_FOUND');
                }
                match ($action) {
                    'suspend' => $this->suspend($id, $input),
                    'reactivate' => $this->reactivate($id, $input),
                    'trial-extension' => $this->extendTrial($id, $input),
                    'revoke-sessions' => $this->revokeSessions($id),
                };
                $results[] = ['id' => $id, 'name' => $t->name, 'ok' => true];
            } catch (AppError $e) {
                $results[] = ['id' => $id, 'name' => $t?->name, 'ok' => false, 'error' => $e->getMessage()];
            } catch (Throwable $e) {
                report($e);
                $results[] = ['id' => $id, 'name' => $t?->name, 'ok' => false, 'error' => 'Falha inesperada; tente este escritório individualmente.'];
            }
        }
        $ok = count(array_filter($results, static fn ($r) => $r['ok']));

        return ['ok' => $ok, 'failed' => count($results) - $ok, 'results' => $results];
    }

    public function revokeSessions(string $id): array
    {
        $this->find($id);
        $count = Db::adminTx(static fn () => SessionService::revokeSessions(Session::admin()->where('tenantId', $id)->whereNull('revokedAt')));
        $this->audit->log(['action' => 'tenant.sessions.revoke', 'entity' => 'Tenant', 'entityId' => $id, 'tenantId' => $id, 'after' => ['revoked' => $count]]);

        return ['revoked' => $count];
    }

    public function members(string $id, array $q): array
    {
        $t = $this->find($id);
        $paging = Pagination::adminPaging($q);
        $where = Membership::admin()->where('tenantId', $id)->where('isCustomerPortal', false);
        $total = (clone $where)->count();
        $rows = $where->with('user')->orderBy('status', 'asc')->orderBy('createdAt', 'asc')->offset($paging['skip'])->limit($paging['take'])->get();

        return [
            'data' => $rows->map(static fn ($m) => ['id' => $m->id, 'userId' => $m->userId, 'name' => $m->user->name, 'email' => $m->user->email, 'profile' => $m->profile, 'isAdmin' => $m->isAdmin, 'canAccessFinancial' => $m->canAccessFinancial, 'canAccessHonoraries' => $m->canAccessHonoraries, 'status' => $m->status, 'isOwner' => $m->userId === $t->ownerUserId, 'lastLoginAt' => $m->user->lastLoginAt, 'createdAt' => $m->createdAt])->values()->all(),
            'page' => $paging['page'], 'pageSize' => $paging['pageSize'], 'total' => $total,
        ];
    }

    public function addMember(string $id, array $input): array
    {
        $t = $this->find($id);
        $user = User::admin()->where('email', $input['email'])->first();
        if ($user && Membership::admin()->where('tenantId', $id)->where('userId', $user->id)->exists()) {
            throw Errors::conflict('ALREADY_MEMBER', 'Este usuário já possui vínculo com o escritório.');
        }
        $c = Ctx::get();
        if (! ($input['exceedLimit'] && Permissions::hasPlatformPermission($c->platformRole, 'platform.billing.write', ['platformAreas' => $c->platformAreas ?? [], 'isPrimarySuperAdmin' => $c->isPrimarySuperAdmin]))) {
            $this->limits->assert('maxUsers', 1, $id);
        }
        Suppressions::assertDeliverable($input['email'], 'membership.invite');
        if (! $user) {
            if (! Js::truthy($input['name'] ?? null)) {
                throw Errors::field('name', 'Informe o nome do novo usuário.');
            }
            $user = $this->createInvitedUser($input['email'], $input['name']);
        }
        $inv = $this->newInvite();
        $m = Db::adminTx(function () use ($id, $user, $input, $inv, $c) {
            $m = Membership::admin()->create([
                'tenantId' => $id, 'userId' => $user->id, 'profile' => $input['profile'], 'isAdmin' => $input['profile'] === 'COLLABORATOR' ? false : $input['isAdmin'],
                'canAccessFinancial' => $input['canAccessFinancial'], 'canAccessHonoraries' => $input['canAccessHonoraries'], 'status' => 'INVITED', 'invitedById' => $c->userId,
                'inviteTokenHash' => $inv['inviteTokenHash'], 'inviteExpiresAt' => $inv['inviteExpiresAt'],
            ]);
            $this->provisioning->ensureUserDefaults($id, $user->id);
            $this->audit->log(['action' => 'tenant.member.add', 'entity' => 'Membership', 'entityId' => $m->id, 'tenantId' => $id, 'after' => array_merge($input, ['userId' => $user->id])]);

            return $m;
        });
        $this->sendInvite($user->email, $user->name, $t->name, $inv['token']);

        return ['id' => $m->id, 'userId' => $user->id, 'email' => $user->email, 'name' => $user->name, 'status' => $m->status];
    }

    public function updateMember(string $id, string $membershipId, array $input): ?array
    {
        $t = $this->find($id);
        $m = Membership::admin()->where('id', $membershipId)->where('tenantId', $id)->first();
        if (! $m) {
            throw Errors::notFound('Vínculo não encontrado.');
        }
        $profile = $input['profile'] ?? $m->profile;
        $isAdmin = $input['isAdmin'] ?? $m->isAdmin;
        $status = $input['status'] ?? null;
        if ($profile === 'COLLABORATOR' && $isAdmin) {
            throw Errors::field('isAdmin', 'Colaborador não pode ser administrador.');
        }
        if ($status === 'ACTIVE' && $m->status !== 'ACTIVE' && ! $m->acceptedAt) {
            throw Errors::conflict('INVITE_PENDING', 'O usuário ficará ativo ao aceitar o convite.');
        }
        if ($m->userId === $t->ownerUserId && ($status === 'INACTIVE' || ($input['isAdmin'] ?? null) === false)) {
            throw Errors::conflict('OWNER_PROTECTED', 'O titular não pode ser desativado nem perder o acesso de administrador. Transfira a titularidade antes.');
        }
        $data = array_merge($input, ['isAdmin' => $profile === 'COLLABORATOR' ? false : $isAdmin]);
        $before = ['profile' => $m->profile, 'isAdmin' => $m->isAdmin, 'canAccessFinancial' => $m->canAccessFinancial, 'canAccessHonoraries' => $m->canAccessHonoraries, 'status' => $m->status];
        Db::adminTx(function () use ($id, $m, $status, $data, $membershipId, $before) {
            if ($status === 'INACTIVE') {
                SessionService::revokeSessions(Session::admin()->where('tenantId', $id)->where('userId', $m->userId)->whereNull('revokedAt'));
            }
            $m->update(array_merge($data, $status === 'INACTIVE' ? ['inviteTokenHash' => null, 'inviteExpiresAt' => null] : []));
            if ($status === 'INACTIVE') {
                MemberRemoval::handOverPublicationSearches($id);
            }
            $this->audit->log(['action' => 'tenant.member.update', 'entity' => 'Membership', 'entityId' => $membershipId, 'tenantId' => $id, 'before' => $before, 'after' => $data]);
        });

        return collect($this->members($id, ['pageSize' => '100'])['data'])->firstWhere('id', $membershipId);
    }

    public function resendInvite(string $id, string $membershipId): void
    {
        $t = $this->find($id);
        $m = Membership::admin()->with('user')->where('id', $membershipId)->where('tenantId', $id)->first();
        if (! $m) {
            throw Errors::notFound('Vínculo não encontrado.');
        }
        if ($m->status !== 'INVITED') {
            throw Errors::conflict('NOT_INVITED', 'Este usuário já aceitou o convite.');
        }
        Suppressions::assertDeliverable($m->user->email, 'membership.invite');
        $inv = $this->newInvite();
        $m->update(['inviteTokenHash' => $inv['inviteTokenHash'], 'inviteExpiresAt' => $inv['inviteExpiresAt']]);
        $this->sendInvite($m->user->email, $m->user->name, $t->name, $inv['token']);
        $this->audit->log(['action' => 'tenant.member.invite.resend', 'entity' => 'Membership', 'entityId' => $m->id, 'tenantId' => $id]);
    }

    private static function startsWith($query, string $column, string $prefix)
    {
        return $query->where($column, 'like', Db::likeEscape($prefix).'%');
    }

    public function auditOf(string $id, array $q): array
    {
        $this->find($id);
        $paging = Pagination::adminPaging($q);
        $prefixes = ['users' => ['tenant.member', 'tenant.owner'], 'billing' => ['subscription.', 'billing.', 'tenant.plan.', 'tenant.trial.'], 'limits' => ['tenant.limits.', 'monitoring.capacity']];
        $where = AuditLog::admin()->where('tenantId', $id);
        if (Js::truthy($q['action'] ?? null)) {
            self::startsWith($where, 'action', $q['action']);
        }
        if (isset($prefixes[$q['area'] ?? ''])) {
            $where->where(static function ($x) use ($prefixes, $q) {
                foreach ($prefixes[$q['area']] as $prefix) {
                    $x->orWhere('action', 'like', Db::likeEscape($prefix).'%');
                }
            });
        }
        $total = (clone $where)->count();
        $rows = $where->orderBy('createdAt', 'desc')->offset($paging['skip'])->limit($paging['take'])->get();

        return ['data' => SuperadminUtil::auditItems($rows), 'page' => $paging['page'], 'pageSize' => $paging['pageSize'], 'total' => $total];
    }

    public function auditDetail(string $id, string $auditId): array
    {
        $this->find($id);
        $row = AuditLog::admin()->where('id', $auditId)->where('tenantId', $id)->first();
        if (! $row) {
            throw Errors::notFound('Registro do escritório não encontrado.');
        }

        return array_merge(SuperadminUtil::auditItems([$row])[0], ['before' => $row->before, 'after' => $row->after, 'requestId' => $row->requestId, 'userAgent' => $row->userAgent]);
    }

    public function invoicesOf(string $id, array $q): array
    {
        $t = $this->find($id);
        $paging = Pagination::adminPaging($q);
        $total = PlatformInvoice::admin()->where('tenantId', $id)->count();
        $rows = PlatformInvoice::admin()->where('tenantId', $id)->orderBy('dueDate', 'desc')->offset($paging['skip'])->limit($paging['take'])->get();
        $changes = AuditLog::admin()->where('tenantId', $id)->whereIn('action', ['subscription.plan.change', 'tenant.plan.change', 'subscription.checkout', 'subscription.cancel'])->orderBy('createdAt', 'desc')->limit(20)->get();

        return ['data' => $rows->map(static fn ($r) => SubscriptionService::invoiceView($r, null, ['id' => $t->id, 'name' => $t->name]))->values()->all(), 'page' => $paging['page'], 'pageSize' => $paging['pageSize'], 'total' => $total, 'planHistory' => SuperadminUtil::auditItems($changes)];
    }

    public function integrationsOf(string $id): array
    {
        $this->find($id);

        return FinancialAccount::admin()->where('tenantId', $id)->orderBy('name', 'asc')->get()->map(function ($a) use ($id) {
            $provider = ChargeProviderRegistry::providerOf($a);

            return [
                'accountId' => $a->id, 'name' => $a->name, 'provider' => $provider, 'enabled' => $a->chargeEnabled, 'environment' => $a->chargeEnvironment,
                'keyMasked' => $a->chargeKeyLast4 ? "••••{$a->chargeKeyLast4}" : null, 'walletId' => $a->chargeWalletId, 'status' => $a->chargeStatus,
                'webhookUrl' => $provider === 'EFI' ? null : $this->asaas()->webhookUrlForTenant($id), 'lastEventAt' => $a->chargeLastEventAt,
            ];
        })->values()->all();
    }

    private function recentDownloadableExport(string $tenantId): ?TenantExport
    {
        $now = Carbon::now();

        return TenantExport::admin()->where('tenantId', $tenantId)->where('status', 'DONE')->whereNotNull('fileKey')
            ->where('finishedAt', '>=', $now->copy()->subDays(7))->where('expiresAt', '>=', $now)->latest('finishedAt')->first();
    }

    public function remove(string $id, array $input): array
    {
        $t = Db::adminTx(function () use ($id, $input) {
            $t = $this->find($id, lock: true);
            if ($t->purgedAt) {
                throw Errors::conflict('ALREADY_DELETED', 'O escritório já foi excluído definitivamente.');
            }
            if ($input['confirmName'] !== $t->name) {
                throw Errors::rule('CONFIRMATION_MISMATCH', 'O nome digitado não confere com o nome do escritório.');
            }
            if ($t->deletedAt && (! $t->purgeScheduledAt || $t->purgeScheduledAt->isFuture())) {
                throw Errors::conflict('PURGE_NOT_DUE', 'Não há expurgo vencido para este escritório.');
            }
            $this->assertNoPendingExport($id);
            if (! $t->deletedAt && ! $input['skipExport'] && ! $this->recentDownloadableExport($id)) {
                throw new AppError(428, 'EXPORT_REQUIRED', 'Exporte os dados antes de excluir ou marque "Excluir sem exportação prévia".');
            }
            $purgeScheduledAt = Carbon::now();
            SessionService::revokeSessions(Session::admin()->where('tenantId', $id)->whereNull('revokedAt'));
            $t->update(['deletedAt' => $t->deletedAt ?? $purgeScheduledAt, 'deletedById' => Ctx::get()->userId, 'deletionReason' => $input['reason'], 'purgeScheduledAt' => $purgeScheduledAt]);
            Membership::admin()->where('tenantId', $id)->where('status', 'INVITED')->update(['inviteTokenHash' => null, 'inviteExpiresAt' => null]);
            $this->audit->log(['action' => 'tenant.delete', 'entity' => 'Tenant', 'entityId' => $id, 'tenantId' => $id, 'before' => ['status' => $t->status], 'after' => ['purgeScheduledAt' => $purgeScheduledAt, 'skipExport' => $input['skipExport']], 'reason' => $input['reason']]);

            return $t;
        });
        $sub = Subscription::admin()->where('tenantId', $id)->first();
        if ($sub && $sub->status !== 'CANCELED') {
            try {
                $this->subs->cancel($id, ['when' => 'NOW', 'reason' => 'Escritório excluído']);
            } catch (Throwable $e) {
                Log::warning("cancel on delete: {$e->getMessage()}");
            }
        }
        foreach (FinancialAccount::admin()->where('tenantId', $id)->where('chargeEnabled', true)->whereNotNull('chargeWebhookId')->get() as $a) {
            try {
                $this->charges->forAccount($a)->deleteWebhook($a->chargeWebhookId);
            } catch (Throwable) {
                // Melhor esforço: a exclusão prossegue mesmo com o provedor indisponível.
            }
        }
        $owner = $t->ownerUserId ? User::admin()->find($t->ownerUserId) : null;
        $result = $this->purge($id);
        $html = '<p>A exclusão definitiva do escritório <strong>'.MailTemplates::escapeHtml($t->name).'</strong> foi concluída. O ambiente e seus arquivos não podem ser restaurados pelo aplicativo.</p><p>A conservação de registros sujeitos a obrigações legais, segurança ou exercício de direitos e o tratamento de cópias de segurança seguem os critérios da Política de Privacidade.</p><p>Se não reconhece esta operação ou precisa de esclarecimentos sobre seus dados pessoais, entre em contato com o suporte.</p>';
        if ($owner) {
            $this->mail->send(['to' => $owner->email, 'template' => 'tenant.deleted', 'subject' => 'Exclusão de escritório concluída — Orvya', 'html' => MailTemplates::mailTemplate('tenant.deleted', 'Escritório excluído', $html)]);
        }
        $this->lifecycle->notifySuperAdmins('tenant.deleted', "Escritório {$t->name} excluído — Orvya", 'Escritório excluído', $html);

        return ['purgedAt' => $result['purgedAt']];
    }

    public function restore(string $id): array
    {
        Db::adminTx(function () use ($id) {
            $t = $this->find($id, lock: true);
            if (! $t->deletedAt || $t->purgedAt || ($t->purgeScheduledAt && $t->purgeScheduledAt->lte(Carbon::now()))) {
                throw Errors::conflict('CANNOT_RESTORE', 'O escritório não está excluído ou já foi purgado.');
            }
            $before = ['deletedAt' => $t->deletedAt, 'status' => $t->status];
            $t->update(['deletedAt' => null, 'deletedById' => null, 'deletionReason' => null, 'purgeScheduledAt' => null, 'status' => 'CANCELED', 'canceledAt' => $t->canceledAt ?? Carbon::now()]);
            Subscription::admin()->where('tenantId', $id)->update(['status' => 'CANCELED']);
            $this->audit->log(['action' => 'tenant.restore', 'entity' => 'Tenant', 'entityId' => $id, 'tenantId' => $id, 'before' => $before, 'after' => ['status' => 'CANCELED']]);
        });

        return $this->detail($id);
    }

    /** Tabelas com `tenantId` (substitui o DMMF do Prisma), incluindo as de módulos fora do escopo. @return list<string> */
    public function tenantModels(): array
    {
        return array_values(array_map(static fn ($r) => $r->name, Db::admin()->select("SELECT c.table_name AS name FROM information_schema.columns c JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name WHERE c.table_schema = 'public' AND c.column_name = 'tenantId' AND t.table_type = 'BASE TABLE' ORDER BY c.table_name")));
    }

    /** Chave primária da tabela, para paginar a exportação em ordem estável. @return list<string> */
    public static function exportKeys(string $table): array
    {
        return array_map(static fn ($r) => $r->name, Db::admin()->select('SELECT a.attname AS name FROM pg_index i JOIN unnest(i.indkey) WITH ORDINALITY k(attnum, ord) ON true JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum WHERE i.indrelid = format(\'public.%I\', ?::text)::regclass AND i.indisprimary ORDER BY k.ord', [$table]));
    }

    private function assertNoPendingExport(string $tenantId): void
    {
        if (TenantExport::admin()->where('tenantId', $tenantId)->whereIn('status', ['QUEUED', 'RUNNING'])->exists()) {
            throw Errors::conflict('EXPORT_IN_PROGRESS', 'Já existe uma exportação em andamento para este escritório.');
        }
    }

    public function purge(string $tenantId): array
    {
        // Aguarda pedidos de exportação e restaurações iniciados dentro do prazo. Depois do vencimento não entram novos.
        $t = Db::adminTx(function () use ($tenantId) {
            $t = $this->find($tenantId, lock: true);
            if (! $t->deletedAt) {
                throw Errors::conflict('NOT_DELETED', 'O escritório não está excluído.');
            }
            if ($t->purgedAt || ! $t->purgeScheduledAt || $t->purgeScheduledAt->isFuture()) {
                throw Errors::conflict('PURGE_NOT_DUE', 'Não há expurgo vencido para este escritório.');
            }
            $this->assertNoPendingExport($tenantId);

            return $t;
        });
        $pending = array_values(array_diff($this->tenantModels(), self::KEEP_ON_PURGE));
        $counts = [];
        for ($pass = 0; $pass < 8 && $pending; $pass++) {
            foreach ($pending as $table) {
                try {
                    $counts[$table] = ($counts[$table] ?? 0) + Db::admin()->table($table)->where('tenantId', $tenantId)->delete();
                    $pending = array_values(array_diff($pending, [$table]));
                } catch (QueryException) {
                    // Dependência ainda presente: tenta na próxima passada.
                }
            }
        }
        if ($pending) {
            throw new \RuntimeException('Purge incompleto: '.implode(', ', $pending));
        }
        $counts += DiscontinuedArchiveService::withSharedPurgeLock(fn () => $this->purgeArchived($tenantId));
        $objects = 0;
        foreach (["tenants/$tenantId/", "exports/$tenantId/"] as $prefix) {
            $token = null;
            do {
                $r = $this->storage->list($prefix, $token);
                foreach ($r['items'] as $o) {
                    $this->storage->remove($o['key']);
                    $objects++;
                }
                $token = $r['next'];
            } while ($token);
        }
        $purgedAt = Carbon::now();
        $t->update(['purgedAt' => $purgedAt, 'purgeScheduledAt' => null, 'storageUsedBytes' => '0', 'internalNotes' => null, 'customLimits' => null, 'address' => null, 'ownerUserId' => null]);
        $this->audit->log(['action' => 'tenant.purge', 'entity' => 'Tenant', 'entityId' => $tenantId, 'tenantId' => $tenantId, 'after' => ['counts' => Js::obj($counts), 'objects' => $objects]]);

        return ['counts' => $counts, 'objects' => $objects, 'purgedAt' => $purgedAt];
    }

    /**
     * Registros do escritório preservados de recursos descontinuados (`arquivo_descontinuado`: assinatura digital,
     * certificados A1, intimações eletrônicas). Os arquivos estão em `tenants/<id>/`, removidos logo depois.
     * O envelope vai primeiro: a evidência só sai por cascata. @return array<string, int>
     */
    private function purgeArchived(string $tenantId): array
    {
        $tables = array_map(static fn ($r) => $r->name, Db::admin()->select("SELECT c.table_name AS name FROM information_schema.columns c JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name WHERE c.table_schema = 'arquivo_descontinuado' AND c.column_name = 'tenantId' AND t.table_type = 'BASE TABLE' ORDER BY (c.table_name = 'SignatureEnvelope') DESC, c.table_name"));
        $counts = [];
        foreach ($tables as $table) {
            $counts["arquivo_descontinuado.$table"] = Db::admin()->table("arquivo_descontinuado.$table")->where('tenantId', $tenantId)->delete();
        }

        return $counts;
    }

    public function purgeDue(): array
    {
        $done = 0;
        foreach (Tenant::admin()->whereNotNull('deletedAt')->where('purgeScheduledAt', '<=', Carbon::now())->whereNull('purgedAt')->get(['id']) as $t) {
            try {
                $this->purge($t->id);
                $done++;
            } catch (Throwable $e) {
                Log::error("Purge de {$t->id} falhou: {$e->getMessage()}");
            }
        }

        return ['purged' => $done];
    }

    public function requestExport(string $id, bool $includeFiles): array
    {
        $exp = Db::adminTx(function () use ($id, $includeFiles) {
            if (! Db::admin()->selectOne('SELECT pg_try_advisory_xact_lock_shared(hashtextextended(?, 0)) AS locked', [DiscontinuedArchiveService::PURGE_LOCK])->locked) {
                throw Errors::conflict('ARCHIVE_PURGE_IN_PROGRESS', 'O arquivo descontinuado está em expurgo. Tente novamente mais tarde.');
            }
            $t = $this->find($id, lock: true);
            if ($t->purgedAt || ($t->deletedAt && $t->purgeScheduledAt?->lte(Carbon::now()))) {
                throw Errors::conflict('EXPORT_UNAVAILABLE', 'O prazo para exportar este escritório terminou.');
            }
            $this->assertNoPendingExport($id);
            $exp = TenantExport::admin()->create(['tenantId' => $id, 'requestedById' => Ctx::userId(), 'includeFiles' => $includeFiles, 'status' => 'QUEUED']);
            $this->audit->log(['action' => 'export.request', 'entity' => 'TenantExport', 'entityId' => $exp->id, 'tenantId' => $id, 'after' => ['includeFiles' => $includeFiles]]);

            return $exp;
        });
        // O worker é o executor único. Só sem fila a exportação roda aqui, para não depender do Redis.
        try {
            $this->jobs->enqueue('tenants.export', ['exportId' => $exp->id, '__tenantId' => $id], ['attempts' => 1]);
        } catch (Throwable) {
            app()->terminating(function () use ($exp) {
                try {
                    $this->runExport($exp->id);
                } catch (Throwable $e) {
                    Log::warning("export {$exp->id}: {$e->getMessage()}");
                }
            });
        }

        return $this->exportView($exp->refresh(), null);
    }

    private function exportView(TenantExport $e, ?array $requester): array
    {
        return ['id' => $e->id, 'status' => $e->status, 'progressPct' => $e->progressPct, 'sizeBytes' => $e->sizeBytes, 'includeFiles' => $e->includeFiles, 'requestedBy' => $requester, 'createdAt' => $e->createdAt, 'finishedAt' => $e->finishedAt, 'expiresAt' => $e->expiresAt, 'error' => $e->error];
    }

    public function exports(string $id): array
    {
        $this->find($id);
        $rows = TenantExport::admin()->where('tenantId', $id)->orderBy('createdAt', 'desc')->limit(50)->get();
        $users = User::admin()->whereIn('id', $rows->pluck('requestedById')->all())->get(['id', 'name'])->keyBy('id');

        return $rows->map(function ($r) use ($users) {
            $u = $users->get($r->requestedById);

            return $this->exportView($r, $u ? ['id' => $u->id, 'name' => $u->name] : null);
        })->values()->all();
    }

    /** Gera o ZIP (manifest.json + data/<Modelo>.jsonl + files/); campos *Enc/*Hash omitidos. */
    public function runExport(string $exportId, ?array $expected = null): array
    {
        $requested = TenantExport::admin()->find($exportId);
        if (! $requested || ($expected && ($expected['tenantId'] !== $requested->tenantId || $expected['userId'] !== $requested->requestedById))) {
            throw Errors::notFound('Exportação não encontrada.');
        }
        $requester = User::admin()->find($requested->requestedById);
        $first = InstallationState::admin()->where('id', 1)->value('firstSuperAdminId');
        $access = ['platformAreas' => $requester->platformAreas ?? [], 'isPrimarySuperAdmin' => $first === $requester?->id];
        if (! $requester?->isActive || ! Permissions::hasPlatformPermission($requester->platformRole, 'platform.write', $access) || ! Permissions::hasPlatformArea($access, 'CLIENTS')) {
            throw Errors::forbidden();
        }
        if (! TenantExport::admin()->where('id', $exportId)->where('status', 'QUEUED')->update(['status' => 'RUNNING', 'heartbeatAt' => Carbon::now()])) {
            return ['skipped' => true];
        }
        $exp = TenantExport::admin()->findOrFail($exportId);
        $tenant = $this->find($exp->tenantId);
        try {
            $zip = new ZipBuilder;
            $models = array_values(array_diff($this->tenantModels(), ['Session']));
            $counts = [];
            foreach ($models as $i => $model) {
                $lines = $this->exportLines($model, $exp->tenantId);
                $counts[$model] = count($lines);
                if ($lines) {
                    $zip->add("data/$model.jsonl", implode("\n", $lines)."\n");
                }
                TenantExport::admin()->where('id', $exportId)->update(['progressPct' => (int) round((($i + 1) / count($models)) * ($exp->includeFiles ? 70 : 95)), 'heartbeatAt' => Carbon::now()]);
            }
            // Registros preservados de recursos descontinuados (assinatura digital, certificados A1, intimações).
            foreach (app(DiscontinuedArchiveService::class)->exportLines($exp->tenantId) as $table => $lines) {
                $counts[DiscontinuedArchiveService::SCHEMA.".$table"] = count($lines);
                $zip->add('data/'.DiscontinuedArchiveService::SCHEMA."/$table.jsonl", implode("\n", $lines)."\n");
            }
            $files = 0;
            if ($exp->includeFiles) {
                $token = null;
                do {
                    try {
                        $r = $this->storage->list("tenants/{$exp->tenantId}/", $token);
                    } catch (Throwable) {
                        $r = null;
                    }
                    TenantExport::admin()->where('id', $exportId)->update(['heartbeatAt' => Carbon::now()]);
                    foreach ($r['items'] ?? [] as $o) {
                        // Certificado A1 cifrado com a chave da plataforma: o escritório mantém o arquivo original.
                        if (str_starts_with($o['key'], "tenants/{$exp->tenantId}/certificates/")) {
                            continue;
                        }
                        try {
                            $zip->add("files/{$o['key']}", $this->storage->getBuffer($o['key']));
                            $files++;
                        } catch (Throwable) {
                            // Objeto removido durante a exportação.
                        }
                    }
                    $token = $r['next'] ?? null;
                } while ($token);
            }
            $exportDays = $this->exportDays();
            $zip->add('manifest.json', json_encode(['tenantId' => $tenant->id, 'tenantName' => $tenant->name, 'exportedAt' => Carbon::now()->utc()->format('Y-m-d\TH:i:s.v\Z'), 'schemaVersion' => '2026.10', 'counts' => Js::obj($counts), 'files' => $files, 'tenant' => $tenant->toArray()], JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
            $buf = $zip->toBuffer();
            $key = "exports/{$exp->tenantId}/$exportId.zip";
            $this->storage->put($key, $buf, 'application/zip');
            $finishedAt = Carbon::now();
            $finished = TenantExport::admin()->where('id', $exportId)->where('status', 'RUNNING')->update(['status' => 'DONE', 'progressPct' => 100, 'fileKey' => $key, 'sizeBytes' => (string) strlen($buf), 'finishedAt' => $finishedAt, 'expiresAt' => $finishedAt->copy()->addDays($exportDays)]);
            if (! $finished) {
                try {
                    $this->storage->remove($key);
                } catch (Throwable) {
                    // A limpeza já encerrou esta execução.
                }

                return ['skipped' => true];
            }
            $ctx = new RequestCtx(Ctx::get()->requestId);
            $ctx->userId = $requester->id;
            $ctx->platformRole = $requester->platformRole;
            $ctx->tenantId = $exp->tenantId;
            Ctx::run($ctx, function () use ($exportId, $exp, $counts, $files, $buf, $requester, $tenant, $exportDays) {
                $this->audit->log(['action' => 'export.done', 'entity' => 'TenantExport', 'entityId' => $exportId, 'tenantId' => $exp->tenantId, 'after' => ['counts' => Js::obj($counts), 'files' => $files, 'sizeBytes' => strlen($buf)]]);
                $this->mail->send(['tenantId' => $exp->tenantId, 'to' => $requester->email, 'template' => 'export.done', 'subject' => 'Sua exportação está pronta — Orvya', 'html' => MailTemplates::mailTemplate('export.done', 'Exportação concluída', '<p>A exportação solicitada para o escritório <strong>'.MailTemplates::escapeHtml($tenant->name)."</strong> está pronta.</p><p>O arquivo ficará disponível por <strong>{$exportDays} dias</strong>. Acesse o painel com sua conta autorizada para conferir a data de expiração e realizar o download.</p>", ['label' => 'Acessar exportação', 'url' => config('orvya.app_url')."/superadmin/tenants/{$tenant->id}/exports"])]);
            });

            return ['ok' => true, 'counts' => $counts];
        } catch (Throwable $e) {
            TenantExport::admin()->where('id', $exportId)->where('status', 'RUNNING')->update(['status' => 'FAILED', 'error' => mb_substr($e->getMessage(), 0, 1000), 'finishedAt' => Carbon::now()]);
            throw $e;
        }
    }

    /** Página por chave primária: `offset` sem ordem repetia ou omitia linhas. @return list<string> */
    private function exportLines(string $table, string $tenantId): array
    {
        $class = 'App\\Models\\'.$table;
        $keys = self::exportKeys($table);
        $lines = [];
        $last = null;
        while (true) {
            $query = class_exists($class) ? $class::admin() : null;
            if (! $query) {
                return [];
            }
            $query->where('tenantId', $tenantId);
            if ($last) {
                $query->where(static function ($x) use ($keys, $last) {
                    foreach ($keys as $i => $key) {
                        $x->orWhere(static function ($y) use ($keys, $i, $key, $last) {
                            foreach (array_slice($keys, 0, $i) as $previous) {
                                $y->where($previous, $last[$previous]);
                            }
                            $y->where($key, '>', $last[$key]);
                        });
                    }
                });
            }
            foreach ($keys as $key) {
                $query->orderBy($key, 'asc');
            }
            $rows = $query->limit(self::EXPORT_PAGE)->get();
            foreach ($rows as $row) {
                $line = array_filter($row->toArray(), static fn ($k) => ! preg_match(self::SECRET_FIELD, (string) $k), ARRAY_FILTER_USE_KEY);
                $lines[] = json_encode($line, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
            }
            if ($rows->count() < self::EXPORT_PAGE) {
                return $lines;
            }
            $last = $rows->last()->getAttributes();
        }
    }

    public function downloadExport(string $exportId): array
    {
        $e = TenantExport::admin()->find($exportId);
        if (! $e || $e->status !== 'DONE' || ! $e->fileKey) {
            throw Errors::notFound('Exportação não encontrada.');
        }
        if ($e->expiresAt && $e->expiresAt->lt(Carbon::now())) {
            throw new AppError(410, 'EXPORT_EXPIRED', 'A exportação expirou. Solicite uma nova.');
        }
        $t = $this->find($e->tenantId);
        $this->audit->log(['action' => 'export.download', 'entity' => 'TenantExport', 'entityId' => $exportId, 'tenantId' => $e->tenantId]);

        return ['buffer' => $this->storage->getBuffer($e->fileKey), 'name' => "orvya-export-{$t->slug}-".$e->createdAt->utc()->format('Y-m-d').'.zip'];
    }

    public function cleanupExports(): array
    {
        $stale = Carbon::now()->subMinutes(self::EXPORT_LEASE_MIN);
        $interrupted = TenantExport::admin()->where(static function ($w) use ($stale) {
            $w->where(static fn ($x) => $x->where('status', 'RUNNING')->where(static fn ($y) => $y->where('heartbeatAt', '<', $stale)->orWhere(static fn ($z) => $z->whereNull('heartbeatAt')->where('createdAt', '<', $stale))))
                ->orWhere(static fn ($x) => $x->where('status', 'QUEUED')->where('createdAt', '<', Carbon::now()->subHour()));
        })->update(['status' => 'FAILED', 'error' => 'Exportação interrompida. Solicite uma nova.', 'finishedAt' => Carbon::now()]);
        $expired = TenantExport::admin()->where('expiresAt', '<', Carbon::now())->whereNotNull('fileKey')->get();
        $removed = 0;
        foreach ($expired as $e) {
            try {
                $this->storage->remove($e->fileKey);
            } catch (Throwable) {
                // DeleteObject já é idempotente; numa falha real, preserve a chave para o próximo ciclo.
                Log::warning("Não foi possível remover o arquivo da exportação {$e->id}.");

                continue;
            }
            $e->update(['fileKey' => null]);
            $removed++;
        }

        return ['removed' => $removed, 'interrupted' => $interrupted];
    }
}
