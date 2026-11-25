<?php

namespace App\Modules\AiAnalysis;

use App\Models\AiAnalysis;
use App\Models\Tenant;
use App\Modules\Support\Assistant\AssistantUsage;
use Illuminate\Support\Carbon;

/**
 * Uso e custo da análise com IA: o custo de cada análise fica na própria linha (tokens da resposta da API e a tabela de
 * preços do assistente, {@see AssistantUsage::PRICES}), o gasto do dia para os tetos e os números do painel.
 */
final class AiAnalysisUsage
{
    /** Fuso do "dia" dos tetos diários. */
    public const TZ = AssistantUsage::TZ;

    public static function startOfToday(): Carbon
    {
        return Carbon::now(self::TZ)->startOfDay()->utc();
    }

    /**
     * Custo estimado de uma chamada, em dólar.
     *
     * @param  array{input?: int, output?: int, cacheRead?: int, cacheWrite?: int}  $usage
     */
    public static function cost(string $model, array $usage): float
    {
        return AssistantUsage::cost($model, $usage);
    }

    /** Gasto estimado de hoje de todos os escritórios (fuso de Brasília). */
    public function spentToday(): float
    {
        return round((float) AiAnalysis::admin()->where('createdAt', '>=', self::startOfToday())->sum('costUsd'), 6);
    }

    /** Gasto estimado de hoje de um escritório. */
    public function officeSpentToday(string $tenantId): float
    {
        return round((float) AiAnalysis::admin()->where('tenantId', $tenantId)->where('createdAt', '>=', self::startOfToday())->sum('costUsd'), 6);
    }

    /**
     * Números do painel nos últimos $days dias: análises, falhas, custo por tarefa e por modelo, avaliações e os
     * escritórios que mais gastaram.
     *
     * @return array<string, mixed>
     */
    public function stats(int $days = 30): array
    {
        $since = Carbon::now()->subDays($days);
        $rows = AiAnalysis::admin()->where('createdAt', '>=', $since);
        $byKind = (clone $rows)->selectRaw('"kind", count(*) as n, sum("costUsd") as cost, sum(case when "status" = \'FAILED\' then 1 else 0 end) as failed, sum(case when "feedback" = \'UP\' then 1 else 0 end) as up, sum(case when "feedback" = \'DOWN\' then 1 else 0 end) as down')
            ->groupBy('kind')->get()->keyBy('kind');
        $tasks = [];
        foreach (AiAnalysisSettings::TASKS as $kind => $def) {
            $r = $byKind->get($kind);
            $tasks[] = [
                'kind' => $kind,
                'label' => $def['label'],
                'count' => (int) ($r->n ?? 0),
                'failed' => (int) ($r->failed ?? 0),
                'cost' => round((float) ($r->cost ?? 0), 4),
                'up' => (int) ($r->up ?? 0),
                'down' => (int) ($r->down ?? 0),
            ];
        }
        $byModel = (clone $rows)->selectRaw('"model", count(*) as n, sum("costUsd") as cost')->groupBy('model')->orderByDesc('cost')->get()
            ->map(static fn ($r) => ['model' => (string) $r->model, 'count' => (int) $r->n, 'cost' => round((float) $r->cost, 4)])->all();
        $top = (clone $rows)->selectRaw('"tenantId", count(*) as n, sum("costUsd") as cost')->groupBy('tenantId')->orderByDesc('cost')->limit(10)->get();
        $names = Tenant::admin()->whereIn('id', $top->pluck('tenantId')->all())->pluck('name', 'id')->all();
        $count = (clone $rows)->count();
        $cost = round((float) (clone $rows)->sum('costUsd'), 4);

        return [
            'days' => $days,
            'today' => $this->spentToday(),
            'count' => $count,
            'failed' => (clone $rows)->where('status', 'FAILED')->count(),
            'cost' => $cost,
            'costPerAnalysis' => $count > 0 ? round($cost / $count, 4) : null,
            'tasks' => $tasks,
            'models' => $byModel,
            'offices' => $top->map(static fn ($r) => ['tenantId' => (string) $r->tenantId, 'name' => $names[$r->tenantId] ?? 'Escritório excluído', 'count' => (int) $r->n, 'cost' => round((float) $r->cost, 4)])->all(),
            'pricesCheckedAt' => AssistantUsage::PRICES_CHECKED_AT,
        ];
    }
}
