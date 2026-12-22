<?php

use App\Modules\SearchApi\CourtStatusController;
use App\Modules\SearchApi\SearchApiController as C;
use App\Modules\SearchApi\SearchCatalogController;
use App\Modules\SearchApi\StatusController;
use Illuminate\Support\Facades\Route;

Route::get('superadmin/api-buscas/availability', [C::class, 'availability']);
Route::get('superadmin/api-buscas', [C::class, 'overview']);
Route::get('superadmin/api-buscas/board', [C::class, 'board']);
Route::get('superadmin/api-buscas/egress', [C::class, 'egress']);
Route::get('public/status', [StatusController::class, 'status']);
Route::get('court-status', [CourtStatusController::class, 'status']);
Route::get('court-status/coverage', [CourtStatusController::class, 'coverage']);
Route::get('superadmin/api-buscas/jobs/{id}', [C::class, 'jobStatus']);
Route::get('superadmin/api-buscas/coverage', [C::class, 'coverage']);
Route::get('superadmin/api-buscas/credentials', [C::class, 'credentials']);
Route::get('superadmin/api-buscas/captcha', [C::class, 'captcha']);
Route::get('superadmin/api-buscas/captcha/solves', [C::class, 'solves']);
Route::put('superadmin/api-buscas/captcha', [C::class, 'saveCaptcha']);
Route::post('superadmin/api-buscas/captcha/test', [C::class, 'testCaptcha']);
Route::delete('superadmin/api-buscas/captcha', [C::class, 'clearCaptcha']);
Route::get('superadmin/api-buscas/trts', [C::class, 'trts']);
Route::put('superadmin/api-buscas/trts', [C::class, 'saveTrts']);
Route::get('superadmin/api-buscas/courts/{slug}', [C::class, 'detail']);
Route::get('superadmin/api-buscas/courts/{slug}/events', [C::class, 'events']);
Route::put('superadmin/api-buscas/courts/{slug}', [C::class, 'saveCourt']);
Route::post('superadmin/api-buscas/courts/{slug}/test', [C::class, 'testCourt']);
Route::put('superadmin/api-buscas/courts/{slug}/account', [C::class, 'account']);
Route::delete('superadmin/api-buscas/courts/{slug}/account', [C::class, 'deleteAccount']);
Route::post('superadmin/api-buscas/courts/{slug}/account/test', [C::class, 'testAccount']);
Route::get('superadmin/api-buscas/sources/{kind}', [C::class, 'source']);
Route::put('superadmin/api-buscas/sources/{kind}', [C::class, 'saveSource']);
Route::post('superadmin/api-buscas/sources/{kind}/test', [C::class, 'testSource']);
Route::post('superadmin/api-buscas/sources/{kind}/restart', [C::class, 'restart']);
Route::delete('superadmin/api-buscas/sources/{kind}', [C::class, 'removeSource']);
Route::post('superadmin/api-buscas/daily-list/run', [C::class, 'runDailyList']);
Route::get('lawsuit-monitors/catalog', [SearchCatalogController::class, 'catalog']);
