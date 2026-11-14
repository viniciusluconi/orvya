<?php

use App\Modules\Odsign\OdsignController as O;
use App\Modules\Odsign\OdsignWebhooksController as W;
use Illuminate\Support\Facades\Route;

Route::get('odsign/connection', [O::class, 'connection']);
Route::put('odsign/connection', [O::class, 'saveConnection']);
Route::post('odsign/connection/test', [O::class, 'testConnection']);
Route::post('odsign/connection/webhook-url', [O::class, 'rotateWebhook']);
Route::delete('odsign/connection', [O::class, 'disconnect']);

Route::get('odsign/envelopes', [O::class, 'list']);
Route::get('odsign/envelopes/counts', [O::class, 'counts']);
Route::get('odsign/envelopes/export', [O::class, 'export']);
Route::post('odsign/envelopes', [O::class, 'create']);
Route::post('odsign/sync', [O::class, 'sync']);
Route::get('odsign/envelopes/{id}', [O::class, 'get']);
Route::patch('odsign/envelopes/{id}', [O::class, 'link']);
Route::post('odsign/envelopes/{id}/send', [O::class, 'send']);
Route::post('odsign/envelopes/{id}/resend', [O::class, 'resend']);
Route::post('odsign/envelopes/{id}/void', [O::class, 'void']);
Route::delete('odsign/envelopes/{id}', [O::class, 'remove']);
Route::post('odsign/envelopes/{id}/restore', [O::class, 'restore']);
Route::get('odsign/envelopes/{id}/events', [O::class, 'events']);
Route::get('odsign/envelopes/{id}/documents/{kind}', [O::class, 'download']);
Route::post('odsign/envelopes/{id}/archive', [O::class, 'archive']);

Route::post('webhooks/odsign/tenant/{tenantId}/{token}', [W::class, 'receive']);
