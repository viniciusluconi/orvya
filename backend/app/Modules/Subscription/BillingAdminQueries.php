<?php

namespace App\Modules\Subscription;

use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Support\Js;
use App\Core\Support\Pagination;
use App\Models\Plan;
use App\Models\Subscription;
use App\Models\Tenant;
use App\Models\WebhookEvent;
use App\Modules\Asaas\AsaasService;
use App\Modules\Subscription\BillingUtil as B;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Carbon;
use Throwable;

/** Listagens de assinaturas e eventos de webhook do Super Admin. */
class BillingAdminQueries
{
    /** @param array<string, string> $q @return list<string>|null */
    private static function list(?string $v): ?array
    {
        if (! Js::truthy($v)) {
            return null;
        }

        return array_values(array_filter(explode(',', $v), static fn ($x) => $x !== ''));
    }

    /** @param array<string, string> $q */
    private function subsWhere(Builder $w, array $q): Builder
    {
        $term = isset($q['q']) ? Js::trim($q['q']) : '';
        $w->whereHas('tenant', static function ($t) use ($term) {
            $t->whereNull('deletedAt');
            if (mb_strlen($term) >= 2) {
                $t->where(static fn ($o) => $o->whereRaw(Db::textLike('name'), ['%'.Db::likeEscape($term).'%'])
                    ->orWhere('slug', 'like', '%'.Db::likeEscape(mb_strtolower($term)).'%'));
            }
        });
        $status = self::list($q['status'] ?? null);
        if ($status !== null) {
            $w->whereIn('status', $status);
        }
        $plan = self::list($q['plan'] ?? null);
        if ($plan !== null) {
            $w->whereHas('plan', static fn ($p) => $p->whereIn('code', $plan));
        }
        if (isset(B::CYCLE_LABEL[$q['cycle'] ?? ''])) {
            $w->where('cycle', $q['cycle']);
        }
        $billingType = self::list($q['billingType'] ?? null);
        if ($billingType !== null) {
            $w->whereIn('billingType', $billingType);
        }
        if (($q['scheduled'] ?? null) === '1') {
            $w->where(static fn ($o) => $o->whereNotNull('pendingPlanId')->orWhereNotNull('pendingCycle')->orWhereNotNull('cancelAt'));
        }
        if (($q['complimentary'] ?? null) === '1') {
            $w->where('isComplimentary', true);
        }
        if (($q['complimentary'] ?? null) === '0') {
            $w->where('isComplimentary', false);
        }

        return $w;
    }

    /** @param array<string, string> $q */
    public function subscriptions(array $q): array
    {
        ['page' => $page, 'pageSize' => $pageSize, 'skip' => $skip, 'take' => $take] = Pagination::adminPaging($q);
        $sort = Pagination::parseSort($q['sort'] ?? null, ['createdAt', 'status', 'currentPeriodEnd'], ['createdAt' => 'desc']);
        $rows = $this->subsWhere(Subscription::admin()->with(['tenant:id,name', 'plan.prices']), $q);
        foreach ($sort as $column => $direction) {
            $rows->orderBy($column, $direction);
        }
        $rows = $rows->offset($skip)->limit($take)->get();
        $total = $this->subsWhere(Subscription::admin(), $q)->count();
        $pend = Plan::admin()->whereIn('id', $rows->pluck('pendingPlanId')->filter()->values()->all())->get(['id', 'code', 'name']);

        return ['data' => $rows->map(fn (Subscription $s) => $this->subRow($s, $pend))->values()->all(), 'page' => $page, 'pageSize' => $pageSize, 'total' => $total];
    }

    /** @param iterable<Plan> $pend @return array<string, mixed> */
    public function subRow(Subscription $s, iterable $pend): array
    {
        $pending = null;
        foreach ($pend as $p) {
            if ($p->id === $s->pendingPlanId) {
                $pending = ['id' => $p->id, 'code' => $p->code, 'name' => $p->name];
                break;
            }
        }

        return [
            'id' => $s->id,
            'tenant' => $s->tenant ? ['id' => $s->tenant->id, 'name' => $s->tenant->name] : null,
            'plan' => ['code' => $s->plan->code, 'name' => $s->plan->name],
            'cycle' => $s->cycle,
            'value' => B::money2(B::subscriptionValue($s, $s->plan)),
            'monthlyValue' => B::money2(B::monthlyValue($s, $s->plan)),
            'customPrice' => B::money2($s->customPrice),
            'isComplimentary' => $s->isComplimentary,
            'status' => $s->status,
            'billingType' => $s->billingType,
            'currentPeriodStart' => $s->currentPeriodStart,
            'currentPeriodEnd' => $s->currentPeriodEnd,
            'pendingPlan' => $pending,
            'pendingCycle' => $s->pendingCycle,
            'pendingChangeAt' => $s->pendingChangeAt ? SubscriptionRows::effectiveOn($s->pendingChangeAt) : null,
            'cancelAt' => $s->cancelAt,
            'asaasSubscriptionId' => $s->asaasSubscriptionId,
            'asaasStatus' => $s->asaasStatus,
            'dunningStage' => $s->dunningStage,
        ];
    }

