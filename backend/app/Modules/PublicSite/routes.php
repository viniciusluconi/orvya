<?php

use App\Modules\PublicSite\NoStore;
use App\Modules\PublicSite\PublicSiteController as S;
use App\Modules\PublicSite\SiteKey;
use App\Modules\Support\Site\SiteChatController as Chat;
use Illuminate\Support\Facades\Route;

// Site externo (servidor a servidor): marca, endereços, planos, ferramentas ligadas e o chat, em cache por 60 s.
Route::get('public/site', [S::class, 'site']);

// Com a chave do site (X-Site-Key): medição e busca pela OAB com o IP e o navegador do visitante.
Route::prefix('public/site')->middleware(SiteKey::class)->group(function () {
    Route::post('hits', [S::class, 'hit']);
    Route::get('oab-preview/challenge', [S::class, 'oabChallenge']);
    Route::post('oab-preview', [S::class, 'oabRequest']);
    Route::get('oab-preview/{id}', [S::class, 'oabStatus']);
});

// Chat do site (canal SITE do Atendimento), com a chave do site e sem cache, inclusive nos erros; o token da conversa
// vai em X-Chat-Token.
Route::prefix('public/site/chat')->middleware([NoStore::class, SiteKey::class])->group(function () {
    Route::get('status', [Chat::class, 'status']);
    Route::get('challenge', [Chat::class, 'challenge']);
    Route::post('/', [Chat::class, 'start']);
    Route::get('messages', [Chat::class, 'messages']);
    Route::post('messages', [Chat::class, 'send']);
});
