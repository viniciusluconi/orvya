<?php

use App\Modules\WhatsApp\WhatsAppIntegrationController as I;
use App\Modules\WhatsApp\WhatsAppWebhookController as W;
use Illuminate\Support\Facades\Route;

Route::prefix('superadmin/integrations/whatsapp')->group(function () {
    Route::get('', [I::class, 'get']);
    Route::put('', [I::class, 'save']);
    Route::delete('', [I::class, 'remove']);
    Route::put('enabled', [I::class, 'enabled']);
    Route::post('test', [I::class, 'test']);
    Route::post('verify-token', [I::class, 'verifyToken']);
    Route::get('overview', [I::class, 'overview']);
    Route::post('refresh', [I::class, 'refresh']);
    Route::post('webhook', [I::class, 'webhook']);
    Route::post('numbers/{id}/use', [I::class, 'useNumber']);
    Route::post('numbers/{id}/register', [I::class, 'registerNumber']);
    Route::get('templates', [I::class, 'templates']);
    Route::post('templates', [I::class, 'createTemplate']);
    Route::post('templates/sync', [I::class, 'syncTemplates']);
    Route::post('templates/recommended', [I::class, 'recommended']);
    Route::put('templates/{id}', [I::class, 'updateTemplate']);
    Route::delete('templates/{id}', [I::class, 'deleteTemplate']);
});

// Webhook da Meta: verificação (GET) e eventos (POST), sem sessão; o nginx não grava esta rota no error_log.
Route::get('webhooks/whatsapp', [W::class, 'verify']);
Route::post('webhooks/whatsapp', [W::class, 'receive']);
