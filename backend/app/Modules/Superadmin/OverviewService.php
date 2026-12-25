<?php

namespace App\Modules\Superadmin;

use App\Core\Context\Ctx;
use App\Core\Database\DatabaseRuntime;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Jobs\JobsService;
use App\Core\Services\AuditService;
use App\Core\Services\MailService;
use App\Core\Services\SettingsService;
use App\Core\Services\StorageService;
use App\Core\Shared\Permissions;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Core\Support\Pagination;
use App\Models\AuditLog;
use App\Models\OutboundMessage;
use App\Models\Plan;
use App\Models\PlatformInvoice;
use App\Models\PlatformMetricSnapshot;
use App\Models\ReconciliationItem;
use App\Models\Subscription;
use App\Models\Tenant;
use App\Models\TenantExport;
use App\Models\User;
use App\Models\WebhookEvent;
use App\Modules\Asaas\AsaasService;
use App\Modules\Subscription\BillingUtil;
use App\Modules\Subscription\MetricsService;
use App\Modules\Superadmin\Libredesk\LibredeskSyncService;
use App\Modules\Tenants\PlanLimitsService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Redis;
use Throwable;

/** Painel, busca, limites, atividades e e-mails da plataforma. */
class OverviewService
{
    private const LIMIT_KEYS = ['maxUsers', 'monitoredLawsuits', 'publicationNames'];

    private const PAID = ['CONFIRMED', 'RECEIVED', 'RECEIVED_IN_CASH'];

    public function __construct(
        private JobsService $jobs,
        private MailService $mail,
        private StorageService $storage,
        private PlanLimitsService $limits,
        private AuditService $audit,
        private SettingsService $settings,
        private DatabaseRuntime $runtime,
    ) {}

    private function asaas(): AsaasService
    {
        return app(AsaasService::class);
    }

    private function metrics(): MetricsService
    {
        return app(MetricsService::class);
    }

    private static function monthKey(Carbon $d): string
    {
        return $d->copy()->utc()->subHours(3)->format('Y-m');
    }

    private static function spDay(string $date): Carbon
    {
        return Carbon::parse("{$date}T00:00:00-03:00")->utc();
    }

    private static function contains($q, string $term): void
    {
        $q->whereRaw(Db::textLike('name'), ['%'.Db::likeEscape($term).'%']);
    }

    public function planOptions(array $q): mixed
    {
        $w = Plan::admin();
        if (($q['active'] ?? null) === 'true') {
            $w->where('isActive', true);
        }

        return $w->orderBy('sortOrder', 'asc')->with('prices')->get()->map(static fn ($p) => ['id' => $p->id, 'code' => $p->code, 'name' => $p->name, 'isActive' => $p->isActive, 'trialDays' => $p->trialDays, 'prices' => $p->prices->map(static fn ($x) => ['cycle' => $x->cycle, 'value' => $x->value])->values()->all()])->values()->all();
    }

    public function tenantOptions(?string $q = null): array
    {
        $term = Js::trim($q ?? '');
        if (mb_strlen($term) < 2) {
            return ['data' => []];
        }
        $rows = Tenant::admin()->whereNull('deletedAt')->where(static function ($w) use ($term) {
            self::contains($w, $term);
            $w->orWhere('slug', 'like', '%'.Db::likeEscape(mb_strtolower($term)).'%');
        })->orderBy('name', 'asc')->limit(20)->get(['id', 'name', 'slug']);

        return ['data' => $rows];
    }

    public function userOptions(?string $q = null): array
    {
        $term = Js::trim($q ?? '');
        if (mb_strlen($term) < 2) {
            return ['data' => []];
        }
        $rows = User::admin()->where(static function ($w) use ($term) {
            self::contains($w, $term);
            $w->orWhere('email', 'like', '%'.Db::likeEscape(mb_strtolower($term)).'%');
        })->orderBy('name', 'asc')->limit(20)->get(['id', 'name', 'email']);

        return ['data' => $rows];
    }

    public function billingMode(): array
    {
        return ['mode' => $this->asaas()->platformConfig()['mode']];
    }

