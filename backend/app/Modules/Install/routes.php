<?php

use App\Modules\Install\InstallController as I;
use Illuminate\Support\Facades\Route;

Route::get('install/status', [I::class, 'status']);
Route::post('install/verify-token', [I::class, 'verify']);
Route::get('install/context', [I::class, 'context']);
Route::post('install/validate', [I::class, 'validate']);
Route::post('install/smtp-test', [I::class, 'smtpTest']);
Route::post('install/asaas-test', [I::class, 'asaasTest']);
Route::post('install/complete', [I::class, 'complete']);
