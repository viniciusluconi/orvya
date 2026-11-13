<?php

use App\Modules\Support\SupportController as S;
use Illuminate\Support\Facades\Route;

// Super Admin › Atendimento (suporte do Orvya pelo WhatsApp da plataforma).
Route::prefix('superadmin/support')->group(function () {
    Route::get('conversations', [S::class, 'list']);
    Route::get('conversations/counts', [S::class, 'counts']);
    Route::post('conversations', [S::class, 'start']);
    Route::get('conversations/{id}', [S::class, 'show']);
    Route::post('conversations/{id}/messages', [S::class, 'send']);
    Route::post('conversations/{id}/files', [S::class, 'sendFile']);
    Route::get('conversations/{id}/files/{item}', [S::class, 'file']);
    Route::get('conversations/{id}/templates', [S::class, 'templates']);
    Route::post('conversations/{id}/templates', [S::class, 'sendTemplate']);
    Route::post('conversations/{id}/take', [S::class, 'take']);
    Route::post('conversations/{id}/release', [S::class, 'release']);
    Route::post('conversations/{id}/close', [S::class, 'close']);
    Route::put('conversations/{id}/contact', [S::class, 'contact']);
    Route::post('conversations/{id}/typing', [S::class, 'typing']);
    Route::get('contacts', [S::class, 'contactsList']);
    Route::delete('contacts/{id}', [S::class, 'deleteContact']);
    Route::get('quick-replies', [S::class, 'quickReplies']);
    Route::put('quick-replies', [S::class, 'saveQuickReplies']);
    Route::get('settings', [S::class, 'settingsView']);
    Route::put('settings', [S::class, 'saveSettings']);
    Route::get('assistant', [S::class, 'assistantView']);
    Route::put('assistant', [S::class, 'saveAssistant']);
});