    /** Painel de quem não tem acesso total: indicadores das próprias áreas, serviços e integrações que pode ver. */
    private function scopedDashboard(array $access): array
    {
        $cards = [];
        if (Permissions::hasPlatformArea($access, 'CLIENTS')) {
            $cards[] = ['label' => 'Escritórios ativos', 'value' => Tenant::admin()->whereNull('deletedAt')->whereIn('status', ['ACTIVE', 'PAST_DUE'])->count(), 'link' => '/superadmin/accounts?status=ACTIVE'];
            $cards[] = ['label' => 'Avaliações terminando em 7 dias', 'value' => Tenant::admin()->whereNull('deletedAt')->where('status', 'TRIAL')->where('trialEndsAt', '>=', Carbon::now())->where('trialEndsAt', '<=', Carbon::now()->addDays(7))->count(), 'link' => '/superadmin/accounts?status=trialExpiring'];
        }
        if (Permissions::hasPlatformArea($access, 'BILLING')) {
            $overdue = (float) PlatformInvoice::admin()->where('status', 'OVERDUE')->sum('value');
            $cards[] = ['label' => 'Pagamentos vencidos', 'value' => 'R$ '.str_replace('.', ',', number_format($overdue, 2, '.', '')), 'link' => '/superadmin/billing?status=OVERDUE'];
            $cards[] = ['label' => 'Contratações aguardando pagamento ou emissão', 'value' => Subscription::admin()->where('status', 'PENDING_PAYMENT')->whereHas('tenant', static fn ($t) => $t->whereNull('deletedAt'))->count(), 'link' => '/superadmin/billing?tab=subscriptions&status=PENDING_PAYMENT'];
        }
        $out = ['scoped' => true, 'cards' => $cards, 'version' => $this->version(), 'maintenance' => $this->maintenance()];
        if (Permissions::hasPlatformArea($access, 'OPERATIONS')) {
            $out['services'] = $this->services();
        }
        if (Permissions::hasPlatformArea($access, 'PLATFORM') || Permissions::hasPlatformArea($access, 'OPERATIONS')) {
            $out['integrations'] = $this->integrationStatuses();
        }

        return $out;
    }

    private static function attempt(callable $fn, mixed $fallback): mixed
    {
        try {
            return $fn();
        } catch (Throwable) {
            return $fallback;
        }
    }

