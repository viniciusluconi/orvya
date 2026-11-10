<?php

use App\Modules\Kanban\KanbanController as K;
use Illuminate\Support\Facades\Route;

Route::get('kanban/boards', [K::class, 'boards']);
Route::post('kanban/boards', [K::class, 'create']);
Route::get('kanban/boards/{id}', [K::class, 'get']);
Route::put('kanban/boards/{id}', [K::class, 'update']);
Route::delete('kanban/boards/{id}', [K::class, 'remove']);
Route::get('kanban/boards/{id}/columns/{colId}/cards', [K::class, 'cards']);
Route::get('kanban/boards/{id}/summary', [K::class, 'summary']);
Route::post('kanban/cards/{activityId}/move', [K::class, 'move']);
