<?php

use App\Modules\Auth\AppleAuthController as Ap;
use App\Modules\Auth\AuthController as A;
use App\Modules\Auth\GoogleAuthController as G;
use Illuminate\Support\Facades\Route;

Route::get('auth/csrf', [A::class, 'csrf']);
Route::post('auth/login', [A::class, 'login']);
Route::post('auth/logout', [A::class, 'logout']);
Route::get('auth/me', [A::class, 'me']);
Route::put('auth/phone', [A::class, 'phone']);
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
Route::post('auth/google/app/exchange', [G::class, 'appExchange']);
Route::post('auth/google/app/start', [G::class, 'appStart']);
Route::post('auth/google/app/token', [G::class, 'appToken']);
Route::post('auth/google/app/signup/start', [G::class, 'appSignupStart']);
Route::post('auth/google/app/signup', [G::class, 'appSignup']);
Route::get('auth/google/signup', [G::class, 'signupInfo']);
Route::post('auth/google/signup', [G::class, 'signup']);
Route::post('auth/google/link', [G::class, 'link']);
Route::delete('auth/google/link', [G::class, 'unlink']);

Route::post('auth/apple/app/start', [Ap::class, 'start']);
Route::post('auth/apple/app/token', [Ap::class, 'token']);
Route::post('auth/apple/app/signup/start', [Ap::class, 'appSignupStart']);
Route::post('auth/apple/app/signup', [Ap::class, 'appSignup']);
Route::post('auth/apple/web/start', [Ap::class, 'webStart']);
Route::post('auth/apple/web/token', [Ap::class, 'webToken']);
Route::post('auth/apple/web/signup/start', [Ap::class, 'signupStart']);
Route::get('auth/apple/signup', [Ap::class, 'signupInfo']);
Route::post('auth/apple/signup', [Ap::class, 'signup']);
Route::post('auth/apple/link', [Ap::class, 'link']);
Route::delete('auth/apple/link', [Ap::class, 'unlink']);
