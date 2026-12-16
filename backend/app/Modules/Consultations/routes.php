<?php

use App\Modules\Consultations\ConsultationsController as C;
use Illuminate\Support\Facades\Route;

Route::get('consultations', [C::class, 'list']);
Route::post('consultations', [C::class, 'create']);
Route::get('consultations/{id}', [C::class, 'get']);
Route::put('consultations/{id}', [C::class, 'update']);
Route::delete('consultations/{id}', [C::class, 'remove']);
Route::post('consultations/{id}/close', [C::class, 'close']);
Route::post('consultations/{id}/reopen', [C::class, 'reopen']);
Route::put('consultations/{id}/waiting', [C::class, 'waiting']);
Route::post('consultations/{id}/notes', [C::class, 'addNote']);
Route::put('consultations/{id}/notes/{nid}', [C::class, 'updateNote']);
Route::delete('consultations/{id}/notes/{nid}', [C::class, 'removeNote']);
Route::post('consultations/{id}/convert', [C::class, 'convert']);
Route::get('consultations/{id}/report', [C::class, 'report']);
