<?php

use App\Modules\PublicSite\PublicSiteController as S;
use App\Modules\PublicSite\SiteKey;
use Illuminate\Support\Facades\Route;

// Site externo (servidor a servidor): marca, endereços, planos e ferramentas ligadas, em cache por 60 s.
Route::get('public/site', [S::class, 'site']);

// Com a chave do site (X-Site-Key): medição e busca pela OAB com o IP e o navegador do visitante.
Route::prefix('public/site')->middleware(SiteKey::class)->group(function () {
    Route::post('hits', [S::class, 'hit']);
    Route::get('oab-preview/challenge', [S::class, 'oabChallenge']);
    Route::post('oab-preview', [S::class, 'oabRequest']);
    Route::get('oab-preview/{id}', [S::class, 'oabStatus']);
});
