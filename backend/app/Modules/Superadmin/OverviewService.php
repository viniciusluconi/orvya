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
use App\Core\Support\Js;
use App\Core\Support\Pagination;
use App\Models\AuditLog;
use App\Models\FeatureFlag;
use App\Models\OpsAlertRule;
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
use App\Modules\Tenants\PlanLimitsService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Redis;
use Throwable;

/** Dashboard, busca, limites, auditoria e sistema do painel. */
class OverviewService
{
    private const LIMIT_KEYS = ['maxUsers', 'storageBytes', 'monitoredLawsuits', 'publicationNames'];

    public const RUNNABLE_JOBS = ['asaas.reconcile', 'asaas.reconcile.tenants', 'subscriptions.dunning', 'subscriptions.applyScheduled', 'trial.expire', 'limits.expire', 'platform.metrics.snapshot', 'exports.cleanup', 'asaas.keepalive', 'asaas.webhook.sweep', 'asaas.webhook.register'];

    private const FINANCIAL_JOBS = '/^(asaas\.|subscriptions\.|trial\.|limits\.)/';

    private const PAID = ['CONFIRMED', 'RECEIVED', 'RECEIVED_IN_CASH'];

    public function __construct(
        private JobsService $jobs,
        private MailService $mail,
        private StorageService $storage,
        private PlatformConfigService $cfg,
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
        $q->where('name', 'ilike', '%'.Db::likeEscape($term).'%');
    }

    public function planOptions(array $q): mixed
    {
        $w = Plan::admin();
        if (($q['active'] ?? null) === 'true') {
            $w->where('isActive', true);
        }

        return $w->orderBy('sortOrder', 'asc')->with('prices')->get()->map(static fn ($p) => ['id' => $p->id, 'code' => $p->code, 'name' => $p->name, 'isActive' => $p->isActive, 'trialDays' => $p->trialDays, 'prices' => $p->prices->map(static fn ($x) => ['cycle' => $x->cycle, 'value' => $x->value])->values()->all()])->values()->all();
    }

