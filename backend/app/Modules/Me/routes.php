<?php

use App\Modules\Me\MeController as M;
use App\Modules\Me\UserPhotoController as U;
use Illuminate\Support\Facades\Route;

Route::get('me/profile', [M::class, 'profile']);
Route::put('me/profile', [M::class, 'updateProfile']);
Route::put('me/photo', [M::class, 'putPhoto']);
Route::post('me/photo', [M::class, 'postPhoto']);
Route::delete('me/photo', [M::class, 'removePhoto']);
Route::get('me/photo', [M::class, 'photo']);
Route::get('me/preferences', [M::class, 'preferences']);
Route::put('me/preferences', [M::class, 'updatePreferences']);
Route::get('me/privacy', [M::class, 'privacy']);
Route::put('me/privacy', [M::class, 'updatePrivacy']);
Route::post('me/help-tips/{key}/dismiss', [M::class, 'dismiss']);
Route::get('me/onboarding', [M::class, 'onboarding']);
Route::post('me/onboarding/{module}/{step}', [M::class, 'onboardingStep']);
Route::get('me/ical-url', [M::class, 'ical']);
Route::post('me/ical-url/rotate', [M::class, 'rotate']);

Route::get('users/{id}/photo', [U::class, 'photo']);
