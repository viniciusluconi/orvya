<?php

use App\Modules\Me\AccountDeletionController as D;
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
Route::put('me/signup-goal', [M::class, 'signupGoal']);
Route::get('me/ical-url', [M::class, 'ical']);
Route::post('me/ical-url/rotate', [M::class, 'rotate']);
Route::post('me/devices', [M::class, 'registerDevice']);
Route::delete('me/devices/android/current', [M::class, 'removeAndroidDevice']);
Route::delete('me/devices/{token}', [M::class, 'removeDevice']);
Route::get('me/account-deletion', [D::class, 'preview']);
Route::post('me/account-deletion', [D::class, 'execute']);

Route::get('users/{id}/photo', [U::class, 'photo']);
