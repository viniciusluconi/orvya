<?php

namespace App\Core\Services;

use App\Core\Errors\Errors;
use App\Models\Subscription;

final class FeatureAccess
{
    public const PLAN_MODULES = [
        'lawsuitSearch',
        'publications',
        'customerPortal',
        'reports',
        'workflows',
        'calculations',
        'rgpsCalculations',
        'documents',
        'billing',
        'financial',
        'odsign',
        'aiCredits',
        'aiAnalysisOpenAi',
        'aiAnalysis',
    ];

    /** Ausência de marcação inclui a função em planos novos e existentes. */
    public static function forPlan(array $features): array
    {
        $modules = [];
        foreach (self::PLAN_MODULES as $key) {
            $modules[$key] = ($features[$key] ?? true) !== false;
        }

        return $modules;
    }

    public static function enabled(string $key, ?string $tenantId): bool
    {
        $features = $tenantId ? Subscription::admin()->with('plan:id,features')->where('tenantId', $tenantId)->first()?->plan?->features : [];

        return (((array) $features)[$key] ?? true) !== false;
    }

    public static function require(string $key, string $tenantId): void
    {
        if (! self::enabled($key, $tenantId)) {
            throw Errors::forbidden('Esta função não está incluída no plano do escritório.', 'FEATURE_DISABLED');
        }
    }
}
