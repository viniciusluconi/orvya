<?php

use App\Modules\Monitors\MonitorsController as C;
use Illuminate\Support\Facades\Route;

Route::get('lawsuit-monitors', [C::class, 'list']);
Route::get('lawsuit-monitors/quota', [C::class, 'quota']);
Route::get('lawsuit-monitors/credits', [C::class, 'quota']);
Route::post('lawsuit-monitors', [C::class, 'create']);
Route::get('lawsuit-monitors/welcome-oab', [C::class, 'welcomeStatus']);
Route::post('lawsuit-monitors/welcome-oab', [C::class, 'welcomeOab']);
// Antes de `DELETE lawsuit-monitors/{id}`, que também casaria com este caminho.
Route::delete('lawsuit-monitors/welcome-oab', [C::class, 'declineWelcomeOab']);
// `lawsuit-monitors/catalog` é do módulo SearchApi, carregado depois deste.
Route::get('lawsuit-monitors/{id}', [C::class, 'detail'])->where('id', '(?!catalog$)[^/]+');
Route::post('lawsuit-monitors/{id}/pause', [C::class, 'pause']);
Route::post('lawsuit-monitors/{id}/resume', [C::class, 'resume']);
Route::post('lawsuit-monitors/{id}/retry', [C::class, 'retry']);
Route::post('lawsuit-monitors/{id}/retry-auto-import', [C::class, 'retryAutoImports']);
Route::post('lawsuit-monitors/{id}/import-batch', [C::class, 'importBatch']);
Route::post('lawsuit-monitors/{id}/import', [C::class, 'import']);
Route::delete('lawsuit-monitors/{id}', [C::class, 'remove']);
