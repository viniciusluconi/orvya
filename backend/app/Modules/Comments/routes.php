<?php

use App\Modules\Comments\CommentsController as C;
use Illuminate\Support\Facades\Route;

Route::get('comments', [C::class, 'list']);
Route::post('comments', [C::class, 'create']);
Route::delete('comments/{id}', [C::class, 'remove']);

Route::get('follows', [C::class, 'followState']);
Route::post('follows', [C::class, 'follow']);
Route::delete('follows', [C::class, 'unfollow']);
