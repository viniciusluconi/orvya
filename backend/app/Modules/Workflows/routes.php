<?php

use App\Modules\Workflows\WorkflowsController as W;
use Illuminate\Support\Facades\Route;

Route::get('workflows', [W::class, 'list']);
Route::get('workflows/{id}', [W::class, 'get']);
Route::post('workflows', [W::class, 'create']);
Route::put('workflows/{id}', [W::class, 'update']);
Route::delete('workflows/{id}', [W::class, 'remove']);
Route::post('workflows/{id}/preview', [W::class, 'preview']);
Route::post('workflows/preview', [W::class, 'previewDraft']);
