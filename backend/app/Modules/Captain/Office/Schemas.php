<?php

namespace App\Modules\Captain\Office;

use App\Core\Shared\Schemas\Common;
use App\Core\Validation\Schema;
use App\Core\Validation\Z;
use App\Modules\Captain\CliLogin;
use App\Modules\Subscription\Schemas as SubscriptionSchemas;

/** Validação do Amicus no app dos escritórios e da política no Super Admin. */
final class Schemas
{
    public static function account(): Schema
    {
        return Z::object([
            'provider' => Z::enum(OfficePolicy::PROVIDERS, 'Conta de IA inválida.')->optional(),
            'model' => Z::string()->max(80)->optional()->nullable(),
            'effort' => Z::enum(OfficePolicy::EFFORTS, 'Inteligência inválida.')->optional()->nullable(),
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
            'apiKey' => Z::string('Cole a chave.')->trim()->regex('/^sk-ant-[A-Za-z0-9_\-]{10,300}$/D', 'Token do Claude Code inválido: começa com sk-ant-oat.'),
        ]);
    }

    public static function cliLogin(): Schema
    {
        return Z::object(['provider' => Z::enum(CliLogin::PROVIDERS, 'Conta inválida.')]);
    }

    public static function cliLoginCode(): Schema
    {
        return Z::object(['code' => Z::string('Cole o código.')->trim()->min(4, 'Cole o código.')->max(2000)]);
    }

    public static function chatgptCodex(): Schema
    {
        return Z::object([
            'auth' => Z::string('Cole o conteúdo do auth.json do Codex.')->trim()->min(20, 'Cole o conteúdo do auth.json do Codex.')->max(20000, 'O conteúdo colado é grande demais para um auth.json do Codex.'),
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
            // Anexos em base64 (até 10 MB por arquivo, ~13,4 milhões de caracteres); tipos e tamanhos em OfficeChatAttachments.
            'attachments' => Z::array(Z::object([
                'name' => Z::string()->max(255),
                'type' => Z::string()->max(100),
                'data' => Z::string()->min(1)->max(14_000_000, 'Arquivo grande demais.'),
            ]))->max(OfficeChatAttachments::MAX_FILES, 'Anexe até '.OfficeChatAttachments::MAX_FILES.' arquivos por mensagem.')->optional(),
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
            'effort' => Z::enum(OfficePolicy::EFFORTS, 'Inteligência inválida.')->optional(),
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
