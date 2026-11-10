<?php

use App\Modules\Financial\FinancialBillsController as B;
use App\Modules\Financial\FinancialEntriesController as E;
use App\Modules\Financial\FinancialSettingsController as S;
use Illuminate\Support\Facades\Route;

Route::get('financial/accounts', [S::class, 'accounts']);
Route::get('financial/accounts/{id}', [S::class, 'account']);
Route::post('financial/accounts', [S::class, 'createAccount']);
Route::put('financial/accounts/{id}', [S::class, 'updateAccount']);
Route::delete('financial/accounts/{id}', [S::class, 'deleteAccount']);
Route::get('financial/categories', [S::class, 'categories']);
Route::post('financial/categories', [S::class, 'createCategory']);
Route::put('financial/categories/{id}', [S::class, 'updateCategory']);
Route::delete('financial/categories/{id}', [S::class, 'deleteCategory']);
Route::get('financial/cost-centers', [S::class, 'costCenters']);
Route::post('financial/cost-centers', [S::class, 'createCostCenter']);
Route::put('financial/cost-centers/{id}', [S::class, 'updateCostCenter']);
Route::delete('financial/cost-centers/{id}', [S::class, 'deleteCostCenter']);

Route::get('financial/entries', [E::class, 'list']);
Route::get('financial/entries/summary', [E::class, 'summary']);
Route::get('financial/entries/{id}', [E::class, 'get']);
Route::post('financial/entries', [E::class, 'create']);
Route::put('financial/entries/{id}', [E::class, 'update']);
Route::delete('financial/entries/{id}', [E::class, 'remove']);
Route::post('financial/entries/{id}/settle', [E::class, 'settle']);
Route::post('financial/entries/{id}/unsettle', [E::class, 'unsettle']);
Route::post('financial/entries/{id}/attachments', [E::class, 'addAttachments']);
Route::get('financial/entries/{id}/attachments/{index}', [E::class, 'downloadAttachment']);
Route::delete('financial/entries/{id}/attachments/{attachmentId}', [E::class, 'removeAttachment']);
Route::post('financial/transfers', [E::class, 'transfer']);
Route::get('financial/transfers/{id}', [E::class, 'getTransfer']);
Route::delete('financial/transfers/{id}', [E::class, 'deleteTransfer']);
Route::get('financial/cash-flow', [E::class, 'cashflow']);
Route::get('financial/cash-flow/export', [E::class, 'exportCashflow']);

Route::get('financial/to-bill', [B::class, 'toBill']);
Route::get('financial/to-bill/{clientId}', [B::class, 'toBillClient']);
Route::post('financial/bills/preview', [B::class, 'preview']);
Route::post('financial/bills', [B::class, 'create']);
Route::get('financial/bills', [B::class, 'list']);
Route::get('financial/bills/{id}', [B::class, 'get']);
Route::post('financial/bills/{id}/mark-paid', [B::class, 'markPaid']);
Route::post('financial/bills/{id}/reopen', [B::class, 'reopen']);
Route::post('financial/bills/{id}/cancel', [B::class, 'cancel']);
Route::get('financial/bills/{id}/pdf', [B::class, 'pdf']);
