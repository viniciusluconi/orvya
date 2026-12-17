<?php

use App\Modules\Activities\ActivitiesController as A;
use App\Modules\Activities\ActivityTitleItemsController as T;
use App\Modules\Activities\HolidaysController as H;
use App\Modules\Activities\TaskListsController as L;
use Illuminate\Support\Facades\Route;

Route::get('activities', [A::class, 'list']);
Route::get('activities/trash', [A::class, 'trash']);
Route::get('activities/export', [A::class, 'export']);
Route::get('activities/print', [A::class, 'print']);
Route::post('activities', [A::class, 'create']);
Route::post('activities/records', [A::class, 'createRecord']);
Route::put('activities/records/{id}', [A::class, 'updateRecord']);
Route::get('activities/{id}', [A::class, 'detail']);
Route::put('activities/{id}', [A::class, 'update']);
Route::delete('activities/{id}', [A::class, 'remove']);
Route::post('activities/{id}/restore', [A::class, 'restore']);
Route::post('activities/{id}/claim', [L::class, 'claim']);
Route::post('activities/{id}/assign', [L::class, 'assign']);
Route::post('activities/{id}/complete', [A::class, 'complete']);
Route::post('activities/{id}/reopen', [A::class, 'reopen']);
Route::post('activities/{id}/cancel', [A::class, 'cancel']);
Route::patch('activities/{id}/quick', [A::class, 'quick']);
Route::post('activities/{id}/reschedule', [A::class, 'reschedule']);
Route::post('activities/{id}/attachments', [A::class, 'uploadAttachments']);
Route::get('activities/{id}/attachments/{attachmentId}', [A::class, 'downloadAttachment']);
Route::delete('activities/{id}/attachments/{attachmentId}', [A::class, 'removeAttachment']);
Route::post('activities/{id}/documents', [A::class, 'linkDocuments']);
Route::delete('activities/{id}/documents/{documentId}', [A::class, 'unlinkDocument']);
Route::get('activities/{id}/history', [A::class, 'history']);
Route::post('activities/{id}/apply-workflow', [A::class, 'applyWorkflow']);

Route::get('task-lists', [L::class, 'list']);
Route::post('task-lists', [L::class, 'create']);
Route::post('task-lists/queues', [L::class, 'createQueue']);
Route::post('task-lists/{id}/distribute', [L::class, 'distribute']);
Route::patch('task-lists/reorder', [L::class, 'reorder']);
Route::put('task-lists/{id}', [L::class, 'update']);
Route::delete('task-lists/{id}', [L::class, 'remove']);

Route::get('holidays', [H::class, 'list']);
Route::post('holidays', [H::class, 'create']);
Route::delete('holidays/{id}', [H::class, 'remove']);

Route::get('activity-title-items/{type}', [T::class, 'list']);
Route::post('activity-title-items/{type}', [T::class, 'create']);
Route::put('activity-title-items/{type}/{id}', [T::class, 'update']);
Route::delete('activity-title-items/{type}/{id}', [T::class, 'remove']);
