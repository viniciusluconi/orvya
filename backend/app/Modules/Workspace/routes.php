<?php

use App\Modules\Workspace\WorkspaceController as W;
use Illuminate\Support\Facades\Route;

Route::get('workspace/summary', [W::class, 'summary']);
Route::get('workspace/calendar', [W::class, 'calendar']);
Route::get('workspace/run', [W::class, 'run']);
Route::get('dashboards/my-activities', [W::class, 'myActivities']);
Route::get('workspace/statistics', [W::class, 'statistics']);
Route::get('workspace/reminders', [W::class, 'reminders']);
Route::get('workspace/matters', [W::class, 'matters']);
