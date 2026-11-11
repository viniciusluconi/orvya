<?php

namespace App\Modules\Subscription;

use App\Core\Shared\Money;
use App\Core\Support\Js;
use App\Models\AuditLog;
use App\Models\PlatformInvoice;
use App\Models\PlatformMetricSnapshot;
use App\Models\ReconciliationItem;
use App\Models\Subscription;
use App\Models\Tenant;
use App\Models\WebhookEvent;
use App\Modules\Asaas\AsaasService;
use App\Modules\Subscription\BillingUtil as B;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as Database;

/** Métricas financeiras da plataforma (doc 06 §A.10) e snapshot diário `platform.metrics.snapshot` (23:55). */
class MetricsService
{
    private const PAID = ['CONFIRMED', 'RECEIVED', 'RECEIVED_IN_CASH'];

    private const DAY = 86400000;

    private static function monthOf(Carbon $d): string
    {
        return $d->copy()->utc()->format('Y-m');
    }

    private static function monthStart(string $ym): Carbon
    {
        return Carbon::parse("{$ym}-01T00:00:00Z")->utc();
    }

    private static function nextMonth(string $ym): string
    {
        return self::monthOf(self::monthStart($ym)->addMonthNoOverflow());
    }

    private static function ms(int $ms): Carbon
    {
        return Carbon::createFromTimestampMs($ms)->utc();
    }

    private static function reais(int $cents): float
    {
        return $cents / 100;
    }

    /**
     * Resumo de Cobranças (plataforma): só faturas e assinaturas da plataforma, nunca as cobranças que os escritórios
     * fazem aos próprios clientes.
     *
     * @return array<string, mixed>
     */
    public function summary(): array
    {
        $paying = $this->paying();
        $monthStart = Carbon::parse(B::todaySP().'T00:00:00-03:00')->startOfMonth()->utc();
        $invoices = static fn () => PlatformInvoice::admin()->whereHas('subscription.tenant', static fn ($t) => $t->whereNull('deletedAt'));
        $received = $invoices()->whereIn('status', B::PAID_STATUSES)->where('paidAt', '>=', $monthStart);
        $open = $invoices()->whereIn('status', array_values(array_diff(B::OPEN_STATUSES, ['OVERDUE'])));
        $overdue = $invoices()->where('status', 'OVERDUE');
        $money = static fn ($v) => number_format((float) $v, 2, '.', '');

        return [
            'mode' => app(AsaasService::class)->platformConfig()['mode'],
            'mrr' => $money(self::reais(self::totalCents($paying))),
            'payingSubscriptions' => count($paying),
            'complimentary' => $this->complimentary()['count'],
            'receivedMonth' => $money((clone $received)->sum('value')),
            'receivedCount' => (clone $received)->count(),
            'openValue' => $money((clone $open)->sum('value')),
            'openCount' => (clone $open)->count(),
            'overdueValue' => $money((clone $overdue)->sum('value')),
            'overdueCount' => (clone $overdue)->count(),
            'delinquentTenants' => Tenant::admin()->whereNull('deletedAt')->where(static fn ($x) => $x->where('status', 'PAST_DUE')->orWhere(static fn ($y) => $y->where('status', 'SUSPENDED')->where('suspendedReason', 'DELINQUENCY')))->count(),
            'reconciliationOpen' => ReconciliationItem::admin()->where('status', 'OPEN')->count(),
            'webhookFailed' => WebhookEvent::admin()->where('scope', 'PLATFORM')->where('status', 'FAILED')->count(),
        ];
    }

    /** Assinaturas pagantes (ACTIVE/PAST_DUE, não cortesia) com valor mensal normalizado. @return list<array{id: string, tenantId: string, planCode: string, monthly: float}> */
    public function paying(): array
    {
        $subs = Subscription::admin()->with('plan.prices')->whereIn('status', ['ACTIVE', 'PAST_DUE'])->where('isComplimentary', false)->whereHas('tenant', static fn ($t) => $t->whereNull('deletedAt'))->get();
        $out = [];
        foreach ($subs as $s) {
            $monthly = B::monthlyValue($s, $s->plan);
            if ($monthly > 0) {
                $out[] = ['id' => $s->id, 'tenantId' => $s->tenantId, 'planCode' => $s->plan->code, 'monthly' => $monthly];
            }
        }

        return $out;
    }

