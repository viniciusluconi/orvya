<?php

use App\Modules\Captain\CaptainController as C;
use App\Modules\Captain\Office\OfficeAdminController as OA;
use App\Modules\Captain\Office\OfficeController as O;
use Illuminate\Support\Facades\Route;

// Super Admin › Amicus (IA do Orvya: assistentes pelos Managed Agents da Anthropic) e o Copilot do Atendimento.
Route::prefix('superadmin/captain')->group(function () {
    Route::get('settings', [C::class, 'settingsView']);
    Route::put('settings', [C::class, 'saveSettings']);
    Route::put('settings/chatgpt', [C::class, 'saveChatgpt']);
    Route::delete('settings/chatgpt', [C::class, 'removeChatgpt']);
    Route::post('settings/cli-login', [C::class, 'cliLoginStart']);
    Route::get('settings/cli-login/{id}', [C::class, 'cliLoginStatus']);
    Route::post('settings/cli-login/{id}/code', [C::class, 'cliLoginCode']);
    Route::delete('settings/cli-login/{id}', [C::class, 'cliLoginCancel']);
    Route::get('usage', [C::class, 'usage']);
    Route::get('assistants', [C::class, 'list']);
    Route::post('assistants', [C::class, 'create']);
    Route::get('assistants/{id}', [C::class, 'show']);
    Route::put('assistants/{id}', [C::class, 'update']);
    Route::delete('assistants/{id}', [C::class, 'delete']);
    Route::post('assistants/{id}/sync', [C::class, 'sync']);
    Route::post('assistants/{id}/playground', [C::class, 'playground']);
    Route::get('assistants/{id}/documents', [C::class, 'documents']);
    Route::post('assistants/{id}/documents', [C::class, 'createDocument']);
    Route::get('assistants/{id}/documents/{doc}', [C::class, 'document']);
    Route::delete('assistants/{id}/documents/{doc}', [C::class, 'deleteDocument']);
    Route::get('assistants/{id}/responses', [C::class, 'responses']);
    Route::post('assistants/{id}/responses', [C::class, 'createResponse']);
    Route::put('assistants/{id}/responses/{response}', [C::class, 'updateResponse']);
    Route::delete('assistants/{id}/responses/{response}', [C::class, 'deleteResponse']);
    Route::get('assistants/{id}/scenarios', [C::class, 'scenarios']);
    Route::put('assistants/{id}/scenarios', [C::class, 'saveScenario']);
    Route::delete('assistants/{id}/scenarios/{scenario}', [C::class, 'deleteScenario']);
    Route::get('assistants/{id}/tools', [C::class, 'tools']);
    Route::put('assistants/{id}/tools', [C::class, 'saveTool']);
    Route::delete('assistants/{id}/tools/{tool}', [C::class, 'deleteTool']);
    Route::post('assistants/{id}/tools/{tool}/test', [C::class, 'testTool']);
    Route::get('assistants/{id}/mcp', [C::class, 'mcp']);
    Route::put('assistants/{id}/mcp', [C::class, 'saveMcp']);
    Route::delete('assistants/{id}/mcp/{server}', [C::class, 'deleteMcp']);
    Route::post('copilot/rewrite', [C::class, 'rewrite']);
    Route::post('copilot/conversations/{id}/summary', [C::class, 'summary']);
    Route::post('copilot/conversations/{id}/suggest', [C::class, 'suggest']);
    Route::post('copilot/conversations/{id}/ask', [C::class, 'ask']);
    Route::post('copilot/conversations/{id}/faqs', [C::class, 'faqs']);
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
