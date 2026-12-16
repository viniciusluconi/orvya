<?php

use App\Modules\History\HistoryController as H;
use Illuminate\Support\Facades\Route;

Route::get('history/{entity}/{id}', [H::class, 'list']);
Route::post('history/{entity}/{id}/restore', [H::class, 'restore']);