    public function dashboard(): array
    {
        $ctx = Ctx::get();
        $access = ['platformAreas' => $ctx->platformAreas ?? [], 'isPrimarySuperAdmin' => $ctx->isPrimarySuperAdmin];
        if (! Permissions::hasFullPlatformAccess($access)) {
            return $this->scopedDashboard($access);
        }
        $cacheKey = 'sa:dashboard';
        $cached = self::attempt(static fn () => Redis::connection()->get($cacheKey), null);
        if ($cached) {
            return json_decode($cached, true);
        }
        $metrics = $this->metrics();
        $metrics->ensureToday();
        $now = Carbon::now();
        $ym = substr(BillingUtil::todaySP(), 0, 7);
        $monthStart = Carbon::parse("$ym-01T03:00:00Z")->utc();
        $from12 = $monthStart->copy()->subMonthsNoOverflow(11);
        $months = [];
        for ($d = $from12->copy(); count($months) < 12; $d->addMonthNoOverflow()) {
            $months[] = $d->format('Y-m');
        }
        $series = $metrics->series($months[0], $ym);
        $prevSnap = PlatformMetricSnapshot::admin()->where('date', '<=', $now->copy()->subDays(30))->orderBy('date', 'desc')->first();
        $counts = Tenant::admin()->selectRaw('status, count(*) as n')->whereNull('deletedAt')->groupBy('status')->pluck('n', 'status');
        $c = static fn (string $s) => (int) ($counts[$s] ?? 0);
        $totalTenants = (int) $counts->sum();
        $bm = $metrics->billingMetrics($months[11], $ym);
        $prevMonthStart = $monthStart->copy()->subMonthNoOverflow();
        $received = static fn (Carbon $a, Carbon $b) => (float) PlatformInvoice::admin()->whereIn('status', self::PAID)->where('paidAt', '>=', $a)->where('paidAt', '<', $b)->sum('value');
        $createdRows = Tenant::admin()->where('createdAt', '>=', $from12)->get(['createdAt']);
        $canceledRows = Tenant::admin()->where('canceledAt', '>=', $from12)->get(['canceledAt']);
        $byPlan = [];
        foreach (PlatformInvoice::admin()->whereIn('status', self::PAID)->where('paidAt', '>=', $monthStart)->with('subscription.plan:id,code')->get() as $r) {
            $code = $r->subscription->plan->code;
            $byPlan[$code] = BillingUtil::round2(($byPlan[$code] ?? 0) + (float) $r->value);
        }
        $failedWebhooks = WebhookEvent::admin()->where('status', 'FAILED')->count();
        $openRecon = ReconciliationItem::admin()->where('status', 'OPEN')->count();
        $jobCounts = self::attempt(fn () => $this->jobs->counts(), ['failed' => 0]);
        $smtp = $this->mail->smtpSettings();
        $pendingExports = TenantExport::admin()->whereIn('status', ['QUEUED', 'RUNNING'])->count();
        $purgeSoon = Tenant::admin()->whereNotNull('deletedAt')->whereNull('purgedAt')->count();
        $recent = AuditLog::admin()->whereIn('actorRole', ['SUPER_ADMIN', 'SUPPORT'])->orderBy('createdAt', 'desc')->limit(10)->get();
        $failedMail = OutboundMessage::admin()->where('channel', 'EMAIL')->where('status', 'FAILED')->count();
        $integrations = $this->integrationStatuses();
        $integrationErrors = array_values(array_filter($integrations, static fn ($i) => $i['status'] === 'error'));
        $pending = array_values(array_filter(array_merge([
            ['kind' => 'webhooks', 'label' => 'Notificações de pagamento com falha', 'count' => $failedWebhooks, 'link' => '/superadmin/billing?tab=reconciliation&section=webhooks&status=FAILED'],
            ['kind' => 'reconciliation', 'label' => 'Diferenças em aberto na conferência com o provedor', 'count' => $openRecon, 'link' => '/superadmin/billing?tab=reconciliation&section=items'],
            ['kind' => 'jobs', 'label' => 'Tarefas em segundo plano com falha', 'count' => (int) ($jobCounts['failed'] ?? 0), 'link' => '/superadmin', 'action' => 'retryFailedJobs'],
            ['kind' => 'mail', 'label' => 'E-mails que não foram entregues', 'count' => $failedMail, 'link' => '/superadmin/integrations/smtp'],
            ['kind' => 'exports', 'label' => 'Exportações em andamento', 'count' => $pendingExports, 'link' => '/superadmin/accounts?status=deleted'],
            ['kind' => 'purge', 'label' => 'Escritórios aguardando exclusão definitiva', 'count' => $purgeSoon, 'link' => '/superadmin/accounts?status=deleted'],
            ['kind' => 'libredesk', 'label' => 'Atendimento sem sincronizar os acessos e as senhas da Equipe', 'count' => empty(((array) $this->settings->get(LibredeskSyncService::ALERT_KEY))['alertedAt']) ? 0 : 1, 'link' => '/superadmin/settings?tab=team'],
            ['kind' => 'integrations', 'label' => 'Integrações com erro no último teste', 'count' => count($integrationErrors), 'link' => '/superadmin/integrations'],
        ], $smtp ? [] : [['kind' => 'smtp', 'label' => 'E-mail não configurado: convites e redefinições de senha não serão enviados', 'count' => 1, 'link' => '/superadmin/integrations/smtp']]), static fn ($p) => $p['count'] > 0));
        $pastDueAndSusp = $c('PAST_DUE') + $c('SUSPENDED');
        $current = $bm['current'];
        $result = [
            'kpis' => [
                'activeTenants' => $c('ACTIVE') + $c('PAST_DUE'),
                'activeTenantsPrev' => $prevSnap ? $prevSnap->payingTenants + $prevSnap->pastDueTenants : null,
                'trialTenants' => $c('TRIAL'),
                'trialExpiring7d' => Tenant::admin()->where('status', 'TRIAL')->whereNull('deletedAt')->where('trialEndsAt', '>=', $now)->where('trialEndsAt', '<=', $now->copy()->addDays(7))->count(),
                'mrr' => $current['mrr'],
                'mrrPrev' => $prevSnap ? (string) $prevSnap->mrr : null,
                'overdueValue' => $current['overdueValue'],
                'delinquentPct' => $totalTenants ? BillingUtil::round2($pastDueAndSusp / $totalTenants * 100) : 0,
                'churn30dPct' => $current['churnLogosPct'],
                'receivedMonth' => number_format(BillingUtil::round2($received($monthStart, $now->copy()->addDay())), 2, '.', ''),
                'receivedPrevMonth' => number_format(BillingUtil::round2($received($prevMonthStart, $monthStart)), 2, '.', ''),
            ],
            'mrrSeries' => array_map(static fn ($s) => ['month' => $s['month'], 'mrr' => $s['mrr']], $series),
            'tenantsByStatus' => array_map(static fn ($s) => ['status' => $s, 'count' => $c($s)], ['TRIAL', 'ACTIVE', 'PAST_DUE', 'SUSPENDED', 'CANCELED']),
            'newVsCanceled' => array_map(static fn ($mo) => ['month' => $mo, 'created' => $createdRows->filter(static fn ($r) => self::monthKey($r->createdAt) === $mo)->count(), 'canceled' => $canceledRows->filter(static fn ($r) => $r->canceledAt && self::monthKey($r->canceledAt) === $mo)->count()], $months),
            'revenueByPlan' => array_map(static fn ($plan, $value) => ['plan' => $plan, 'value' => $value], array_keys($byPlan), array_values($byPlan)),
            'commercial' => [
                'newThisMonth' => Tenant::admin()->where('createdAt', '>=', $monthStart)->count(),
                'canceledThisMonth' => Tenant::admin()->where('canceledAt', '>=', $monthStart)->count(),
                'revenueByPlan' => array_map(static fn ($plan, $value) => ['plan' => $plan, 'value' => $value], array_keys($byPlan), array_values($byPlan)),
            ],
            'pending' => $pending,
            'services' => $this->services(),
            'integrations' => $integrations,
            'version' => $this->version(),
            'maintenance' => $this->maintenance(),
            'recentAudit' => SuperadminUtil::auditItems($recent),
            'smtpConfigured' => (bool) $smtp,
            'billingMode' => $this->asaas()->platformConfig()['mode'],
        ];
        self::attempt(static fn () => Redis::connection()->setex($cacheKey, 30, json_encode($result, JSON_UNESCAPED_UNICODE)), null);

        return $result;
    }

