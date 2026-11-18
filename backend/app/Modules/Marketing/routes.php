<?php

use App\Modules\Marketing\AcquisitionAdminController as A;
use App\Modules\Marketing\SiteHitsController as H;
use Illuminate\Support\Facades\Route;

// Visitas e cliques do site, somados por dia (navigator.sendBeacon, sem cookie).
Route::post('public/hits', [H::class, 'hit']);

Route::prefix('superadmin')->group(function () {
    Route::get('acquisition', [A::class, 'report']);
    Route::get('acquisition/export', [A::class, 'export']);
    Route::get('acquisition/spend', [A::class, 'spend']);
    Route::put('acquisition/spend', [A::class, 'saveSpend']);
    Route::get('tenants/{id}/attribution', [A::class, 'tenant']);
});
