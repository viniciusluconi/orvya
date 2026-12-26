<?php

use App\Modules\SupportMcp\AtendeToolsController;
use Illuminate\Support\Facades\Route;

// Ferramentas do assistente do atende.orvya.net (Libredesk), uma rota por ferramenta, em /api/atende/ferramentas (fora do
// /api/v1 dos aplicativos). Sem ATENDE_TOOLS_TOKEN_HASH, respondem 404.
Route::get('atende/ferramentas', [AtendeToolsController::class, 'index']);
Route::post('atende/ferramentas/{name}', [AtendeToolsController::class, 'call'])->where('name', '[a-z_]{1,60}');
