<?php

use App\Modules\Captain\CaptainController as C;
use Illuminate\Support\Facades\Route;

// Super Admin › Captain (IA do Orvya: assistentes pelos Managed Agents da Anthropic) e o Copilot do Atendimento.
Route::prefix('superadmin/captain')->group(function () {
    Route::get('settings', [C::class, 'settingsView']);
    Route::put('settings', [C::class, 'saveSettings']);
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
