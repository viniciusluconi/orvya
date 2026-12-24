<?php

use App\Modules\Odsign\OdsignController as O;
use App\Modules\Odsign\OdsignWebhooksController as W;
use Illuminate\Support\Facades\Route;

Route::get('odsign/connection', [O::class, 'connection']);
Route::put('odsign/connection', [O::class, 'saveConnection']);
Route::post('odsign/connection/test', [O::class, 'testConnection']);
Route::delete('odsign/connection', [O::class, 'disconnect']);

// "Conectar com ODSign" (OAuth 2.0 com PKCE): início, volta da janela do ODSign e a tentativa que a tela espera.
Route::post('odsign/oauth/start', [O::class, 'oauthStart']);
Route::get('odsign/oauth/callback', [O::class, 'oauthCallback']);
Route::get('odsign/oauth/attempts/{id}', [O::class, 'oauthAttempt']);
Route::post('odsign/oauth/attempts/{id}/confirm', [O::class, 'oauthConfirm']);
Route::post('odsign/oauth/attempts/{id}/cancel', [O::class, 'oauthCancel']);

Route::get('odsign/envelopes', [O::class, 'list']);
Route::get('odsign/envelopes/counts', [O::class, 'counts']);
Route::get('odsign/envelopes/export', [O::class, 'export']);
Route::post('odsign/envelopes', [O::class, 'create']);
Route::get('odsign/documents/{id}/signature', [O::class, 'documentSignature']);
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

// Eventos do aplicativo (todos os escritórios na mesma URL, cadastrada com o aplicativo Orvya no ODSign).
Route::post('webhooks/odsign', [W::class, 'receive']);
