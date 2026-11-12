<?php

use App\Modules\Auth\AuthController as A;
use App\Modules\Auth\GoogleAuthController as G;
use App\Modules\Auth\SmsWebhookController as W;
use Illuminate\Support\Facades\Route;

Route::get('auth/csrf', [A::class, 'csrf']);
Route::post('auth/login', [A::class, 'login']);
Route::post('auth/login/code', [A::class, 'requestLoginCode']);
Route::post('auth/login/code/verify', [A::class, 'verifyLoginCode']);
Route::post('auth/login/link/verify', [A::class, 'verifyLoginLink']);
Route::post('auth/logout', [A::class, 'logout']);
Route::get('auth/me', [A::class, 'me']);
Route::post('auth/phone/code', [A::class, 'phoneCode']);
Route::post('auth/phone/verify', [A::class, 'phoneVerify']);
Route::post('auth/switch-tenant', [A::class, 'switchTenant']);
Route::post('auth/forgot-password', [A::class, 'forgot']);
Route::post('auth/reset-password', [A::class, 'reset']);
Route::post('auth/reset-password/code', [A::class, 'resetWithCode']);
Route::get('auth/invite/{token}', [A::class, 'inviteInfo']);
Route::post('auth/accept-invite', [A::class, 'accept']);
Route::post('auth/signup', [A::class, 'signup']);
Route::post('auth/signup/verify', [A::class, 'verifySignup']);
Route::post('auth/signup/resend', [A::class, 'resendSignup']);
Route::put('auth/password', [A::class, 'password']);
Route::get('auth/sessions', [A::class, 'sessionsList']);
Route::delete('auth/sessions/{id}', [A::class, 'revoke']);

Route::post('auth/google/identity/start', [G::class, 'startIdentity']);
Route::post('auth/google/callback', [G::class, 'identity']);
Route::get('auth/google/start', [G::class, 'start']);
Route::get('auth/google/callback', [G::class, 'callback']);
Route::get('auth/google/signup', [G::class, 'signupInfo']);
Route::post('auth/google/signup', [G::class, 'signup']);
Route::post('auth/google/link', [G::class, 'link']);
Route::delete('auth/google/link', [G::class, 'unlink']);

// Status de entrega do SMS+ (Configurações › Integrações › SMS+ no painel).
Route::post('webhooks/smsmais', [W::class, 'delivery']);
