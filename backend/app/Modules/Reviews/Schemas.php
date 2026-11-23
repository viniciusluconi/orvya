<?php

namespace App\Modules\Reviews;

use App\Core\Validation\Schema;
use App\Core\Validation\Z;
use App\Modules\Reviews\Ai\AiProviders;
use App\Modules\Reviews\Ai\AnthropicService;
use App\Modules\Reviews\Review\ModuleReviewService;

final class Schemas
{
    /** Alvo e, do modal "Revisar", a IA, o modelo e a força (sem eles, valem os da integração Anthropic). */
    public static function startReview(): Schema
    {
        return Z::object([
            'key' => Z::string()->trim()->min(1, 'Informe o módulo ou a integração.')->max(100),
            'provider' => Z::enum(array_keys(AiProviders::REVIEW), 'Escolha uma das integrações de IA oferecidas.')->optional(),
            'model' => Z::string()->trim()->min(1, 'Escolha o modelo.')->max(100)->optional(),
            'effort' => Z::enum(array_keys(AiProviders::EFFORTS), 'Escolha um dos níveis de força oferecidos.')->optional(),
        ]);
    }

    public static function openaiKey(): Schema
    {
        return Z::object(['apiKey' => Z::string()->trim()->min(1, 'Informe a chave da API.')->max(500)]);
    }

    public static function openaiTest(): Schema
    {
        return Z::object(['connection' => Z::enum(['api', 'codex'])->optional()]);
    }

    public static function listReviews(): Schema
    {
        return Z::object([
            'page' => Z::string()->optional(),
            'pageSize' => Z::string()->optional(),
            'status' => Z::enum(array_keys(ModuleReviewService::STATUS_LABEL))->optional(),
            'target' => Z::string()->max(100)->optional(),
            'q' => Z::string()->max(200)->optional(),
        ]);
    }

    public static function diff(): Schema
    {
        return Z::object(['path' => Z::string()->min(1)->max(500)]);
    }

    public static function anthropic(): Schema
    {
        return Z::object([
            'mode' => Z::enum(array_keys(AnthropicService::MODES)),
            'model' => Z::enum(array_keys(AnthropicService::MODELS), 'Escolha um dos modelos oferecidos.'),
            'effort' => Z::enum(array_keys(AnthropicService::EFFORTS), 'Escolha um dos níveis de esforço oferecidos.'),
            'apiKey' => Z::string()->max(500)->optional()->nullable(),
            'oauthToken' => Z::string()->max(1000)->optional()->nullable(),
        ]);
    }

    public static function github(): Schema
    {
        return Z::object(['token' => Z::string()->trim()->min(1, 'Informe o token.')->max(500)]);
    }

    public static function enabled(): Schema
    {
        return Z::object(['enabled' => Z::boolean()]);
    }

    public static function gitTask(): Schema
    {
        return Z::object([
            'kind' => Z::enum(['git.status', 'git.commit', 'git.push', 'git.pull']),
            'message' => Z::string()->max(2000)->optional()->nullable(),
            'useAi' => Z::boolean()->optional(),
        ]);
    }
}
