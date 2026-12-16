<?php

use App\Modules\Trash\TrashController as T;
use Illuminate\Support\Facades\Route;

Route::get('trash', [T::class, 'list']);
Route::post('trash/{type}/{id}/restore', [T::class, 'restore']);