    public function search(?string $q = null): array
    {
        $term = Js::trim($q ?? '');
        if (mb_strlen($term) < 2) {
            throw Errors::field('q', 'Digite ao menos 2 caracteres.');
        }
        $lower = '%'.Db::likeEscape(mb_strtolower($term)).'%';
        $digits = Validators::documentTerm($term);
        $tenants = Tenant::admin()->where(static function ($w) use ($term, $lower, $digits) {
            self::contains($w, $term);
            $w->orWhere('slug', 'like', $lower)->orWhere('document', 'like', '%'.($digits !== '' ? $digits : '__').'%');
        })->limit(5)->get(['id', 'name', 'slug', 'status']);
        $users = User::admin()->where(static function ($w) use ($term, $lower) {
            self::contains($w, $term);
            $w->orWhere('email', 'like', $lower);
        })->limit(5)->get(['id', 'name', 'email']);
        $invoices = PlatformInvoice::admin()->where(static fn ($w) => $w->where('asaasPaymentId', 'like', '%'.Db::likeEscape($term).'%')->orWhere('id', $term))->with('subscription.tenant:id,name')->limit(5)->get();

        return ['tenants' => $tenants, 'users' => $users, 'invoices' => $invoices->map(static fn ($i) => ['id' => $i->id, 'asaasPaymentId' => $i->asaasPaymentId, 'tenantName' => $i->subscription->tenant->name, 'value' => (string) $i->value, 'status' => $i->status])->values()->all()];
    }

