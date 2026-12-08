<?php

use App\Modules\Captain\CaptainController as C;
use App\Modules\Captain\Office\OfficeAdminController as OA;
use App\Modules\Captain\Office\OfficeController as O;
use Illuminate\Support\Facades\Route;

// Super Admin › Amicus › Motor: as contas de IA da plataforma.
Route::prefix('superadmin/captain')->group(function () {
    Route::get('settings', [C::class, 'settingsView']);
    Route::put('settings', [C::class, 'saveSettings']);
    Route::put('settings/chatgpt', [C::class, 'saveChatgpt']);
    Route::delete('settings/chatgpt', [C::class, 'removeChatgpt']);
    Route::post('settings/cli-login', [C::class, 'cliLoginStart']);
    Route::get('settings/cli-login/{id}', [C::class, 'cliLoginStatus']);
    Route::post('settings/cli-login/{id}/code', [C::class, 'cliLoginCode']);
    Route::delete('settings/cli-login/{id}', [C::class, 'cliLoginCancel']);
});

// Super Admin › Amicus › App dos escritórios: política por plano, escritórios por conta de IA e cobrança das extras.
Route::prefix('superadmin/captain/offices')->group(function () {
    Route::get('policy', [OA::class, 'policy']);
    Route::put('policy', [OA::class, 'savePolicy']);
    Route::get('', [OA::class, 'offices']);
    Route::post('{tenantId}/invoice', [OA::class, 'invoice']);
});

// Amicus no app do escritório: situação, conta de IA (administradores), tarefas, Copilot e o chat.
Route::prefix('captain')->group(function () {
    Route::get('status', [O::class, 'status']);
    Route::get('account', [O::class, 'view']);
    Route::put('account', [O::class, 'save']);
    Route::put('account/claude-key', [O::class, 'saveClaudeKey']);
    Route::delete('account/claude-key', [O::class, 'removeClaudeKey']);
    Route::post('account/chatgpt/start', [O::class, 'chatgptStart']);
    Route::post('account/chatgpt/finish', [O::class, 'chatgptFinish']);
    Route::put('account/chatgpt/codex', [O::class, 'chatgptCodex']);
    Route::post('account/cli-login', [O::class, 'cliLoginStart']);
    Route::get('account/cli-login/{id}', [O::class, 'cliLoginStatus']);
    Route::post('account/cli-login/{id}/code', [O::class, 'cliLoginCode']);
    Route::delete('account/cli-login/{id}', [O::class, 'cliLoginCancel']);
    Route::delete('account/chatgpt', [O::class, 'chatgptDisconnect']);
    Route::get('usage', [O::class, 'usage']);
    Route::post('tasks/rewrite', [O::class, 'rewrite']);
    Route::post('tasks/publications/{id}', [O::class, 'publication']);
    Route::post('tasks/matters/{id}', [O::class, 'matter']);
    Route::post('copilot', [O::class, 'ask']);
    // Chat do Amicus (página "Perguntar ao Amicus"): conversas da pessoa, @ e a resposta em tempo real.
    Route::get('chat/config', [O::class, 'chatConfig']);
    Route::get('chat/mentions', [O::class, 'mentions']);
    Route::post('chat/messages', [O::class, 'sendChat']);
    Route::get('chats', [O::class, 'chats']);
    Route::get('chats/{id}', [O::class, 'chat']);
    Route::patch('chats/{id}', [O::class, 'updateChat']);
    Route::delete('chats/{id}', [O::class, 'removeChat']);
});
