<?php

use App\Modules\Plans\PlansAdminController as A;
use App\Modules\Plans\PlansController as C;
use Illuminate\Support\Facades\Route;

Route::get('plans', [C::class, 'list']);

Route::get('superadmin/plans', [A::class, 'list']);
Route::post('superadmin/plans', [A::class, 'create']);
Route::post('superadmin/plans/reorder', [A::class, 'reorder']);
Route::post('superadmin/plans/{id}/reprice-preview', [A::class, 'previewReprice']);
Route::get('superadmin/plans/{id}/reprices/{runId}', [A::class, 'repriceStatus']);
Route::post('superadmin/plans/{id}/reprices/{runId}/resume', [A::class, 'resumeReprice']);
Route::get('superadmin/plans/{id}', [A::class, 'get']);
Route::patch('superadmin/plans/{id}', [A::class, 'update']);
Route::post('superadmin/plans/{id}/duplicate', [A::class, 'duplicate']);
Route::post('superadmin/plans/{id}/archive', [A::class, 'archive']);
Route::delete('superadmin/plans/{id}', [A::class, 'remove']);