    public function limitsList(array $q): array
    {
        $paging = Pagination::adminPaging($q);
        $query = Tenant::admin()->whereNull('deletedAt')->with('subscription.plan')->orderBy('name', 'asc');
        if (Js::truthy($q['plan'] ?? null)) {
            $codes = explode(',', $q['plan']);
            $query->whereHas('subscription.plan', static fn ($p) => $p->whereIn('code', $codes));
        }
        $tenants = $query->get();
        $summaries = $this->limits->summaries($tenants);
        $rows = $tenants->map(static function ($t) use ($summaries) {
            ['limits' => $limits, 'usage' => $usage] = $summaries[$t->id];
            $u = ['maxUsers' => $usage['users'], 'monitoredLawsuits' => $usage['monitoredLawsuits'], 'publicationNames' => $usage['publicationNames']];
            $l = [];
            $pct = [];
            foreach (self::LIMIT_KEYS as $k) {
                $l[$k] = Js::number($limits[$k]);
                $pct[$k] = $l[$k] > 0 ? BillingUtil::round2($u[$k] / $l[$k] * 100) : ($u[$k] > 0 ? 100 : 0);
            }
            $custom = $t->customLimits !== null ? (array) $t->customLimits : null;
            $dates = $custom ? array_values(array_filter(array_map(static fn ($v) => $v['expiresAt'] ?? null, $custom))) : [];
            sort($dates, SORT_STRING);

            return ['tenant' => ['id' => $t->id, 'name' => $t->name], 'plan' => $t->subscription ? ['code' => $t->subscription->plan->code] : null, 'usage' => $u + ['suspendedMonitorings' => $usage['suspendedMonitorings'] ?? null], 'limits' => $l, 'pct' => $pct, 'maxPct' => max($pct), 'custom' => $custom ?: null, 'customExpiresAt' => $dates[0] ?? null];
        });
        if (($q['over80'] ?? null) === '1') {
            $rows = $rows->filter(static fn ($r) => $r['maxPct'] >= 80);
        }
        if (($q['over100'] ?? null) === '1') {
            $rows = $rows->filter(static fn ($r) => $r['maxPct'] >= 100);
        }
        if (($q['custom'] ?? null) === '1') {
            $rows = $rows->filter(static fn ($r) => (bool) $r['custom']);
        }
        if (($q['customExpiring'] ?? null) === '1') {
            $limit = Carbon::now('America/Sao_Paulo')->addDays(7)->toDateString();
            $rows = $rows->filter(static fn ($r) => $r['customExpiresAt'] && substr($r['customExpiresAt'], 0, 10) <= $limit);
        }
        $rows = $rows->sortByDesc('maxPct')->values();

        return ['data' => $rows->slice($paging['skip'], $paging['take'])->values()->all(), 'page' => $paging['page'], 'pageSize' => $paging['pageSize'], 'total' => $rows->count()];
    }

    private function auditWhere(array $q)
    {
        $to = Js::truthy($q['to'] ?? null) ? self::spDay($q['to'])->addDay() : Carbon::now()->addMinute();
        $from = Js::truthy($q['from'] ?? null) ? self::spDay($q['from']) : $to->copy()->subDays(7);
        if ($to->getTimestampMs() - $from->getTimestampMs() > 367 * 86400000) {
            throw Errors::rule('PERIOD_TOO_LONG', 'O período máximo por consulta é de 366 dias.');
        }
        $w = AuditLog::admin()->where('createdAt', '>=', $from)->where('createdAt', '<', $to);
        if (Js::truthy($q['actorId'] ?? null)) {
            $w->where('actorId', $q['actorId']);
        }
        if (Js::truthy($q['action'] ?? null)) {
            $w->where('action', 'like', Db::likeEscape($q['action']).'%');
        }
        // Área que não inclui parte do próprio prefixo (`billing.` sem `billing.invoice.`, que é outra área).
        if (Js::truthy($q['actionExcept'] ?? null)) {
            $w->where('action', 'not like', Db::likeEscape($q['actionExcept']).'%');
        }
        if (($q['platformOnly'] ?? null) === '1') {
            $w->whereNull('tenantId');
        } elseif (Js::truthy($q['tenantId'] ?? null)) {
            $w->where('tenantId', $q['tenantId']);
        }
        if (Js::truthy($q['entity'] ?? null)) {
            $w->where('entity', $q['entity']);
        }
        if (Js::truthy($q['entityId'] ?? null)) {
            $w->where('entityId', $q['entityId']);
        }
        if (($q['impersonationOnly'] ?? null) === '1') {
            $w->whereNotNull('impersonatorId');
        }

        return $w;
    }

