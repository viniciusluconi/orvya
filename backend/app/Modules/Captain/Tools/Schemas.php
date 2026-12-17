<?php

namespace App\Modules\Captain\Tools;

use App\Core\Validation\Schema;
use App\Core\Validation\Z;

/** Validação das ferramentas do Assistente, dos servidores MCP e do Playground. */
final class Schemas
{
    public static function customTool(bool $creating): Schema
    {
        $title = Z::string()->trim()->min(2, 'Dê um nome à ferramenta.')->max(120);
        $url = Z::string()->trim()->min(12, 'Informe o endereço da ferramenta.')->max(2_000);

        return Z::object([
            'title' => $creating ? $title : $title->optional(),
            'description' => Z::string()->trim()->max(1_000)->optional(),
            'endpointUrl' => $creating ? $url : $url->optional(),
            'httpMethod' => Z::enum(CustomToolService::METHODS, 'Método inválido.')->optional(),
            'headers' => Z::record(Z::string()->trim()->max(120), Z::string()->max(1_024))->optional(),
            'authType' => Z::enum(CustomToolService::AUTH_TYPES, 'Forma de autenticação inválida.')->optional(),
            'authHeader' => Z::string()->trim()->max(120)->optional(),
            'secret' => Z::string()->max(4_096)->optional(),
            'params' => Z::array(Z::object([
                'name' => Z::string()->trim()->min(1)->max(40),
                'type' => Z::enum(['string', 'number', 'integer', 'boolean'], 'Tipo inválido.')->optional(),
                'description' => Z::string()->trim()->max(500)->optional(),
                'required' => Z::boolean()->optional(),
            ]))->max(CustomToolService::MAX_PARAMS, 'São no máximo '.CustomToolService::MAX_PARAMS.' parâmetros.')->optional(),
            'requestTemplate' => Z::string()->max(10_000)->optional()->nullable(),
            'responseTemplate' => Z::string()->max(10_000)->optional()->nullable(),
            'enabled' => Z::boolean()->optional(),
        ]);
    }

    public static function toolTest(): Schema
    {
        return Z::object(['input' => Z::record(Z::string()->max(40), Z::unknown())->optional()]);
    }

    public static function mcpServer(bool $creating): Schema
    {
        $name = Z::string()->trim()->min(2, 'Dê um nome ao servidor.')->max(120);
        $url = Z::string()->trim()->min(12, 'Informe o endereço do servidor.')->max(2_000);

        return Z::object([
            'name' => $creating ? $name : $name->optional(),
            'url' => $creating ? $url : $url->optional(),
            'authType' => Z::enum(McpServerService::AUTH_TYPES, 'Forma de autenticação inválida.')->optional(),
            'authHeader' => Z::string()->trim()->max(120)->optional()->nullable(),
            'token' => Z::string()->max(4_096)->optional(),
            'enabled' => Z::boolean()->optional(),
        ]);
    }

    public static function mcpToolApproval(): Schema
    {
        return Z::object([
            'approved' => Z::boolean()->optional(),
            'enabled' => Z::boolean()->optional(),
        ]);
    }

    public static function play(): Schema
    {
        return Z::object([
            'message' => Z::string()->trim()->min(1, 'Escreva a pergunta.')->max(8_000),
            'assistantId' => Z::string()->trim()->max(60)->optional(),
            'history' => Z::array(Z::object([
                'role' => Z::enum(['user', 'assistant'], 'Papel inválido.'),
                'content' => Z::string()->max(8_000),
            ]))->max(24, 'Histórico longo demais.')->optional(),
        ]);
    }

    public static function runDecisions(): Schema
    {
        return Z::object([
            'decisions' => Z::array(Z::object([
                'callId' => Z::string()->trim()->min(1)->max(120),
                'approved' => Z::boolean(),
            ]))->min(1, 'Informe a decisão de cada ação.')->max(20),
        ]);
    }
}
