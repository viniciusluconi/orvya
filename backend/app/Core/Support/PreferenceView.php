<?php

namespace App\Core\Support;

use App\Models\UserPreference;
use stdClass;

/** Projeção pública: as preferências são da pessoa, mas as dicas e o onboarding são do escritório. */
final class PreferenceView
{
    public static function forContext(UserPreference $preferences, ?string $tenantId, bool $allowIcal): array
    {
        $view = $preferences->toArray();
        $prefix = "v2:$tenantId:";
        $view['helpTipsSeen'] = $tenantId === null ? [] : array_values(array_filter($preferences->helpTipsSeen, static fn ($tip) => str_starts_with($tip, $prefix)));
        $root = $preferences->onboardingState;
        $state = $tenantId !== null && is_array($root) && is_array($root['v2'] ?? null) ? $root['v2'][$tenantId] ?? null : null;
        $view['onboardingState'] = $state === null ? new stdClass : ['v2' => [$tenantId => $state]];
        if (! $allowIcal) {
            unset($view['icalToken']);
        }

        return $view;
    }
}
