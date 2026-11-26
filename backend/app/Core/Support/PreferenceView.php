<?php

namespace App\Core\Support;

use App\Models\UserPreference;

/** Projeção pública das preferências: em impersonação, o token do feed (credencial permanente) fica de fora. */
final class PreferenceView
{
    public static function forContext(UserPreference $preferences, bool $allowIcal): array
    {
        $view = $preferences->toArray();
        if (! $allowIcal) {
            unset($view['icalToken']);
        }

        return $view;
    }
}
