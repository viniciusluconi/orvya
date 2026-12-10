<?php

use App\Modules\SupportMcp\AtendeToolsController;
use App\Modules\SupportMcp\SupportMcpController;
use Illuminate\Support\Facades\Route;

// Servidor MCP do atendimento, só para o assistente do Chatwoot: sem SUPPORT_MCP_TOKEN_HASH, responde 404.
Route::post('mcp/atendimento', [SupportMcpController::class, 'handle']);

// Ferramentas do assistente do atende.orvya.net (Libredesk), uma rota por ferramenta: sem ATENDE_TOOLS_TOKEN_HASH, respondem 404.
Route::get('atende/ferramentas', [AtendeToolsController::class, 'index']);
Route::post('atende/ferramentas/{name}', [AtendeToolsController::class, 'call'])->where('name', '[a-z_]{1,60}');