    /** @param array<string, string> $q */
    public function subscriptionsCsv(array $q): string
    {
        $rows = $this->subsWhere(Subscription::admin()->with(['tenant:id,name', 'plan.prices']), $q)->orderBy('createdAt', 'desc')->get();
        if ($rows->count() > 100000) {
            throw Errors::rule('EXPORT_TOO_LARGE', 'Refine os filtros (máx. 100.000 linhas).');
        }

        return InvoicesAdminService::toCsv(
            ['Escritório', 'Plano', 'Ciclo', 'Valor', 'Cortesia', 'Status', 'Forma', 'Início', 'Fim', 'ID no provedor'],
            $rows->map(static fn (Subscription $s) => [
                $s->tenant?->name, $s->plan->name, $s->cycle === 'YEARLY' ? 'Anual' : 'Mensal', InvoicesAdminService::brNum(B::subscriptionValue($s, $s->plan)), $s->isComplimentary ? 'Sim' : 'Não',
                Schemas::SUBSCRIPTION_STATUS_LABEL[$s->status] ?? $s->status, InvoicesAdminService::billingTypeLabel($s->billingType), InvoicesAdminService::brDate($s->currentPeriodStart), InvoicesAdminService::brDate($s->currentPeriodEnd), $s->asaasSubscriptionId ?? '',
            ])->values()->all(),
        );
    }

    /** Filtros comuns à lista de notificações e ao reprocessamento em massa. @param array<string, string> $q */
    public function eventsWhere(Builder $w, array $q): Builder
    {
        foreach (['scope', 'tenantId', 'provider', 'paymentRef'] as $key) {
            if (Js::truthy($q[$key] ?? null)) {
                $w->where($key, $q[$key]);
            }
        }
        if (Js::truthy($q['eventType'] ?? null)) {
            $w->whereIn('eventType', explode(',', $q['eventType']));
        }
        if (Js::truthy($q['status'] ?? null)) {
            $w->whereIn('status', explode(',', $q['status']));
        }
        $day = static fn (?string $v) => $v !== null && preg_match('/^\d{4}-\d{2}-\d{2}$/D', $v) ? Carbon::parse("{$v}T00:00:00-03:00")->utc() : null;
        $from = $day($q['from'] ?? null);
        $to = $day($q['to'] ?? null);
        if ($from) {
            $w->where('receivedAt', '>=', $from);
        }
        if ($to) {
            $w->where('receivedAt', '<', Carbon::createFromTimestampMs($to->getTimestampMs() + 86400000)->utc());
        }

        return $w;
    }

    /** @param array<string, string> $q */
    public function events(array $q): array
    {
        ['page' => $page, 'pageSize' => $pageSize, 'skip' => $skip, 'take' => $take] = Pagination::adminPaging($q);
        $rows = $this->eventsWhere(WebhookEvent::admin(), $q)->orderBy('receivedAt', 'desc')->offset($skip)->limit($take)->get();
        $total = $this->eventsWhere(WebhookEvent::admin(), $q)->count();
        $tenants = Tenant::admin()->whereIn('id', $rows->pluck('tenantId')->filter()->values()->all())->get(['id', 'name'])->keyBy('id');

        return [
            'data' => $rows->map(static function (WebhookEvent $r) use ($tenants) {
                $row = $r->attributesToArray();
                unset($row['payload']);
                $t = $tenants[$r->tenantId] ?? null;

                return $row + ['tenant' => $t ? ['id' => $t->id, 'name' => $t->name] : null];
            })->values()->all(),
            'page' => $page, 'pageSize' => $pageSize, 'total' => $total,
        ];
    }

    public function event(string $id): array
    {
        $e = WebhookEvent::admin()->find($id);
        if (! $e) {
            throw Errors::notFound('Evento não encontrado.');
        }
        $tenant = Js::truthy($e->tenantId) ? Tenant::admin()->where('id', $e->tenantId)->first(['id', 'name']) : null;

        return $e->attributesToArray() + ['tenant' => $tenant ? ['id' => $tenant->id, 'name' => $tenant->name] : null];
    }

    public function webhookStatus(): array
    {
        $asaas = app(AsaasService::class);
        $cfg = $asaas->platformConfig();
        $last = WebhookEvent::admin()->where('scope', 'PLATFORM')->orderBy('receivedAt', 'desc')->first(['receivedAt']);
        $failed24h = WebhookEvent::admin()->where('status', 'FAILED')->where('receivedAt', '>=', Carbon::createFromTimestampMs(Js::now() - 86400000)->utc())->count();
        $enabled = null;
        $interrupted = null;
        $mode = $cfg['mode'];
        if ($mode !== 'SIMULATED' && $mode !== 'DISCONNECTED') {
            try {
                foreach (B::arrList($asaas->platform()->listWebhooks()) as $h) {
                    if (($h['id'] ?? null) === ($cfg['webhookId'] ?? null) || ($h['name'] ?? null) === 'Orvya Plataforma') {
                        $enabled = $h['enabled'] ?? false;
                        $interrupted = $h['interrupted'] ?? null;
                        break;
                    }
                }
                $enabled ??= false;
            } catch (Throwable) {
                // Agente/Asaas indisponível.
            }
        } elseif ($mode === 'SIMULATED') {
            $enabled = true;
            $interrupted = false;
        }

        return ['mode' => $mode, 'webhookId' => $cfg['webhookId'] ?? null, 'tokenConfigured' => $cfg['tokenConfigured'] ?? null, 'enabled' => $enabled, 'interrupted' => $interrupted, 'lastEventAt' => $last?->receivedAt, 'failed24h' => $failed24h];
    }
}
