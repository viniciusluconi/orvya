<?php

use App\Modules\SupportMcp\SupportMcpController;
use Illuminate\Support\Facades\Route;

// Servidor MCP do atendimento, só para o assistente do Chatwoot: sem SUPPORT_MCP_TOKEN_HASH, responde 404.
Route::post('mcp/atendimento', [SupportMcpController::class, 'handle']);
