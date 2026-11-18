<?php

use App\Modules\Marketing\AcquisitionAdminController as A;
use App\Modules\Marketing\ConversionsFileController as F;
use App\Modules\Marketing\SiteHitsController as H;
use Illuminate\Support\Facades\Route;

// Visitas e cliques do site, somados por dia (navigator.sendBeacon, sem cookie).
Route::post('public/hits', [H::class, 'hit']);

// Importação programada de conversões offline (Google Ads e Microsoft Ads): HTTPS com usuário e senha próprios.
Route::get('marketing/conversions/{file}', [F::class, 'file'])->where('file', 'google-ads\.csv|microsoft-ads\.csv');

Route::prefix('superadmin')->group(function () {
    Route::get('acquisition', [A::class, 'report']);
    Route::get('acquisition/export', [A::class, 'export']);
    Route::get('acquisition/spend', [A::class, 'spend']);
    Route::put('acquisition/spend', [A::class, 'saveSpend']);
    Route::get('tenants/{id}/attribution', [A::class, 'tenant']);
    Route::get('acquisition/conversions', [A::class, 'conversions']);
    Route::get('integrations/ads-conversions', [A::class, 'conversionSettings']);
    Route::put('integrations/ads-conversions', [A::class, 'saveConversionSettings']);
});