    /** @param list<array{monthly: float}> $paying */
    private static function totalCents(array $paying): int
    {
        return array_sum(array_map(static fn ($p) => B::cents($p['monthly']), $paying));
    }

    public function mrr(): float
    {
        return self::reais(self::totalCents($this->paying()));
    }

    /** @return array{count: int, value: float} */
    public function complimentary(): array
    {
        $subs = Subscription::admin()->with('plan.prices')->where('isComplimentary', true)->where('status', '!=', 'CANCELED')->whereHas('tenant', static fn ($t) => $t->whereNull('deletedAt'))->get();
        $cents = 0;
        foreach ($subs as $s) {
            $cents += B::cents(B::monthlyValue(['customPrice' => null, 'cycle' => $s->cycle], $s->plan));
        }

        return ['count' => $subs->count(), 'value' => self::reais($cents)];
    }

    /** @return array{total: float, byPlan: array<string, float>} */
    private function received(Carbon $from, Carbon $to): array
    {
        $rows = PlatformInvoice::admin()->with('subscription.plan')->whereIn('status', [...self::PAID, 'REFUNDED'])->where('paidAt', '>=', $from)->where('paidAt', '<', $to)->get();
        $byPlan = [];
        $total = 0;
        foreach ($rows as $r) {
            $v = B::cents($r->value) - B::cents($r->refundedValue ?? 0);
            $total += $v;
            $code = $r->subscription->plan->code;
            $byPlan[$code] = ($byPlan[$code] ?? 0) + $v;
        }

        return ['total' => self::reais($total), 'byPlan' => array_map([self::class, 'reais'], $byPlan)];
    }

    /** @return array{overdue: float, pct: float} */
    private function overdueInPeriod(Carbon $from, Carbon $to): array
    {
        $o = B::cents(PlatformInvoice::admin()->where('status', 'OVERDUE')->where('dueDate', '>=', $from)->where('dueDate', '<', $to)->sum('value'));
        $a = B::cents(PlatformInvoice::admin()->where('status', '!=', 'CANCELED')->where('dueDate', '>=', $from)->where('dueDate', '<', $to)->sum('value'));

        return ['overdue' => self::reais($o), 'pct' => $a > 0 ? B::round2(($o / $a) * 100) : 0];
    }

    /** Movimentos de MRR do dia (novos, expansão/contração por troca de plano, churn). @return array{newMrr: float, expansion: float, contraction: float, churned: float, canceledCount: int} */
    private function movements(Carbon $from, Carbon $to): array
    {
        $expansion = 0;
        $contraction = 0;
        $changes = AuditLog::admin()->whereIn('action', ['subscription.plan.change', 'tenant.plan.change'])->where('createdAt', '>=', $from)->where('createdAt', '<', $to)->get(['after']);
        foreach ($changes as $c) {
            $d = B::cents(is_array($c->after) ? ($c->after['deltaMrr'] ?? 0) : 0);
            if ($d > 0) {
                $expansion += $d;
            } else {
                $contraction -= $d;
            }
        }
        $firstPaid = PlatformInvoice::admin()->with('subscription.plan.prices')->where('kind', 'SUBSCRIPTION')->whereIn('status', self::PAID)->where('paidAt', '>=', $from)->where('paidAt', '<', $to)->get();
        $newMrr = 0;
        foreach ($firstPaid as $inv) {
            $earlier = PlatformInvoice::admin()->where('subscriptionId', $inv->subscriptionId)->whereIn('status', self::PAID)->where('paidAt', '<', $from)->count();
            if (! $earlier) {
                $newMrr += B::cents(B::monthlyValue($inv->subscription, $inv->subscription->plan));
            }
        }
        $canceled = Subscription::admin()->with('plan.prices')->where('canceledAt', '>=', $from)->where('canceledAt', '<', $to)->where('isComplimentary', false)->get();
        $churned = 0;
        foreach ($canceled as $s) {
            $churned += B::cents(B::monthlyValue($s, $s->plan));
        }

        return ['newMrr' => self::reais($newMrr), 'expansion' => self::reais($expansion), 'contraction' => self::reais($contraction), 'churned' => self::reais($churned), 'canceledCount' => $canceled->count()];
    }

