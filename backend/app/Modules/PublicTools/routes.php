<?php

use App\Modules\PublicTools\OabPreviewController as O;
use Illuminate\Support\Facades\Route;

// Busca pública "Veja seus processos pela OAB" (desligada por padrão em Super Admin › Configurações).
Route::get('public/oab-preview/challenge', [O::class, 'challenge']);
Route::post('public/oab-preview', [O::class, 'request']);
Route::get('public/oab-preview/{id}', [O::class, 'status']);
