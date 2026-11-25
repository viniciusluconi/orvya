<?php

namespace App\Core\Services;

use App\Core\Support\Js;
use App\Models\FeatureFlag;
use App\Models\Subscription;

/**
 * Módulo ligado para um escritório: a mesma regra em /auth/me, nas APIs dos módulos e no Super Admin.
 *
 * 1. A exceção do escritório (Super Admin › Funcionalidades) decide quando existe.
 * 2. Sem exceção, o módulo precisa estar ligado na chave global (sem chave cadastrada, ligado) e não pode ter sido
 *    tirado do plano do escritório (Super Admin › Planos › Funções grava `Plan.features[chave] = false`).
 *
 * O plano só tira módulos: não liga o que está desligado para todos. Sem marcação no plano, o módulo fica incluído.
 * Os direitos do próprio plano (financeiro, cálculos, documentos) seguem `Plan.features` direto, fora daqui.
 */
final class FeatureAccess
{
    /** Módulos que o plano pode tirar (os demais seguem só a chave global e as exceções). */
    public const PLAN_MODULES = ['lawsuitSearch', 'publications', 'kanban', 'workflows', 'odsign', 'aiAnalysis'];

    public static function enabled(string $key, ?string $tenantId): bool
    {
        return self::resolve($key, FeatureFlag::admin()->find($key), $tenantId, $tenantId ? self::planFeatures($tenantId) : []);
    }

    /** @param array<string, mixed> $planFeatures marcações do plano do escritório */
    public static function resolve(string $key, ?FeatureFlag $flag, ?string $tenantId, array $planFeatures): bool
    {
        $overrides = is_array($flag?->tenantOverrides) ? $flag->tenantOverrides : [];
        if ($tenantId !== null && array_key_exists($tenantId, $overrides)) {
            return Js::truthy($overrides[$tenantId]);
        }
        if ($flag && ! $flag->enabledGlobal) {
            return false;
        }

        return ! self::excludedByPlan($key, $planFeatures);
    }

    /** @param array<string, mixed> $planFeatures */
    public static function excludedByPlan(string $key, array $planFeatures): bool
    {
        return in_array($key, self::PLAN_MODULES, true) && array_key_exists($key, $planFeatures) && $planFeatures[$key] === false;
    }

    /** @return array<string, mixed> */
    public static function planFeatures(string $tenantId): array
    {
        return (array) (Subscription::admin()->with('plan:id,features')->where('tenantId', $tenantId)->first()?->plan?->features ?? []);
    }
}
