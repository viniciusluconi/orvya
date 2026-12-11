<?php

use App\Modules\Office\OfficeController as O;
use Illuminate\Support\Facades\Route;

Route::get('office', [O::class, 'get']);
Route::put('office', [O::class, 'update']);
Route::put('office/legal', [O::class, 'updateLegal']);
Route::get('office/logo', [O::class, 'logo']);
Route::post('office/logo', [O::class, 'postLogo']);
Route::delete('office/logo', [O::class, 'removeLogo']);
Route::get('office/billing-settings', [O::class, 'billing']);
Route::put('office/billing-settings', [O::class, 'updateBilling']);
Route::get('office/usage', [O::class, 'usage']);
Route::get('office/members', [O::class, 'listMembers']);
Route::post('office/members', [O::class, 'invite']);
Route::patch('office/members/{id}', [O::class, 'updateMember']);
Route::delete('office/members/{id}', [O::class, 'removeMember']);
Route::post('office/members/{id}/resend-invite', [O::class, 'resend']);
Route::get('office/portal-clients', [O::class, 'listPortal']);
Route::post('office/portal-clients', [O::class, 'invitePortal']);
Route::patch('office/portal-clients/{id}', [O::class, 'updatePortal']);
Route::post('office/portal-clients/{id}/resend-invite', [O::class, 'resendPortal']);
Route::get('office/teams', [O::class, 'listTeams']);
Route::get('office/teams/{id}', [O::class, 'getTeam']);
Route::post('office/teams', [O::class, 'createTeam']);
Route::put('office/teams/{id}', [O::class, 'updateTeam']);
Route::delete('office/teams/{id}', [O::class, 'removeTeam']);
Route::post('office/maintenance/cleanup-financial', [O::class, 'cleanupFinancial']);
Route::post('office/maintenance/cleanup-account', [O::class, 'cleanupAccount']);
Route::get('office/security/sessions', [O::class, 'sessions']);
Route::post('office/security/logout-all', [O::class, 'logoutAll']);