    public function auditLogs(array $q): array
    {
        $paging = Pagination::adminPaging($q);
        $where = $this->auditWhere($q);
        $total = (clone $where)->count();

        return ['data' => SuperadminUtil::auditItems($where->orderBy('createdAt', 'desc')->offset($paging['skip'])->limit($paging['take'])->get()), 'page' => $paging['page'], 'pageSize' => $paging['pageSize'], 'total' => $total];
    }

    public function auditLog(string $id): array
    {
        $r = AuditLog::admin()->find($id);
        if (! $r) {
            throw Errors::notFound('Registro de auditoria não encontrado.');
        }

        return array_merge(SuperadminUtil::auditItems([$r])[0], ['before' => $r->before, 'after' => $r->after, 'userAgent' => $r->userAgent, 'requestId' => $r->requestId]);
    }

    public function auditCsv(array $q): string
    {
        $where = $this->auditWhere($q);
        if ((clone $where)->count() > 100000) {
            throw Errors::rule('EXPORT_TOO_LARGE', 'Refine os filtros (máx. 100.000 linhas).');
        }
        $rows = $where->orderBy('createdAt', 'desc')->get();
        $items = SuperadminUtil::auditItems($rows);
        $flags = JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES;

        return SuperadminUtil::toCsv(
            ['Data', 'Ator', 'E-mail do ator', 'Ação', 'Entidade', 'ID', 'Escritório', 'IP', 'Motivo', 'Antes', 'Depois'],
            array_map(static fn ($it, $i) => [SuperadminUtil::brDateTime($it['createdAt']), $it['actorName'], $it['actor']['email'] ?? '', $it['action'], $it['entity'] ?? '', $it['entityId'] ?? '', $it['tenantName'] ?? '', $it['ip'] ?? '', $it['reason'] ?? '', json_encode($rows[$i]->before, $flags), json_encode($rows[$i]->after, $flags)], $items, array_keys($items)),
        );
    }

    private function queueOr404(string $name): void
    {
        if ($name !== 'orvya') {
            throw Errors::notFound('Fila não encontrada.');
        }
    }

    public function retryFailed(string $name): array
    {
        $this->queueOr404($name);
        $n = 0;
        // Só os primeiros 1.000: a leitura para aí, sem carregar todas as falhas retidas (até 7 dias, com os dados).
        foreach ($this->jobs->records('failed', 1000) as $job) {
            try {
                if ($this->jobs->retryFailed($job['id'])) {
                    $n++;
                }
            } catch (Throwable) {
                // O job segue registrado como falho para nova tentativa.
            }
        }
        $this->audit->log(['action' => 'system.queue.retry', 'entity' => 'Queue', 'entityId' => $name, 'tenantId' => null, 'after' => ['retried' => $n]]);

        return ['retried' => $n];
    }

    /** E-mails da plataforma, sem o conteúdo: ele pode trazer links de acesso. */
    public function mailLog(array $q): array
    {
        $paging = Pagination::adminPaging($q);
        $where = OutboundMessage::admin()->where('channel', 'EMAIL');
        if (Js::truthy($q['status'] ?? null)) {
            $where->whereIn('status', explode(',', $q['status']));
        }
        if (Js::truthy($q['tenantId'] ?? null)) {
            $where->where('tenantId', $q['tenantId']);
        }
        $term = isset($q['q']) ? Js::trim($q['q']) : '';
        if ($term !== '') {
            $like = '%'.Db::likeEscape($term).'%';
            $where->where(static fn ($x) => $x->where('to', 'ilike', $like)->orWhereRaw(Db::textLike('subject'), [$like]));
        }
        $total = (clone $where)->count();
        $rows = $where->orderBy('createdAt', 'desc')->orderBy('id', 'desc')->offset($paging['skip'])->limit($paging['take'])->get(['id', 'tenantId', 'to', 'template', 'subject', 'status', 'error', 'attempts', 'lastAttemptAt', 'sentAt', 'createdAt']);
        $failed = OutboundMessage::admin()->where('channel', 'EMAIL')->where('status', 'FAILED')->count();
        $pending = OutboundMessage::admin()->where('channel', 'EMAIL')->whereIn('status', ['QUEUED', 'SENDING'])->count();
        $tenants = Tenant::admin()->whereIn('id', $rows->pluck('tenantId')->filter()->unique()->all())->get(['id', 'name'])->keyBy('id');

        return ['data' => $rows->map(static fn ($row) => array_merge($row->toArray(), ['tenant' => $tenants->get($row->tenantId)?->only(['id', 'name'])]))->values()->all(), 'page' => $paging['page'], 'pageSize' => $paging['pageSize'], 'total' => $total, 'summary' => ['failed' => $failed, 'pending' => $pending]];
    }

