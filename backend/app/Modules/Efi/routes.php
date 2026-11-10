<?php

use App\Modules\Efi\EfiAccountController as A;
use App\Modules\Efi\EfiWebhooksController as W;
use Illuminate\Support\Facades\Route;

Route::get('financial/efi/{accountId}/certificate', [A::class, 'certificate']);
Route::post('financial/efi/{accountId}/certificate', [A::class, 'upload']);
Route::post('financial/efi/{accountId}/certificate/test', [A::class, 'test']);
Route::delete('financial/efi/{accountId}/certificate', [A::class, 'remove']);
Route::get('financial/efi/{accountId}/balance', [A::class, 'balance']);
Route::get('financial/efi/{accountId}/statement', [A::class, 'statement']);
Route::post('financial/efi/{accountId}/statement/sync', [A::class, 'sync']);
Route::get('financial/efi/{accountId}/statement/export', [A::class, 'export']);
Route::get('financial/efi/{accountId}/statement/{lineId}', [A::class, 'line']);
Route::get('financial/efi/{accountId}/statement/{lineId}/receipt', [A::class, 'receipt']);

Route::post('webhooks/efi/tenant/{tenantId}/{token}', [W::class, 'tenant']);
