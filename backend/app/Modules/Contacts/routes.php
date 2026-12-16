<?php

use App\Modules\Contacts\ContactsController as C;
use Illuminate\Support\Facades\Route;

Route::get('contacts', [C::class, 'list']);
Route::get('contacts/export', [C::class, 'export']);
Route::post('contacts/import', [C::class, 'import']);
Route::post('contacts/import/preview', [C::class, 'importPreview']);
Route::get('contacts/import/template', [C::class, 'importTemplate']);
Route::post('contacts/merge', [C::class, 'merge']);
Route::post('contacts', [C::class, 'create']);
Route::post('contacts/batch', [C::class, 'batch']);
Route::get('contacts/duplicates', [C::class, 'duplicates']);
Route::get('contacts/duplicate-pairs', [C::class, 'duplicatePairs']);
Route::get('contacts/{id}', [C::class, 'get']);
Route::get('contacts/{id}/peek', [C::class, 'peek']);
Route::put('contacts/{id}', [C::class, 'update']);
Route::delete('contacts/{id}', [C::class, 'remove']);
Route::get('contacts/{id}/summary', [C::class, 'summary']);
Route::get('contacts/{id}/related/{kind}', [C::class, 'related']);
Route::get('contacts/{id}/notifications', [C::class, 'notifications']);
Route::post('contacts/{id}/notifications', [C::class, 'addNotification']);
Route::delete('contacts/{id}/notifications/{nid}', [C::class, 'removeNotification']);
