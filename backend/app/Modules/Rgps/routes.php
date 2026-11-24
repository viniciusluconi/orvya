<?php

use App\Modules\Rgps\RgpsAdminController as A;
use App\Modules\Rgps\RgpsController as C;
use Illuminate\Support\Facades\Route;

// Cálculos previdenciários (RGPS) pela Fábrica de Cálculos e Meus cálculos (docs/modulos/calculos-previdenciarios.md).
Route::get('rgps/status', [C::class, 'status']);
Route::get('rgps/special-time', [C::class, 'specialTime']);
Route::get('rgps/tables/{table}', [C::class, 'table']);
Route::post('rgps/readings/{type}', [C::class, 'startReading']);
Route::get('rgps/readings/{id}', [C::class, 'reading']);
Route::post('rgps/pdf-split', [C::class, 'splitPdf']);

Route::get('saved-calculations', [C::class, 'library']);

Route::get('rgps-calculations', [C::class, 'list']);
Route::post('rgps-calculations', [C::class, 'create']);
Route::get('rgps-calculations/{id}', [C::class, 'get']);
Route::put('rgps-calculations/{id}', [C::class, 'update']);
Route::delete('rgps-calculations/{id}', [C::class, 'remove']);
Route::post('rgps-calculations/{id}/duplicate', [C::class, 'duplicate']);
Route::post('rgps-calculations/{id}/run', [C::class, 'run']);
Route::get('rgps-calculations/{id}/pdf/{part}', [C::class, 'pdf']);
Route::post('rgps-calculations/{id}/save-pdf/{part}', [C::class, 'savePdf']);

Route::prefix('superadmin')->group(function () {
    Route::get('integrations/fabrica-calculos', [A::class, 'view']);
    Route::put('integrations/fabrica-calculos', [A::class, 'save']);
    Route::delete('integrations/fabrica-calculos', [A::class, 'remove']);
    Route::put('integrations/fabrica-calculos/enabled', [A::class, 'enabled']);
    Route::post('integrations/fabrica-calculos/test', [A::class, 'test']);
});
