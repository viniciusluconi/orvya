<?php

use App\Modules\Support\Outreach\ConsentController as C;
use App\Modules\Support\Outreach\OutreachController as O;
use App\Modules\Support\Site\AppChatController as AppChat;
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
    Route::get('outreach', [O::class, 'view']);
    Route::put('outreach', [O::class, 'save']);
    Route::get('outreach/sends', [O::class, 'sends']);
    Route::post('outreach/run', [O::class, 'run']);
});

// Aceite das mensagens automáticas pelo WhatsApp do Orvya (Meu perfil › Notificações e o aviso do primeiro acesso).
Route::get('me/whatsapp', [C::class, 'view']);
Route::put('me/whatsapp', [C::class, 'save']);

// Chat de suporte dentro do app (o ícone no canto): o mesmo canal do chat do site, para quem está logado, com a chave
// `app` dos ajustes do chat do site.
Route::prefix('support/chat')->group(function () {
    Route::get('status', [AppChat::class, 'status']);
    Route::post('/', [AppChat::class, 'start']);
    Route::get('messages', [AppChat::class, 'messages']);
    Route::post('messages', [AppChat::class, 'send']);
});
