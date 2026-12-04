<?php

namespace App\Modules\Captain;

use App\Core\Validation\Schema;
use App\Core\Validation\Z;

/** Validação do Amicus (Super Admin › Amicus e o Copilot do Atendimento). */
final class Schemas
{
    public static function settings(): Schema
    {
        return Z::object([
            'enabled' => Z::boolean()->optional(),
            'apiKey' => Z::string()->trim()->max(300)->regex('/^sk-ant-[A-Za-z0-9_\-]{10,}$/D', 'Chave da API ou token do Claude Code inválido: começa com sk-ant-.')->optional()->nullable(),
            'officeProvider' => Z::enum(CaptainSettings::PROVIDERS, 'Conta inválida.')->optional(),
            'supportProvider' => Z::enum(CaptainSettings::PROVIDERS, 'Conta inválida.')->optional(),
            'removeKey' => Z::boolean()->optional(),
            'sessionBudgetCents' => Z::coerceNumber()->int()->min(10, 'Use pelo menos US$ 0,10.')->max(10000, 'Use até US$ 100.')->optional(),
            'monthlyLimitCents' => Z::coerceNumber()->int()->min(0)->max(10_000_000)->optional(),
        ]);
    }

    /** @return array<string, Schema> */
    private static function assistantShape(bool $create): array
    {
        $name = Z::string('Informe o nome.')->trim()->min(1, 'Informe o nome.')->max(60, 'Use até 60 caracteres.');

        return [
            'name' => $create ? $name : $name->optional(),
            'description' => Z::string()->trim()->max(4000, 'Use até 4.000 caracteres.')->optional(),
            'model' => Z::enum(CaptainSettings::MODELS, 'Modelo inválido.')->optional(),
            'config' => Z::object([
                'productName' => Z::string()->trim()->max(60)->optional(),
                'featureFaq' => Z::boolean()->optional(),
                'featureMemory' => Z::boolean()->optional(),
                'featureContactAttributes' => Z::boolean()->optional(),
                'featureResolve' => Z::boolean()->optional(),
                'featureNotes' => Z::boolean()->optional(),
                'featureLabels' => Z::boolean()->optional(),
                'handoffMessage' => Z::string()->trim()->max(500)->optional(),
                'resolutionMessage' => Z::string()->trim()->max(500)->optional(),
            ])->optional(),
            'responseGuidelines' => Z::array(Z::string()->max(300))->max(30, 'Use até 30 diretrizes.')->optional(),
            'guardrails' => Z::array(Z::string()->max(300))->max(30, 'Use até 30 limites.')->optional(),
        ];
    }

    public static function assistantCreate(): Schema
    {
        return Z::object(self::assistantShape(true));
    }

    public static function assistantUpdate(): Schema
    {
        return Z::object(self::assistantShape(false));
    }

    public static function document(): Schema
    {
        return Z::object([
            'title' => Z::string()->trim()->max(200)->optional()->nullable(),
            'content' => Z::string()->max(CaptainKnowledge::MAX_DOCUMENT_CHARS, 'Use até 200 mil caracteres.')->optional()->nullable(),
            'url' => Z::string()->trim()->max(1000)->optional()->nullable(),
        ]);
    }

    public static function responsesQuery(): Schema
    {
        return Z::object([
            'status' => Z::enum(['approved', 'pending'])->optional(),
            'q' => Z::string()->max(200)->optional(),
        ]);
    }

    public static function response(bool $create = true): Schema
    {
        $q = Z::string('Informe a pergunta.')->trim()->min(1, 'Informe a pergunta.')->max(500, 'Use até 500 caracteres.');
        $a = Z::string('Informe a resposta.')->trim()->min(1, 'Informe a resposta.')->max(4000, 'Use até 4.000 caracteres.');

        return Z::object([
            'question' => $create ? $q : $q->optional(),
            'answer' => $create ? $a : $a->optional(),
            'status' => Z::enum(['approved', 'pending'])->optional(),
        ]);
    }