    /** Devolve à fila um e-mail que esgotou as tentativas, com novo orçamento de envios. */
    public function retryMail(string $id): array
    {
        $row = OutboundMessage::admin()->where('id', $id)->where('channel', 'EMAIL')->first(['id', 'tenantId', 'status', 'attempts']);
        if (! $row) {
            throw Errors::notFound('E-mail não encontrado.');
        }
        $notFailed = static fn () => Errors::conflict('MAIL_NOT_FAILED', 'Só é possível reenviar e-mails com falha.');
        if ($row->status !== 'FAILED') {
            throw $notFailed();
        }
        $before = ['status' => $row->status, 'attempts' => $row->attempts];
        if (! OutboundMessage::admin()->where('id', $id)->where('status', 'FAILED')->update(['status' => 'QUEUED', 'attempts' => 0, 'error' => null, 'lastAttemptAt' => null])) {
            throw $notFailed();
        }
        $this->mail->enqueuePersisted(OutboundMessage::admin()->findOrFail($id));
        $this->audit->log(['action' => 'system.mail.retry', 'entity' => 'OutboundMessage', 'entityId' => $id, 'tenantId' => $row->tenantId, 'before' => $before]);

        return ['queued' => true];
    }

    /** Situação resumida dos serviços de que o aplicativo depende (sem inventário de infraestrutura). */
    public function services(): array
    {
        $db = Db::admin();
        $ping = static fn (callable $fn) => self::attempt(static function () use ($fn) {
            $fn();

            return true;
        }, false);
        $workers = self::attempt(fn () => count(array_filter($this->runtime->members(), static fn ($m) => $m['role'] === 'worker')), null);
        $counts = self::attempt(fn () => $this->jobs->counts(), []);
        $failed = (int) ($counts['failed'] ?? 0);
        $waiting = (int) ($counts['waiting'] ?? 0) + (int) ($counts['delayed'] ?? 0);
        $lastCron = self::attempt(function () {
            $names = array_column($this->jobs->listCrons(), 'name');
            $values = $names ? Redis::connection()->client()->mget(array_map(static fn ($n) => 'crons:last:'.$n, $names)) : [];

            return max(array_map('intval', array_filter((array) $values)) ?: [0]);
        }, 0);
        $smtp = $this->mail->smtpSettings();
        $failedMail = OutboundMessage::admin()->where('channel', 'EMAIL')->where('status', 'FAILED')->count();
        $storage = $this->storage->ping();
        $engine = self::attempt(static fn () => Http::timeout(3)->get(rtrim((string) config('orvya.engine.url'), '/').'/health')->successful(), false);
        $ago = static fn (int $ts) => $ts ? Carbon::createFromTimestamp($ts)->locale('pt_BR')->diffForHumans() : null;

        return [
            ['key' => 'api', 'label' => 'Aplicativo e API', 'status' => 'ok', 'detail' => 'Respondendo', 'link' => null],
            ['key' => 'database', 'label' => 'Banco de dados', 'status' => $ping(static fn () => $db->select('SELECT 1')) ? 'ok' : 'error', 'detail' => 'PostgreSQL com isolamento por escritório', 'link' => null],
            ['key' => 'redis', 'label' => 'Filas e cache (Redis)', 'status' => $ping(static fn () => Redis::connection()->ping()) ? 'ok' : 'error', 'detail' => 'Sessões de fila, agendamentos e tempo real', 'link' => null],
            ['key' => 'worker', 'label' => 'Tarefas em segundo plano', 'status' => $workers === 0 ? 'error' : ($failed > 0 ? 'warning' : 'ok'), 'detail' => ($workers === null ? 'Workers sem sinal' : "$workers worker(s) ativo(s)")." · $waiting na fila · $failed com falha", 'link' => null],
            ['key' => 'scheduler', 'label' => 'Agendamentos', 'status' => $lastCron && time() - $lastCron < 300 ? 'ok' : 'error', 'detail' => $lastCron ? 'Último agendamento '.$ago($lastCron) : 'Nenhum agendamento registrado', 'link' => null],
            ['key' => 'storage', 'label' => 'Armazenamento de arquivos', 'status' => $storage ? 'ok' : 'error', 'detail' => ($this->storage->target()['source'] ?? '') === 'settings' ? 'Amazon S3 (configurado no painel)' : 'MinIO da instalação', 'link' => '/superadmin/integrations/storage'],
            ['key' => 'mail', 'label' => 'Envio de e-mails', 'status' => ! $smtp ? 'off' : ($failedMail > 0 ? 'warning' : 'ok'), 'detail' => ! $smtp ? 'Não configurado' : (($smtp['source'] ?? '') === 'env' ? 'Servidor definido no .env' : 'Servidor definido no painel').($failedMail ? " · $failedMail com falha" : ''), 'link' => '/superadmin/integrations/smtp'],
            ['key' => 'engine', 'label' => 'Documentos e conectores judiciais', 'status' => $engine ? 'ok' : 'error', 'detail' => $engine ? 'Serviço de documentos e consultas respondendo' : 'Serviço de documentos e consultas sem resposta', 'link' => null],
        ];
    }

