<?php

use App\Modules\Email\EmailAdminController as A;
use App\Modules\Email\EmailMeController as M;
use App\Modules\Email\EmailPublicController as P;
use Illuminate\Support\Facades\Route;

Route::get('email/unsubscribe', [P::class, 'unsubscribeForm']);
Route::post('email/unsubscribe', [P::class, 'unsubscribe']);
Route::post('webhooks/hostinger-mail', [P::class, 'webhook']);

Route::get('me/email-status', [M::class, 'status']);
Route::post('me/email-status/release', [M::class, 'release']);

Route::prefix('superadmin/email')->group(function () {
    Route::get('', [A::class, 'overview']);
    Route::put('api', [A::class, 'saveApi']);
    Route::delete('api', [A::class, 'disconnect']);
    Route::post('api/webhook', [A::class, 'webhook']);
    Route::post('api/test', [A::class, 'test']);
    Route::post('inbox/sync', [A::class, 'syncInbox']);
    Route::get('suppressions', [A::class, 'suppressions']);
    Route::post('suppressions', [A::class, 'block']);
    Route::delete('suppressions/{id}', [A::class, 'release']);
    Route::put('reach', [A::class, 'saveReach']);
    Route::delete('reach', [A::class, 'disconnectReach']);
    Route::post('reach/sync', [A::class, 'syncReach']);
});
