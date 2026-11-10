<?php

use App\Modules\Dashboards\DashboardsController as D;
use Illuminate\Support\Facades\Route;

Route::get('dashboards/overview', [D::class, 'overview']);
Route::get('dashboards/strategic', [D::class, 'strategic']);
Route::get('dashboards/personal', [D::class, 'personal']);
Route::get('dashboards/activities', [D::class, 'activities']);
Route::get('dashboards/onboarding-status', [D::class, 'onboardingStatus']);
