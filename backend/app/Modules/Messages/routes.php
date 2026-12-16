<?php

use App\Modules\Messages\MessagesController as M;
use Illuminate\Support\Facades\Route;

Route::get('message-templates', [M::class, 'templates']);
Route::post('message-templates', [M::class, 'createTemplate']);
Route::put('message-templates/{id}', [M::class, 'updateTemplate']);
Route::delete('message-templates/{id}', [M::class, 'removeTemplate']);

Route::get('messages', [M::class, 'list']);
Route::get('messages/context', [M::class, 'context']);
Route::post('messages/render', [M::class, 'render']);
Route::post('messages/email', [M::class, 'email']);
Route::post('messages/whatsapp', [M::class, 'whatsapp']);
Route::post('messages/opt-in', [M::class, 'optIn']);
