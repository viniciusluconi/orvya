<?php

use App\Modules\Health\HealthController as H;
use App\Modules\Health\JobsController as J;
use Illuminate\Support\Facades\Route;

Route::get('healthz', [H::class, 'healthz']);
Route::get('livez', [H::class, 'healthz']);
Route::get('readyz', [H::class, 'readyz']);
Route::get('public/settings', [H::class, 'publicSettings']);
Route::get('public/news', [H::class, 'publicNews']);
Route::get('version', [H::class, 'version']);

Route::get('jobs/{id}', [J::class, 'status']);