    /** Grava (ou recalcula) o snapshot do dia `date` (YYYY-MM-DD, padrão hoje em America/Sao_Paulo). */
    public function snapshot(?string $date = null): PlatformMetricSnapshot
    {
        $day = $date ?? B::todaySP();
        $from = Carbon::parse("{$day}T03:00:00Z")->utc();
        $to = self::ms($from->getTimestampMs() + self::DAY);
        $paying = $this->paying();
        $counts = Tenant::admin()->whereNull('deletedAt')->groupBy('status')->get(['status', Database::raw('count(*) as n')])->pluck('n', 'status');
        $c = static fn (string $s) => (int) ($counts[$s] ?? 0);
        $mv = $this->movements($from, $to);
        $rec = $this->received($from, $to);
        $overdue = PlatformInvoice::admin()->where('status', 'OVERDUE')->sum('value');
        $byPlan = [];
        foreach ($paying as $p) {
            $byPlan[$p['planCode']] ??= ['mrr' => 0, 'received' => 0, 'count' => 0];
            $byPlan[$p['planCode']]['mrr'] = self::reais(B::cents($byPlan[$p['planCode']]['mrr']) + B::cents($p['monthly']));
            $byPlan[$p['planCode']]['count']++;
        }
        foreach ($rec['byPlan'] as $code => $v) {
            $byPlan[$code] ??= ['mrr' => 0, 'received' => 0, 'count' => 0];
            $byPlan[$code]['received'] = $v;
        }
        $data = [
            'mrr' => Money::fromCents(self::totalCents($paying)),
            'payingTenants' => count(array_unique(array_column($paying, 'tenantId'))),
            'trialTenants' => $c('TRIAL'),
            'pastDueTenants' => $c('PAST_DUE'),
            'suspendedTenants' => $c('SUSPENDED'),
            'canceledInDay' => Tenant::admin()->where('canceledAt', '>=', $from)->where('canceledAt', '<', $to)->count(),
            'newTenants' => Tenant::admin()->where('createdAt', '>=', $from)->where('createdAt', '<', $to)->count(),
            'newMrr' => B::fixed2($mv['newMrr']),
            'expansionMrr' => B::fixed2($mv['expansion']),
            'contractionMrr' => B::fixed2($mv['contraction']),
            'churnedMrr' => B::fixed2($mv['churned']),
            'receivedValue' => B::fixed2($rec['total']),
            'overdueValue' => B::fixed2(Js::number($overdue ?? 0)),
            'byPlan' => Js::obj($byPlan),
        ];
        $key = B::dateOf($day);

        return PlatformMetricSnapshot::upsertOne(['date' => $key], $data, $data, 'admin');
    }

    public function ensureToday(): PlatformMetricSnapshot
    {
        return PlatformMetricSnapshot::admin()->where('date', B::dateOf(B::todaySP()))->first() ?? $this->snapshot();
    }

