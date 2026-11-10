<?php

use App\Modules\Calculations\CalculationIndicesController as I;
use App\Modules\Calculations\CalculationsController as C;
use Illuminate\Support\Facades\Route;

Route::get('calculations', [C::class, 'list']);
Route::get('calculations/indices', [C::class, 'indices']);
Route::post('calculations/compute', [C::class, 'compute']);
Route::post('calculations/pdf', [C::class, 'previewPdf']);
Route::post('calculations', [C::class, 'create']);
Route::get('calculations/{id}', [C::class, 'get']);
Route::put('calculations/{id}', [C::class, 'update']);
Route::delete('calculations/{id}', [C::class, 'remove']);
Route::post('calculations/{id}/run', [C::class, 'run']);
Route::post('calculations/{id}/duplicate', [C::class, 'duplicate']);
Route::get('calculations/{id}/pdf', [C::class, 'pdf']);
Route::post('calculations/{id}/save-pdf', [C::class, 'save']);

Route::get('superadmin/calculation-indices/availability', [I::class, 'availability']);
Route::get('superadmin/calculation-indices', [I::class, 'list']);
Route::get('superadmin/calculation-indices/jobs', [I::class, 'history']);
Route::post('superadmin/calculation-indices/sync', [I::class, 'sync']);
Route::post('superadmin/calculation-indices/{code}/sync', [I::class, 'syncOne']);
Route::post('superadmin/calculation-indices/IPC_FIPE/values', [I::class, 'manual']);
