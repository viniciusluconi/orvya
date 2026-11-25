<?php

namespace App\Modules\AiAnalysis;

use App\Core\Validation\Schema;
use App\Core\Validation\Z;

/** Validação da análise com IA (escritório e Super Admin). */
final class Schemas
{
    private static function kind(): Schema
    {
        return Z::enum(AiAnalysisService::KINDS, 'Tipo de análise desconhecido.');
    }

    public static function request(): Schema
    {
        return Z::object([
            'kind' => self::kind(),
            'id' => Z::string('Informe o item a analisar.')->trim()->min(1, 'Informe o item a analisar.')->max(200),
            'refresh' => Z::boolean()->optional(),
            // Minuta (tipo, orientações, documentos, modelo) e pesquisa de jurisprudência (pergunta); conferidas no serviço.
            'options' => Z::object([
                'type' => Z::enum(array_keys(AiPrompts::DRAFT_TYPES), 'Escolha o tipo de documento.')->optional(),
                'instructions' => Z::string()->max(4000, 'Use até 4.000 caracteres nas orientações.')->optional()->nullable(),
                'documentIds' => Z::array(Z::string()->min(1))->max(AiAnalysisContext::MAX_DRAFT_DOCUMENTS, 'Escolha até 5 documentos.')->optional(),
                'templateId' => Z::string()->optional()->nullable(),
                'question' => Z::string()->max(1000, 'Use até 1.000 caracteres na pergunta.')->optional()->nullable(),
            ])->optional(),
        ]);
    }

    public static function latestQuery(): Schema
    {
        return Z::object([
            'kind' => self::kind(),
            'id' => Z::string('Informe o item.')->trim()->min(1, 'Informe o item.')->max(200),
        ]);
    }

    public static function feedback(): Schema
    {
        return Z::object([
            'value' => Z::enum(['UP', 'DOWN'], 'Avaliação desconhecida.')->nullable(),
        ]);
    }

    public static function clientText(): Schema
    {
        return Z::object([
            'text' => Z::string('Escreva a explicação.')->max(3000, 'Use até 3.000 caracteres na explicação.'),
            'publish' => Z::boolean()->optional(),
        ]);
    }

    public static function enabled(): Schema
    {
        return Z::object(['enabled' => Z::boolean('Informe se fica ligada.')]);
    }

    public static function office(): Schema
    {
        return Z::object([
            'enabled' => Z::boolean('Informe se a análise fica ligada.'),
        ]);
    }

    /** Super Admin › Integrações › IA dos escritórios. */
    public static function settings(): Schema
    {
        // Modelos da Anthropic e da OpenAI: o da OpenAI fica gravado e só atende os escritórios liberados.
        $models = array_keys(AiAnalysisSettings::models());
        $tasks = [];
        foreach (array_keys(AiAnalysisSettings::TASKS) as $task) {
            $tasks[$task] = Z::object([
                'model' => Z::enum($models, 'Modelo desconhecido.')->optional(),
                'effort' => Z::enum(array_keys(AiAnalysisSettings::EFFORTS), 'Esforço desconhecido.')->optional(),
            ])->optional();
        }

        return Z::object([
            'enabled' => Z::boolean()->optional(),
            'tasks' => Z::object($tasks)->optional(),
            'dailyBudgetUsd' => Z::number('Informe o teto em dólares.')->min(0, 'O teto não pode ser negativo.')->max(5000, 'Use um teto de até US$ 5.000 por dia.')->optional(),
            'officeDailyBudgetUsd' => Z::number('Informe o teto em dólares.')->min(0, 'O teto não pode ser negativo.')->max(500, 'Use um teto de até US$ 500 por dia para cada escritório.')->optional(),
            'maxDocumentPages' => Z::number('Informe o número de páginas.')->int('Use um número inteiro.')->min(1, 'Aceite ao menos 1 página.')->max(AiAnalysisSettings::MAX_PAGES, 'A leitura aceita até 600 páginas.')->optional(),
            'maxDocumentMb' => Z::number('Informe o tamanho em MB.')->int('Use um número inteiro.')->min(1, 'Aceite ao menos 1 MB.')->max(AiAnalysisSettings::MAX_MB, 'A leitura aceita até 30 MB.')->optional(),
        ]);
    }
}
