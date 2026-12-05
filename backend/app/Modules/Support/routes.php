<?php

use App\Modules\Support\Inbox\InboxesController as I;
use App\Modules\Support\Inbox\WidgetController as W;
use App\Modules\Support\Outreach\ConsentController as C;
use App\Modules\Support\Outreach\OutreachController as O;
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
    Route::post('conversations/{id}/messages/{item}/reaction', [S::class, 'react']);
    Route::put('conversations/{id}/labels', [S::class, 'conversationLabels']);
    Route::post('conversations/{id}/notes', [S::class, 'note']);
    Route::post('conversations/{id}/snooze', [S::class, 'snooze']);
    Route::get('labels', [S::class, 'labels']);
    Route::put('labels', [S::class, 'saveLabels']);
    Route::get('reports', [S::class, 'reports']);
    Route::get('contacts', [S::class, 'contactsList']);
    Route::delete('contacts/{id}', [S::class, 'deleteContact']);
    Route::get('quick-replies', [S::class, 'quickReplies']);
    Route::put('quick-replies', [S::class, 'saveQuickReplies']);
    Route::get('settings', [S::class, 'settingsView']);
    Route::put('settings', [S::class, 'saveSettings']);
    Route::get('inboxes', [I::class, 'list']);
    Route::post('inboxes', [I::class, 'create']);
    Route::get('inboxes/{id}', [I::class, 'show']);
    Route::put('inboxes/{id}', [I::class, 'update']);
    Route::post('inboxes/{id}/hmac', [I::class, 'rotateHmac']);
    Route::delete('inboxes/{id}', [I::class, 'delete']);
    Route::get('outreach', [O::class, 'view']);
    Route::put('outreach', [O::class, 'save']);
    Route::get('outreach/sends', [O::class, 'sends']);
    Route::post('outreach/run', [O::class, 'run']);
});

// Aceite das mensagens automáticas pelo WhatsApp do Orvya (Meu perfil › Notificações e o aviso do primeiro acesso).
Route::get('me/whatsapp', [C::class, 'view']);
Route::put('me/whatsapp', [C::class, 'save']);

// Widget das caixas de website (público, como a api/v1/widget do Chatwoot): a página do widget no iframe chama estas rotas.
Route::prefix('widget')->group(function () {
    Route::get('frame', [W::class, 'frame']);
    Route::get('stream/authorize', [W::class, 'streamAuthorize']);
    Route::post('config', [W::class, 'config']);
    Route::get('messages', [W::class, 'messages']);
    Route::post('messages', [W::class, 'send']);
    Route::post('files', [W::class, 'upload']);
    Route::get('files/{id}', [W::class, 'file']);
    Route::post('contact', [W::class, 'setUser']);
    Route::patch('contact', [W::class, 'contact']);
    Route::post('typing', [W::class, 'typing']);
    Route::post('seen', [W::class, 'seen']);
    Route::post('reactions', [W::class, 'react']);
    Route::post('end', [W::class, 'end']);
    Route::post('transcript', [W::class, 'transcript']);
});
