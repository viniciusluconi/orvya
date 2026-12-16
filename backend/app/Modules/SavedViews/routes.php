<?php

use App\Modules\SavedViews\SavedViewsController as V;
use Illuminate\Support\Facades\Route;

Route::get('saved-views', [V::class, 'list']);
Route::post('saved-views', [V::class, 'create']);
Route::put('saved-views/order', [V::class, 'order']);
Route::put('saved-views/{id}', [V::class, 'update']);
Route::post('saved-views/{id}/duplicate', [V::class, 'duplicate']);
Route::delete('saved-views/{id}', [V::class, 'remove']);
