<?php

use App\Modules\Portal\PortalController as C;
use Illuminate\Support\Facades\Route;

Route::get('portal/me', [C::class, 'me']);
Route::get('portal/matters', [C::class, 'matters']);
Route::get('portal/matters/{id}', [C::class, 'matter']);
Route::get('portal/documents', [C::class, 'documents']);
Route::get('portal/invoices', [C::class, 'invoices']);
Route::get('portal/news', [C::class, 'news']);
Route::get('portal/profile', [C::class, 'profile']);
Route::put('portal/profile', [C::class, 'updateProfile']);
Route::get('portal/documents/{id}/download', [C::class, 'download']);