    public static function scenario(): Schema
    {
        return Z::object([
            'id' => Z::string()->max(40)->optional()->nullable(),
            'title' => Z::string('Informe o título.')->trim()->min(1, 'Informe o título.')->max(80),
            'description' => Z::string('Diga quando o cenário vale.')->trim()->min(1, 'Diga quando o cenário vale.')->max(500),
            'instruction' => Z::string('Escreva as instruções.')->trim()->min(1, 'Escreva as instruções.')->max(8000),
            'enabled' => Z::boolean()->optional(),
        ]);
    }

    public static function customTool(): Schema
    {
        return Z::object([
            'id' => Z::string()->max(40)->optional()->nullable(),
            'slug' => Z::string('Informe o identificador.')->trim()->regex('/^[a-z][a-z0-9_]{1,39}$/D', 'Use letras minúsculas, números e "_" (2 a 40, começando por letra).'),
            'title' => Z::string('Informe o nome.')->trim()->min(1, 'Informe o nome.')->max(80),
            'description' => Z::string('Diga quando o Amicus deve usar a ferramenta.')->trim()->min(1, 'Diga quando o Amicus deve usar a ferramenta.')->max(1000),
            'endpointUrl' => Z::string('Informe a URL.')->trim()->min(9, 'Informe a URL.')->max(1000),
            'httpMethod' => Z::enum(['GET', 'POST'])->optional(),
            'authType' => Z::enum(['none', 'bearer', 'basic', 'header'])->optional(),
            'authHeader' => Z::string()->trim()->regex('/^[A-Za-z0-9\-]{1,60}$/D', 'Cabeçalho inválido.')->optional()->nullable(),
            'authSecret' => Z::string()->max(1000)->optional()->nullable(),
            'params' => Z::array(Z::object([
                'name' => Z::string()->regex('/^[A-Za-z][A-Za-z0-9_]{0,39}$/D', 'Nome de parâmetro inválido.'),
                'type' => Z::enum(['string', 'number', 'boolean']),
                'description' => Z::string()->max(300)->optional(),
                'required' => Z::boolean()->optional(),
            ]))->max(15, 'Use até 15 parâmetros.')->optional(),
            'requestTemplate' => Z::string()->max(5000)->optional()->nullable(),
            'enabled' => Z::boolean()->optional(),
        ]);
    }

    public static function toolTest(): Schema
    {
        return Z::object(['input' => Z::record(Z::string()->max(40), Z::any())->optional()]);
    }

    public static function mcpServer(): Schema
    {
        return Z::object([
            'id' => Z::string()->max(40)->optional()->nullable(),
            'name' => Z::string('Informe o nome.')->trim()->regex('/^[a-z][a-z0-9_\-]{1,39}$/D', 'Use letras minúsculas, números, "-" e "_" (2 a 40).'),
            'url' => Z::string('Informe a URL.')->trim()->min(9, 'Informe a URL.')->max(1000),
            'token' => Z::string()->max(4000)->optional()->nullable(),
            'enabled' => Z::boolean()->optional(),
        ]);
    }

    public static function playground(): Schema
    {
        return Z::object([
            'message' => Z::string('Escreva a mensagem.')->trim()->min(1, 'Escreva a mensagem.')->max(4000),
            'reset' => Z::boolean()->optional(),
        ]);
    }

    public static function usageQuery(): Schema
    {
        return Z::object(['month' => Z::string()->regex('/^\d{4}-\d{2}$/D')->optional()]);
    }

    public static function rewrite(): Schema
    {
        return Z::object([
            'operation' => Z::enum(CaptainCopilot::OPERATIONS, 'Operação inválida.'),
            'content' => Z::string('Escreva o texto.')->trim()->min(1, 'Escreva o texto.')->max(8000),
            'conversationId' => Z::string()->max(40)->optional()->nullable(),
        ]);
    }

    public static function ask(): Schema
    {
        return Z::object(['question' => Z::string('Escreva a pergunta.')->trim()->min(1, 'Escreva a pergunta.')->max(2000)]);
    }

    public static function faqsFromConversation(): Schema
    {
        return Z::object(['assistantId' => Z::string()->max(40)->optional()]);
    }
}
