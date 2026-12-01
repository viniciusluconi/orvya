<?php

use App\Modules\Repository\GitHubController as G;
use Illuminate\Support\Facades\Route;

Route::prefix('superadmin')->group(function () {
    // Git pelo painel: ferramenta de desenvolvimento, fora da produção (orvya.git_panel_enabled).
    if (! config('orvya.git_panel_enabled')) {
        return;
    }
    Route::get('integrations/github', [G::class, 'github']);
    Route::put('integrations/github', [G::class, 'saveGitHub']);
    Route::delete('integrations/github', [G::class, 'removeGitHub']);
    Route::put('integrations/github/enabled', [G::class, 'githubEnabled']);
    Route::post('integrations/github/test', [G::class, 'testGitHub']);
    Route::post('integrations/github/tasks', [G::class, 'createTask']);
    Route::get('integrations/github/tasks/{id}', [G::class, 'task']);
});
