<?php

use App\Modules\Tags\TagsController as T;
use Illuminate\Support\Facades\Route;

Route::get('tags', [T::class, 'list']);
Route::post('tags', [T::class, 'create']);
Route::put('tags/assign', [T::class, 'assign']);
Route::post('tags/apply', [T::class, 'apply']);
Route::put('tags/{id}', [T::class, 'update']);
Route::delete('tags/{id}', [T::class, 'remove']);
