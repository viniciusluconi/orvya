<?php

namespace App\Modules\Captain\Office;

use App\Core\Shared\Schemas\Common;
use App\Core\Validation\Schema;
use App\Core\Validation\Z;
use App\Modules\Subscription\Schemas as SubscriptionSchemas;

/** Validação do Captain no app dos escritórios e da política no Super Admin. */
final class Schemas
{
    public static function account(): Schema
    {
        return Z::object([
            'provider' => Z::enum(OfficePolicy::PROVIDERS, 'Conta de IA inválida.')->optional(),
            'model' => Z::string()->max(80)->optional()->nullable(),
            'features' => Z::object([
                'editor' => Z::boolean()->optional(),
                'publications' => Z::boolean()->optional(),
                'matters' => Z::boolean()->optional(),
                'copilot' => Z::boolean()->optional(),
            ])->optional(),
            'members' => Z::enum(['ALL', 'ADMINS'], 'Opção inválida.')->optional(),
            'monthlyActionLimit' => Z::coerceNumber()->int()->min(1, 'Use pelo menos 1 ação.')->max(1_000_000)->optional()->nullable(),
        ]);
    }

    public static function claudeKey(): Schema
    {
        return Z::object([
            'apiKey' => Z::string('Cole a chave.')->trim()->regex('/^sk-ant-[A-Za-z0-9_\-]{10,300}$/D', 'Chave da API da Anthropic inválida: começa com sk-ant-.'),
        ]);
    }

    public static function chatgptFinish(): Schema
    {
        return Z::object([
            'code' => Z::string('Cole o código.')->trim()->min(4, 'Cole o código.')->max(4000),
            'state' => Z::string()->trim()->min(10)->max(200),
        ]);
    }

    public static function usageQuery(): Schema
    {
        return Z::object(['month' => Z::string()->regex('/^\d{4}-(0[1-9]|1[0-2])$/D', 'Mês inválido.')->optional()]);
    }

    public static function rewrite(): Schema
    {
        return Z::object([
            'operation' => Z::enum(OfficeTasks::OPERATIONS, 'Operação inválida.'),
            'text' => Z::string('Escreva o texto.')->trim()->min(1, 'Escreva o texto.')->max(20000, 'Use até 20.000 caracteres.'),
        ]);
    }

    public static function copilot(): Schema
    {
        return Z::object([
            'message' => Z::string('Escreva a pergunta.')->trim()->min(1, 'Escreva a pergunta.')->max(4000, 'Use até 4.000 caracteres.'),
            'history' => Z::array(Z::object([
                'role' => Z::enum(['user', 'assistant']),
                'content' => Z::string()->max(8000),
            ]))->max(20)->optional(),
        ]);
    }

    public static function chatMessage(): Schema
    {
        return Z::object([
            'chatId' => Z::string()->max(40)->optional()->nullable(),
            'content' => Z::string()->max(8000, 'Use até 8.000 caracteres.')->optional(),
            'mentions' => Z::array(Z::object([
                'type' => Z::enum(OfficeChat::MENTION_TYPES, 'Item inválido.'),
                'id' => Z::string()->min(1)->max(40),
            ]))->max(6, 'Cite até 6 itens por mensagem.')->optional(),
            'skill' => Z::enum(array_keys(OfficeChat::SKILLS), 'Habilidade inválida.')->optional()->nullable(),
            'regenerate' => Z::boolean()->optional(),
        ]);
    }

    public static function chatUpdate(): Schema
    {
        return Z::object([
            'title' => Z::string('Informe o título.')->trim()->min(1, 'Informe o título.')->max(120, 'Use até 120 caracteres.')->optional(),
            'pinned' => Z::boolean()->optional(),
        ]);
    }

    public static function chatQuery(): Schema
    {
        return Z::object(['q' => Z::string()->max(100)->optional()]);
    }

    public static function mentionsQuery(): Schema
    {
        return Z::object(['q' => Z::string()->max(100)->optional(), 'type' => Z::enum(OfficeChat::MENTION_TYPES, 'Tipo inválido.')->optional()]);
    }

    public static function policy(): Schema
    {
        return Z::object([
            'enabled' => Z::boolean()->optional(),
            'providers' => Z::object([
                'CAPTAIN' => Z::boolean()->optional(),
                'CHATGPT' => Z::boolean()->optional(),
                'CLAUDE' => Z::boolean()->optional(),
            ])->optional(),
            'model' => Z::enum(OfficePolicy::CLAUDE_MODELS, 'Modelo inválido.')->optional(),
            'extraActionCents' => Z::coerceNumber()->int()->min(0)->max(100_000)->optional(),
            'defaultIncludedActions' => Z::coerceNumber()->int()->min(0)->max(1_000_000)->optional(),
            'plans' => Z::array(Z::object([
                'id' => Z::string()->min(1),
                'enabled' => Z::boolean(),
                'includedActions' => Z::coerceNumber()->int()->min(0)->max(1_000_000),
            ]))->max(200)->optional(),
        ]);
    }

    public static function invoice(): Schema
    {
        return Z::object([
            'month' => Z::string()->regex('/^\d{4}-(0[1-9]|1[0-2])$/D', 'Mês inválido.'),
            'dueDate' => Common::isoDate(),
            'billingType' => Z::enum(SubscriptionSchemas::BILLING_TYPES, 'Selecione PIX, boleto ou cartão de crédito.')->default(SubscriptionSchemas::DEFAULT_BILLING_TYPE),
        ]);
    }
}
