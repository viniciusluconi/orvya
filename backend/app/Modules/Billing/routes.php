<?php

use App\Modules\Billing\BillingSummaryController;
use App\Modules\Billing\ExpensesController as E;
use App\Modules\Billing\HonorariesController as H;
use Illuminate\Support\Facades\Route;

Route::get('honoraries', [H::class, 'list']);
Route::get('honoraries/{id}', [H::class, 'get']);
Route::post('honoraries', [H::class, 'create']);
Route::put('honoraries/{id}', [H::class, 'update']);
Route::delete('honoraries/{id}', [H::class, 'remove']);

Route::get('expenses', [E::class, 'list']);
Route::get('expenses/{id}', [E::class, 'get']);
Route::post('expenses', [E::class, 'create']);
Route::put('expenses/{id}', [E::class, 'update']);
Route::delete('expenses/{id}', [E::class, 'remove']);
Route::post('expenses/{id}/attachments', [E::class, 'addAttachments']);
Route::get('expenses/{id}/attachments/{index}', [E::class, 'download']);
Route::delete('expenses/{id}/attachments/{index}', [E::class, 'removeAttachment']);

Route::get('billing/summary', [BillingSummaryController::class, 'summary']);
