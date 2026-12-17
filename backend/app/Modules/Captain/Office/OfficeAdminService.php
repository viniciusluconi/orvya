<?php

namespace App\Modules\Captain\Office;

use App\Models\CaptainAccount;
use App\Models\CaptainUsage;
use App\Models\Subscription;
use App\Models\Tenant;
use Illuminate\Support\Carbon;

/**
 * Super Admin › Assistente: os créditos do mês por escritório (gastos contra os do plano ou o teto do escritório) e o
 * gasto por rota de modelo (respostas, tokens, custo real em dólares e em reais, e créditos cobrados). Desde
 * 10/12/2026 o Assistente para quando os créditos do mês acabam: não há resposta extra a cobrar.
 */
class OfficeAdminService
{
    public function __construct(private OfficePolicy $policy) {}

    /** @return array{0: Carbon, 1: Carbon} */
    private static function range(string $month): array
    {
        $start = OfficeAccountService::monthStart($month);

        return [$start, $start->copy()->setTimezone(OfficeAccountService::TZ)->addMonth()->startOfMonth()->utc()];
    }

    /** @return array<string, mixed> */
    public function offices(?string $month): array
    {
        $month ??= Carbon::now(OfficeAccountService::TZ)->format('Y-m');
        [$start, $end] = self::range($month);
        $byTenant = CaptainUsage::admin()->where('createdAt', '>=', $start)->where('createdAt', '<', $end)
            ->selectRaw('"tenantId", sum(credits) as c, sum("costUsd") as usd, count(*) filter (where status = \'OK\' and (route is null or route <> \'LIGHT\')) as n')
            ->groupBy('tenantId')->get()->keyBy('tenantId');
        $accounts = CaptainAccount::admin()->get(['id', 'tenantId', 'members', 'monthlyCreditLimit', 'updatedAt'])->keyBy('tenantId');
        $ids = array_values(array_unique([...$byTenant->keys()->all(), ...$accounts->keys()->all()]));
        $tenants = $ids !== [] ? Tenant::admin()->whereIn('id', $ids)->get(['id', 'name'])->keyBy('id') : collect();
        $plans = $ids !== [] ? Subscription::admin()->with('plan:id,name')->whereIn('tenantId', $ids)->get(['tenantId', 'planId'])->keyBy('tenantId') : collect();
        $usdBrl = $this->policy->credit()['usdBrl'];
        $rows = [];
        foreach ($ids as $id) {
            $acc = $accounts->get($id);
            $usage = $byTenant->get($id);
            $planCredits = $this->policy->forPlan($plans->get($id)?->planId)['credits'];
            $limit = $acc?->monthlyCreditLimit;
            $usd = round((float) ($usage->usd ?? 0), 6);
            $rows[] = [
                'tenantId' => $id,
                'name' => $tenants->get($id)?->name ?? 'Escritório removido',
                'plan' => $plans->get($id)?->plan?->name,
                'members' => $acc?->members,
                'monthlyCreditLimit' => $limit,
                'actions' => (int) ($usage->n ?? 0),
                'credits' => round((float) ($usage->c ?? 0), 3),
                'totalCredits' => $limit !== null ? min($planCredits, $limit) : $planCredits,
                'costUsd' => $usd,
                'costBrl' => round($usd * $usdBrl, 2),
            ];
        }
        usort($rows, static fn ($a, $b) => [$b['credits'], $a['name']] <=> [$a['credits'], $b['name']]);

        return ['month' => $month, 'usdBrl' => $usdBrl, 'offices' => $rows, 'routes' => $this->routes($start, $end, $usdBrl)];
    }

    /**
     * Gasto do mês por rota (todos os escritórios): respostas que deram certo, falhas, tokens, custo real e créditos.
     *
     * @return list<array<string, mixed>>
     */
    private function routes(Carbon $start, Carbon $end, float $usdBrl): array
    {
        $rows = CaptainUsage::admin()->where('createdAt', '>=', $start)->where('createdAt', '<', $end)
            ->selectRaw('coalesce(route, \'STANDARD\') as r, count(*) filter (where status = \'OK\') as ok, count(*) filter (where status = \'FAILED\') as failed,
                sum("inputTokens" + "cacheReadTokens" + "cacheWriteTokens") as tin, sum("outputTokens") as tout, sum("costUsd") as usd, sum(credits) as c')
            ->groupByRaw('coalesce(route, \'STANDARD\')')->get()->keyBy('r');
        $out = [];
        foreach (OfficePolicy::ROUTES as $name) {
            $code = OfficePolicy::ROUTE_CODE[$name];
            $r = $rows->get($code);
            $usd = round((float) ($r->usd ?? 0), 6);
            $out[] = [
                'route' => $name,
                'answers' => (int) ($r->ok ?? 0),
                'failed' => (int) ($r->failed ?? 0),
                'inputTokens' => (int) ($r->tin ?? 0),
                'outputTokens' => (int) ($r->tout ?? 0),
                'costUsd' => $usd,
                'costBrl' => round($usd * $usdBrl, 2),
                'credits' => round((float) ($r->c ?? 0), 3),
            ];
        }

        return $out;
    }
}
