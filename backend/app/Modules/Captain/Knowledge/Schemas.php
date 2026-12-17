<?php

namespace App\Modules\Captain\Knowledge;

use App\Core\Validation\Schema;
use App\Core\Validation\Z;

/** Validação da base de conhecimento do Assistente: assistentes, documentos, FAQs e cenários. */
final class Schemas
{
    private const MAX_TITLE = 200;

    public static function assistant(bool $creating): Schema
    {
        $name = Z::string()->trim()->min(2, 'Dê um nome ao assistente.')->max(self::MAX_TITLE);
        $guidelines = Z::array(Z::string()->trim()->min(1)->max(500))->max(AssistantService::MAX_GUIDELINES, 'São no máximo '.AssistantService::MAX_GUIDELINES.' itens.');

        return Z::object([
            'name' => $creating ? $name : $name->optional(),
            'description' => Z::string()->trim()->max(1_000)->optional(),
            'instructions' => Z::string()->trim()->max(10_000)->optional(),
            'responseGuidelines' => $guidelines->optional(),
            'guardrails' => $guidelines->optional(),
            'enabled' => Z::boolean()->optional(),
        ]);
    }

    public static function scenario(bool $creating): Schema
    {
        $title = Z::string()->trim()->min(2, 'Dê um título ao cenário.')->max(self::MAX_TITLE);
        $instruction = Z::string()->trim()->min(5, 'Escreva o que o Assistente deve fazer neste cenário.')->max(5_000);

        return Z::object([
            'title' => $creating ? $title : $title->optional(),
            'description' => Z::string()->trim()->max(1_000)->optional(),
            'instruction' => $creating ? $instruction : $instruction->optional(),
            'enabled' => Z::boolean()->optional(),
        ]);
    }

    /** Um documento é arquivo, endereço da web ou texto colado; cada tipo pede o seu campo. */
    public static function document(): Schema
    {
        return Z::object([
            'kind' => Z::enum(DocumentService::KINDS, 'Escolha arquivo, endereço ou texto.'),
            'title' => Z::string()->trim()->max(self::MAX_TITLE)->optional(),
            'content' => Z::string()->trim()->max(DocumentSource::MAX_CONTENT, 'O texto é muito longo.')->optional(),
            'sourceUrl' => Z::string()->trim()->max(2_000)->optional(),
            'syncEnabled' => Z::boolean()->optional(),
            'fileName' => Z::string()->trim()->max(self::MAX_TITLE)->optional(),
            'mimeType' => Z::string()->trim()->max(100)->optional(),
            'data' => Z::string()->optional(),
        ]);
    }

    public static function documentPatch(): Schema
    {
        return Z::object([
            'title' => Z::string()->trim()->min(1)->max(self::MAX_TITLE)->optional(),
            'syncEnabled' => Z::boolean()->optional(),
        ]);
    }

    public static function documentQuery(): Schema
    {
        return Z::object(['status' => Z::enum(['PENDING', 'PROCESSING', 'READY', 'FAILED'], 'Situação inválida.')->optional()]);
    }

    public static function response(bool $creating): Schema
    {
        $question = Z::string()->trim()->min(5, 'Escreva a pergunta.')->max(500);
        $answer = Z::string()->trim()->min(2, 'Escreva a resposta.')->max(5_000);

        return Z::object([
            'question' => $creating ? $question : $question->optional(),
            'answer' => $creating ? $answer : $answer->optional(),
        ]);
    }

    public static function responseQuery(): Schema
    {
        return Z::object([
            'status' => Z::enum(ResponseService::STATUSES, 'Situação inválida.')->optional(),
            'documentId' => Z::string()->trim()->max(60)->optional(),
            'q' => Z::string()->trim()->max(200)->optional(),
            'page' => Z::coerceNumber()->int()->min(1)->max(10_000)->optional(),
            'perPage' => Z::coerceNumber()->int()->min(1)->max(100)->optional(),
        ]);
    }
}