    /** Série mensal a partir dos snapshots (último do mês para MRR; soma dos movimentos). @return list<array<string, mixed>> */
    public function series(string $fromYm, string $toYm): array
    {
        $this->ensureToday();
        $snaps = PlatformMetricSnapshot::admin()->where('date', '>=', self::monthStart($fromYm))->where('date', '<', self::monthStart(self::nextMonth($toYm)))->orderBy('date')->get();
        $out = [];
        for ($ym = $fromYm; strcmp($ym, $toYm) <= 0; $ym = self::nextMonth($ym)) {
            $ms = $snaps->filter(static fn ($s) => self::monthOf($s->date) === $ym)->values();
            $last = $ms->last();
            $sum = static fn (string $k) => self::reais((int) $ms->sum(static fn ($s) => B::cents($s->{$k})));
            $byPlan = [];
            foreach ($ms as $s) {
                foreach (is_array($s->byPlan) ? $s->byPlan : [] as $code => $v) {
                    $byPlan[$code] ??= ['mrr' => 0, 'received' => 0, 'count' => 0];
                    $byPlan[$code]['received'] = self::reais(B::cents($byPlan[$code]['received']) + B::cents($v['received'] ?? 0));
                    if ($s === $last) {
                        $byPlan[$code]['mrr'] = $v['mrr'];
                        $byPlan[$code]['count'] = $v['count'];
                    }
                }
            }
            $out[] = [
                'month' => $ym,
                'mrr' => $last ? (float) Js::number($last->mrr) : 0,
                'payingTenants' => $last?->payingTenants ?? 0,
                'newMrr' => $sum('newMrr'),
                'expansionMrr' => $sum('expansionMrr'),
                'contractionMrr' => $sum('contractionMrr'),
                'churnedMrr' => $sum('churnedMrr'),
                'received' => $sum('receivedValue'),
                'overdue' => $last ? (float) Js::number($last->overdueValue) : 0,
                'created' => (int) $ms->sum('newTenants'),
                'canceled' => (int) $ms->sum('canceledInDay'),
                'byPlan' => Js::obj($byPlan),
            ];
        }

        return $out;
    }

    /** GET /superadmin/billing/metrics. */
    public function billingMetrics(?string $from = null, ?string $to = null): array
    {
        $re = '/^\d{4}-\d{2}$/D';
        $toYm = Js::truthy($to) && preg_match($re, $to) ? $to : substr(B::todaySP(), 0, 7);
        $fromYm = Js::truthy($from) && preg_match($re, $from) ? $from : self::monthOf(self::monthStart($toYm)->subMonthsNoOverflow(11));
        if (strcmp($fromYm, $toYm) > 0) {
            $fromYm = $toYm;
        }
        $paying = $this->paying();
        $mrrCents = self::totalCents($paying);
        $mrr = self::reais($mrrCents);
        $comp = $this->complimentary();
        $now = Js::now();
        $d30 = self::ms($now - 30 * self::DAY);
        $tomorrow = self::ms($now + self::DAY);
        $mv30 = $this->movements($d30, self::ms($now));
        $snap30 = PlatformMetricSnapshot::admin()->where('date', '<=', $d30)->orderBy('date', 'desc')->first();
        $mrr30 = $snap30 ? (float) Js::number($snap30->mrr) : $mrr;
        $paying30 = $snap30?->payingTenants ?? count($paying);
        $rec = $this->received(self::monthStart(substr(B::todaySP(), 0, 7)), $tomorrow);
        $od = $this->overdueInPeriod($d30, $tomorrow);
        $overdueAll = PlatformInvoice::admin()->where('status', 'OVERDUE')->sum('value');
        $tenantsPaying = count(array_unique(array_column($paying, 'tenantId')));

        return [
            'current' => [
                'mrr' => B::money2($mrr),
                'arr' => Money::fromCents($mrrCents * 12),
                'arpa' => B::money2($tenantsPaying ? $mrr / $tenantsPaying : 0),
                'payingTenants' => $tenantsPaying,
                'complimentaryCount' => $comp['count'],
                'complimentaryValue' => B::money2($comp['value']),
                'churnLogosPct' => $paying30 + $mv30['canceledCount'] > 0 ? B::round2(($mv30['canceledCount'] / max(1, $paying30)) * 100) : 0,
                'churnRevenuePct' => $mrr30 > 0 ? B::round2((($mv30['churned'] + $mv30['contraction']) / $mrr30) * 100) : 0,
                'delinquencyPct' => $od['pct'],
                'overdueValue' => B::money2($overdueAll ?? 0),
                'receivedValue' => B::money2($rec['total']),
            ],
            'series' => $this->series($fromYm, $toYm),
        ];
    }
}
