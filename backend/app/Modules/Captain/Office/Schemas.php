<?php

namespace App\Modules\Captain\Office;

use App\Core\Validation\Schema;
use App\Core\Validation\Z;

/** Validação do Assistente no app dos escritórios e da política no Super Admin. */
final class Schemas
{
    public static function account(): Schema
    {
        return Z::object([
            'features' => Z::object([
                'editor' => Z::boolean()->optional(),
                'publications' => Z::boolean()->optional(),
                'matters' => Z::boolean()->optional(),
                'copilot' => Z::boolean()->optional(),
                'knowledge' => Z::boolean()->optional(),
                'research' => Z::boolean()->optional(),
                'triage' => Z::boolean()->optional(),
            ])->optional(),
            'members' => Z::enum(['ALL', 'ADMINS'], 'Opção inválida.')->optional(),
            'monthlyCreditLimit' => Z::coerceNumber()->int()->min(1, 'Use pelo menos 1 crédito.')->max(10_000_000)->optional()->nullable(),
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
            // O processo a que o texto pertence. As versões anteriores do app não o enviam.
            'matterId' => Z::string()->max(40)->optional()->nullable(),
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
            // A página aberta na tela ao enviar: o endereço (sem o domínio) e a cobrança aberta em janela, que não tem
            // endereço. Vem do navegador: quem confere o registro e o acesso a ele é o OfficePage.
            'page' => Z::object([
                'path' => Z::string()->max(500),
                'full' => Z::boolean()->optional(),
                'record' => Z::object([
                    'type' => Z::enum(['charge'], 'Registro inválido.'),
                    'id' => Z::string()->min(1)->max(80),
                    'accountId' => Z::string()->max(40)->optional()->nullable(),
                ])->optional()->nullable(),
            ])->optional()->nullable(),
            // Análise profunda (o botão ao lado do + ou /analisar): a resposta vai para a rota Forte.
            'deep' => Z::boolean()->optional(),
        ]);
    }

    /** Decisão sobre cada alteração pedida pelo Assistente numa resposta (o cartão de confirmação). */
    public static function chatDecision(): Schema
    {
        return Z::object([
            'decisions' => Z::array(Z::object([
                'callId' => Z::string()->trim()->min(1)->max(120),
                'approved' => Z::boolean(),
            ]))->min(1, 'Informe a decisão de cada alteração.')->max(OfficeChat::MAX_PENDING),
        ]);
    }

    public static function chatUpdate(): Schema
    {
        return Z::object([
            'title' => Z::string('Informe o título.')->trim()->min(1, 'Informe o título.')->max(120, 'Use até 120 caracteres.')->optional(),
            'pinned' => Z::boolean()->optional(),
        ]);
    }

    public static function chatFileSave(): Schema
    {
        return Z::object([
            'matterId' => Z::string()->max(40)->optional()->nullable(),
            'contactId' => Z::string()->max(40)->optional()->nullable(),
            'title' => Z::string()->trim()->max(190)->optional()->nullable(),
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

    /** Modelo e inteligência de uma rota; a inteligência vazia usa o padrão do modelo. */
    private static function route(): Schema
    {
        return Z::object([
            'model' => Z::enum(app(OfficePolicy::class)->models(), 'Modelo inválido.'),
            'effort' => Z::enum(OfficePolicy::EFFORTS, 'Inteligência inválida.')->optional()->nullable(),
        ]);
    }

    public static function policy(): Schema
    {
        $price = Z::coerceNumber()->min(0)->max(10_000);
        $prices = [];
        foreach (app(OfficePolicy::class)->models() as $model) {
            $prices[$model] = Z::object(array_fill_keys(OfficePolicy::PRICE_KINDS, $price))->optional();
        }

        return Z::object([
            'enabled' => Z::boolean()->optional(),
            'routes' => Z::object([
                OfficePolicy::STANDARD => self::route()->optional(),
                OfficePolicy::STRONG => self::route()->optional(),
                OfficePolicy::LIGHT => self::route()->optional(),
                OfficePolicy::PUBLICATIONS => self::route()->optional(),
                OfficePolicy::FALLBACK => self::route()->optional()->nullable(),
            ])->optional(),
            'prices' => Z::object($prices)->optional(),
            'credit' => Z::object([
                'valueCents' => Z::coerceNumber()->int()->min(1, 'O crédito vale pelo menos 1 centavo.')->max(100_000)->optional(),
                'marginPct' => Z::coerceNumber()->int()->min(0)->max(1_000)->optional(),
                'usdBrl' => Z::coerceNumber()->min(0.01, 'Informe o câmbio.')->max(1_000)->optional(),
                'minPerQuestion' => Z::coerceNumber()->min(0)->max(10_000)->optional(),
            ])->optional(),
            'defaultCredits' => Z::coerceNumber()->int()->min(0)->max(10_000_000)->optional(),
            'defaultDocuments' => Z::coerceNumber()->int()->min(1)->max(100_000)->optional(),
            'defaultAssistants' => Z::coerceNumber()->int()->min(1)->max(1_000)->optional(),
            'plans' => Z::array(Z::object([
                'id' => Z::string()->min(1),
                'enabled' => Z::boolean(),
                'credits' => Z::coerceNumber()->int()->min(0)->max(10_000_000),
                'documents' => Z::coerceNumber()->int()->min(1)->max(100_000)->optional(),
                'assistants' => Z::coerceNumber()->int()->min(1)->max(1_000)->optional(),
            ]))->max(200)->optional(),
        ]);
    }
}