    public function flagOptions(): mixed
    {
        return FeatureFlag::admin()->orderBy('key', 'asc')->get(['key', 'description']);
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

    private function scopedDashboard(array $access): array
    {
        $cards = [];
        if (Permissions::hasPlatformArea($access, 'CLIENTS')) {
            $cards[] = ['label' => 'Escritórios ativos', 'value' => Tenant::admin()->whereNull('deletedAt')->whereIn('status', ['ACTIVE', 'PAST_DUE'])->count(), 'link' => '/superadmin/tenants?status=ACTIVE,PAST_DUE'];
            $cards[] = ['label' => 'Avaliações terminando em 7 dias', 'value' => Tenant::admin()->whereNull('deletedAt')->where('status', 'TRIAL')->where('trialEndsAt', '>=', Carbon::now())->where('trialEndsAt', '<=', Carbon::now()->addDays(7))->count(), 'link' => '/superadmin/tenants?trialExpiring=1'];
        }
        if (Permissions::hasPlatformArea($access, 'BILLING')) {
            $overdue = (float) PlatformInvoice::admin()->where('status', 'OVERDUE')->sum('value');
            $cards[] = ['label' => 'Pagamentos vencidos', 'value' => 'R$ '.str_replace('.', ',', number_format($overdue, 2, '.', '')), 'link' => '/superadmin/invoices?status=OVERDUE'];
            $cards[] = ['label' => 'Contratações aguardando pagamento ou emissão', 'value' => Subscription::admin()->where('status', 'PENDING_PAYMENT')->whereHas('tenant', static fn ($t) => $t->whereNull('deletedAt'))->count(), 'link' => '/superadmin/subscriptions?status=PENDING_PAYMENT'];
        }
        if (Permissions::hasPlatformArea($access, 'PLATFORM')) {
            $cards[] = ['label' => 'Conexões e notificações', 'value' => 'Verificar integrações', 'link' => '/superadmin/integrations'];
        }
        if (Permissions::hasPlatformArea($access, 'OPERATIONS')) {
            $cards[] = ['label' => 'Disponibilidade', 'value' => 'Verificar funcionamento', 'link' => '/superadmin/system'];
        }

        return ['scoped' => true, 'cards' => $cards];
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
        $agent = $this->cfg->agentGet('/v1/metrics/current', 2500);
        $m = $agent['data'] ?? [];
        $mounts = $m['mounts'] ?? [];
        $root = collect($mounts)->firstWhere('mount', '/') ?? ($mounts[0] ?? null);
        // OpsAlertRule pertence ao módulo Ops; sem a tabela, `alertsFiring` fica nulo como no original.
        $alertsFiring = self::attempt(static fn () => OpsAlertRule::admin()->where('state', 'FIRING')->count(), null);
        $failedWebhooks = WebhookEvent::admin()->where('status', 'FAILED')->count();
        $openRecon = ReconciliationItem::admin()->where('status', 'OPEN')->count();
        $jobCounts = self::attempt(fn () => $this->jobs->counts(), ['failed' => 0]);
        $smtp = $this->mail->smtpSettings();
        $pendingExports = TenantExport::admin()->whereIn('status', ['QUEUED', 'RUNNING'])->count();
        $purgeSoon = Tenant::admin()->whereNotNull('deletedAt')->whereNull('purgedAt')->count();
        $recent = AuditLog::admin()->whereIn('actorRole', ['SUPER_ADMIN', 'SUPPORT'])->orderBy('createdAt', 'desc')->limit(10)->get();
        $pending = array_values(array_filter(array_merge([
            ['kind' => 'webhooks', 'label' => 'Notificações de pagamento com falha', 'count' => $failedWebhooks, 'link' => '/superadmin/billing/webhooks?status=FAILED'],
            ['kind' => 'reconciliation', 'label' => 'Diferenças em aberto na conferência com o provedor', 'count' => $openRecon, 'link' => '/superadmin/billing/reconciliation'],
            ['kind' => 'jobs', 'label' => 'Tarefas em segundo plano com falha', 'count' => (int) ($jobCounts['failed'] ?? 0), 'link' => '/superadmin/system'],
            ['kind' => 'exports', 'label' => 'Exportações em andamento', 'count' => $pendingExports, 'link' => '/superadmin/tenants?includeDeleted=1'],
            ['kind' => 'purge', 'label' => 'Escritórios aguardando exclusão definitiva', 'count' => $purgeSoon, 'link' => '/superadmin/tenants?includeDeleted=1'],
        ], $smtp ? [] : [['kind' => 'smtp', 'label' => 'E-mail não configurado: convites e redefinições de senha não serão enviados', 'count' => 1, 'link' => '/superadmin/integrations']]), static fn ($p) => $p['count'] > 0));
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
            'health' => [
                'agent' => $agent['ok']
                    ? ['online' => true, 'seenAt' => Carbon::now(), 'cpuPct' => $m['cpuPct'] ?? null, 'memPct' => ! empty($m['mem']['total']) ? BillingUtil::round2($m['mem']['used'] / $m['mem']['total'] * 100) : null, 'diskPct' => ! empty($root['total']) ? BillingUtil::round2($root['used'] / $root['total'] * 100) : null]
                    : ['online' => false, 'seenAt' => null, 'error' => $agent['error'] ?? 'agente offline'],
                'alertsFiring' => $alertsFiring,
            ],
            'pending' => $pending,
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
        $digits = preg_replace('/\D/', '', $term);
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
            $u = ['maxUsers' => $usage['users'], 'storageBytes' => $usage['storageBytes'], 'monitoredLawsuits' => $usage['monitoredLawsuits'], 'publicationNames' => $usage['publicationNames']];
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
            $rows = $rows->filter(static fn ($r) => $r['customExpiresAt'] && Carbon::parse($r['customExpiresAt'])->lte(Carbon::now()->addDays(7)));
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

    private function migrationsDir(): ?array
    {
        $dirs = glob(database_path('sql/migrations/*'), GLOB_ONLYDIR);

        return $dirs === false ? null : array_map('basename', $dirs);
    }

    public function system(): array
    {
        $db = Db::admin();
        $pgVersion = self::attempt(static fn () => $db->selectOne('SELECT version() AS version')->version, null);
        $redisInfo = self::attempt(static fn () => Redis::connection()->info('server'), []);
        $redisVersion = is_array($redisInfo) ? ($redisInfo['redis_version'] ?? $redisInfo['Server']['redis_version'] ?? null) : null;
        $applied = self::attempt(static fn () => $db->select('SELECT migration_name, finished_at, started_at FROM "_prisma_migrations" ORDER BY started_at'), []);
        $local = $this->migrationsDir();
        $finished = array_map(static fn ($a) => $a->migration_name, array_filter($applied, static fn ($a) => $a->finished_at));
        $pending = $local !== null ? count(array_diff($local, $finished)) : 0;
        $size = self::attempt(static fn () => (int) $db->selectOne('SELECT pg_database_size(current_database()) AS size')->size, null);
        $tables = self::attempt(static fn () => $db->select('SELECT relname AS name, pg_total_relation_size(relid) AS size FROM pg_catalog.pg_statio_user_tables ORDER BY pg_total_relation_size(relid) DESC LIMIT 10'), []);
        $conns = self::attempt(static fn () => $db->selectOne("SELECT (SELECT count(*) FROM pg_stat_activity) AS active, current_setting('max_connections') AS max"), null);
        $ping = static fn (callable $fn) => self::attempt(static function () use ($fn) {
            $fn();

            return true;
        }, false);

        return [
            'version' => [
                'app' => config('orvya.app_version'), 'gitSha' => substr((string) config('orvya.git_sha'), 0, 7),
                'node' => null, 'nest' => null, 'prisma' => null, 'php' => PHP_VERSION, 'laravel' => app()->version(),
                'postgres' => $pgVersion, 'redis' => $redisVersion,
            ],
            'migrations' => ['applied' => array_map(static fn ($a) => ['name' => $a->migration_name, 'finishedAt' => $a->finished_at ? Carbon::parse($a->finished_at, 'UTC') : null, 'durationMs' => $a->finished_at ? Carbon::parse($a->started_at, 'UTC')->diffInMilliseconds(Carbon::parse($a->finished_at, 'UTC')) : null], $applied), 'pending' => $pending, 'local' => $local !== null ? count($local) : null],
            'database' => ['sizeBytes' => $size, 'tables' => array_map(static fn ($t) => ['name' => $t->name, 'sizeBytes' => (int) $t->size], $tables), 'connections' => $conns ? ['active' => (int) $conns->active, 'max' => (int) $conns->max] : null],
            'health' => [
                'api' => true,
                'worker' => self::attempt(fn () => (bool) array_filter($this->runtime->members(), static fn ($m) => $m['role'] === 'worker'), null),
                'database' => $ping(static fn () => $db->select('SELECT 1')),
                'redis' => $ping(static fn () => Redis::connection()->ping()),
                'storage' => $this->storage->ping(),
                'smtp' => (bool) $this->mail->smtpSettings(),
            ],
            'maintenance' => $this->settings->get('maintenance', ['enabled' => false]) ?? ['enabled' => false],
        ];
    }

    public function queues(): array
    {
        $counts = $this->jobs->counts();
        $failed = array_slice(self::attempt(fn () => $this->jobs->records('failed'), []), 0, 20);

        return [
            'queues' => [array_merge(['name' => 'orvya'], $counts)],
            'failedJobs' => array_map(static fn ($j) => ['id' => $j['id'], 'name' => $j['name'], 'failedReason' => $j['failedReason'] ?? null, 'finishedOn' => $j['finishedOn'] ?? null, 'attemptsMade' => $j['attemptsMade'] ?? 0], $failed),
        ];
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
        foreach (array_slice($this->jobs->records('failed'), 0, 1000) as $job) {
            try {
                $this->jobs->forget($job['id']);
                $this->jobs->enqueue($job['name'], $job['data'] ?? [], array_merge($job['opts'] ?? [], ['jobId' => $job['id']]));
                $n++;
            } catch (Throwable) {
                // O job segue registrado como falho para nova tentativa.
            }
        }
        $this->audit->log(['action' => 'system.queue.retry', 'entity' => 'Queue', 'entityId' => $name, 'tenantId' => null, 'after' => ['retried' => $n]]);

        return ['retried' => $n];
    }

    public function cleanCompleted(string $name): array
    {
        $this->queueOr404($name);
        $removed = 0;
        foreach (array_slice($this->jobs->records('completed'), 0, 10000) as $job) {
            $this->jobs->forget($job['id']);
            $removed++;
        }
        $this->audit->log(['action' => 'system.queue.clean', 'entity' => 'Queue', 'entityId' => $name, 'tenantId' => null, 'after' => ['removed' => $removed]]);

        return ['removed' => $removed];
    }

    private function canRunJob(string $name): bool
    {
        $c = Ctx::get();

        return ! preg_match(self::FINANCIAL_JOBS, $name) || Permissions::hasPlatformPermission($c->platformRole, 'platform.billing.write', ['platformAreas' => $c->platformAreas ?? [], 'isPrimarySuperAdmin' => $c->isPrimarySuperAdmin]);
    }

    public function jobsList(): array
    {
        $crons = $this->jobs->listCrons();
        $names = array_column($crons, 'name');
        $runs = AuditLog::admin()->where('action', 'system.job.run')->orderBy('createdAt', 'desc')->limit(200)->get();
        $extra = array_map(static fn ($name) => ['name' => $name, 'pattern' => null], array_values(array_diff(self::RUNNABLE_JOBS, $names)));

        return array_map(function ($c) use ($runs) {
            $last = $runs->firstWhere('entityId', $c['name']);
            $after = (array) ($last?->after ?? []);

            return ['name' => $c['name'], 'pattern' => $c['pattern'], 'runnable' => in_array($c['name'], self::RUNNABLE_JOBS, true) && $this->canRunJob($c['name']), 'lastManualRun' => $last ? ['id' => $last->id, 'at' => $last->createdAt, 'ok' => $after['ok'] ?? null, 'durationMs' => $after['durationMs'] ?? null] : null];
        }, array_merge($crons, $extra));
    }

    public function jobRun(string $id): array
    {
        $receipt = AuditLog::admin()->where('id', $id)->where('action', 'system.job.run')->whereNull('tenantId')->first();
        if (! $receipt) {
            throw Errors::notFound('Execução não encontrada.');
        }
        $outcome = (array) ($receipt->after ?? []);
        $out = ['id' => $receipt->id, 'name' => $receipt->entityId, 'finishedAt' => $receipt->createdAt, 'status' => ! empty($outcome['ok']) ? 'SUCCEEDED' : 'FAILED'];
        foreach (['durationMs', 'error'] as $key) {
            if (array_key_exists($key, $outcome)) {
                $out[$key] = $outcome[$key];
            }
        }

        return $out;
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
            $where->where(static fn ($x) => $x->where('to', 'ilike', $like)->orWhere('subject', 'ilike', $like));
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

    public function runJob(string $name): array
    {
        if (! in_array($name, self::RUNNABLE_JOBS, true)) {
            throw Errors::rule('JOB_NOT_ALLOWED', 'Esta tarefa não pode ser executada manualmente.');
        }
        if (! $this->canRunJob($name)) {
            throw Errors::forbidden('É necessário acesso de alteração comercial para executar esta tarefa financeira.');
        }
        $started = Js::now();
        $ok = true;
        $result = null;
        $error = null;
        try {
            $result = $this->jobs->runNow($name, []);
        } catch (Throwable $e) {
            $ok = false;
            $error = $e->getMessage();
            if (str_contains($error, 'Job desconhecido')) {
                throw Errors::notFound('Esta tarefa não existe nesta versão do sistema.');
            }
        }
        $receipt = $this->audit->log(['action' => 'system.job.run', 'entity' => 'Job', 'entityId' => $name, 'tenantId' => null, 'after' => ['ok' => $ok, 'durationMs' => Js::now() - $started, 'error' => $error]]);

        return ['jobId' => $receipt->id, 'status' => $ok ? 'SUCCEEDED' : 'FAILED', 'finishedAt' => $receipt->createdAt, 'ok' => $ok, 'result' => $result, 'error' => $error];
    }
}