    /** Situação de cada integração visível para o usuário, no formato curto do Painel. */
    public function integrationStatuses(): array
    {
        $map = ['active' => 'ok', 'env' => 'ok', 'simulated' => 'warning', 'untested' => 'warning', 'partial' => 'warning', 'error' => 'error', 'off' => 'off'];

        $destinations = [
            'ads-conversions' => '/superadmin/acquisition/conversions',
            'github' => '/superadmin/repository',
        ];

        return array_map(static fn ($i) => [
            'key' => $i['key'],
            'label' => $i['name'],
            'status' => $map[$i['state']] ?? 'off',
            'detail' => $i['stateLabel'].($i['detail'] ? ' · '.$i['detail'] : ''),
            'link' => $destinations[$i['key']] ?? '/superadmin/integrations/'.$i['key'],
        ], self::attempt(static fn () => app(IntegrationsOverviewService::class)->overview()['items'], []));
    }

    /** Versão em execução (definida na publicação) e a informada ao aplicativo. */
    public function version(): array
    {
        return [
            'app' => config('orvya.app_version'),
            'release' => $this->settings->get(SettingsService::APP_VERSION_SETTING_KEY)['version'] ?? null,
            'gitSha' => substr((string) config('orvya.git_sha'), 0, 7) ?: null,
            'environment' => app()->environment(),
        ];
    }

    public function maintenance(): array
    {
        $m = (array) ($this->settings->get('maintenance', ['enabled' => false]) ?? []);

        return ['enabled' => (bool) ($m['enabled'] ?? false), 'message' => $m['message'] ?? null];
    }

    /** Indicadores de Atividades: eventos de hoje e da semana, pessoas ativas, exclusões e acessos de atendimento. */
    public function auditStats(): array
    {
        $today = Carbon::parse(BillingUtil::todaySP().'T00:00:00-03:00')->utc();
        $base = static fn () => AuditLog::admin();

        return [
            'today' => $base()->where('createdAt', '>=', $today)->count(),
            'last7d' => $base()->where('createdAt', '>=', Carbon::now()->subDays(7))->count(),
            'people30d' => (int) $base()->where('createdAt', '>=', Carbon::now()->subDays(30))->whereNotNull('actorId')->distinct()->count('actorId'),
            'deletions7d' => $base()->where('createdAt', '>=', Carbon::now()->subDays(7))->where(static fn ($w) => $w->where('action', 'like', '%.delete')->orWhere('action', 'like', '%.remove')->orWhere('action', 'like', '%.purge'))->count(),
            'impersonations30d' => $base()->where('createdAt', '>=', Carbon::now()->subDays(30))->where('action', 'tenant.impersonate.start')->count(),
        ];
    }
}
