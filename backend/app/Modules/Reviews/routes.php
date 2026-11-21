<?php

use App\Modules\Reviews\AiIntegrationsController as A;
use App\Modules\Reviews\ReviewsController as R;
use Illuminate\Support\Facades\Route;

Route::prefix('superadmin')->group(function () {
    // A chave da Anthropic também serve ao assistente do Atendimento: fica mesmo com as revisões desligadas.
    Route::get('integrations/anthropic', [A::class, 'anthropic']);
    Route::put('integrations/anthropic', [A::class, 'saveAnthropic']);
    Route::delete('integrations/anthropic', [A::class, 'removeAnthropic']);
    Route::put('integrations/anthropic/enabled', [A::class, 'anthropicEnabled']);
    Route::post('integrations/anthropic/test', [A::class, 'testAnthropic']);

    // A chave de API da OpenAI também serve ao assistente do Atendimento; a assinatura do ChatGPT (Codex CLI), só às
    // revisões, que rodam no executor: as rotas dela ficam junto das revisões.
    Route::get('integrations/openai', [A::class, 'openai']);
    Route::put('integrations/openai/api-key', [A::class, 'saveOpenAiKey']);
    Route::delete('integrations/openai/api-key', [A::class, 'removeOpenAiKey']);
    Route::put('integrations/openai/enabled', [A::class, 'openaiEnabled']);
    Route::post('integrations/openai/test', [A::class, 'testOpenAi']);

    // Revisões por IA e Git pelo painel: ferramenta de desenvolvimento, fora da produção (orvya.reviews_enabled).
    if (! config('orvya.reviews_enabled')) {
        return;
    }
    Route::post('integrations/openai/codex/login', [A::class, 'startCodexLogin']);
    Route::delete('integrations/openai/codex/login', [A::class, 'cancelCodexLogin']);
    Route::delete('integrations/openai/codex', [A::class, 'disconnectCodex']);
    Route::get('reviews/catalog', [R::class, 'catalog']);
    Route::get('reviews', [R::class, 'list']);
    Route::post('reviews', [R::class, 'start']);
    Route::get('reviews/{id}', [R::class, 'detail']);
    Route::get('reviews/{id}/diff', [R::class, 'diff']);
    Route::post('reviews/{id}/cancel', [R::class, 'cancel']);

    Route::get('integrations/github', [A::class, 'github']);
    Route::put('integrations/github', [A::class, 'saveGitHub']);
    Route::delete('integrations/github', [A::class, 'removeGitHub']);
    Route::put('integrations/github/enabled', [A::class, 'githubEnabled']);
    Route::post('integrations/github/test', [A::class, 'testGitHub']);
    Route::post('integrations/github/tasks', [A::class, 'createTask']);
    Route::get('integrations/github/tasks/{id}', [A::class, 'task']);
});
