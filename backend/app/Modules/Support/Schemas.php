<?php

namespace App\Modules\Support;

use App\Core\Validation\Schema;
use App\Core\Validation\Z;
use App\Modules\Reviews\Ai\AnthropicService;
use App\Modules\Support\Assistant\AssistantSettings;

/** Validação do Atendimento (Super Admin › Atendimento). */
final class Schemas
{
    public static function listQuery(): Schema
    {
        return Z::object([
            'q' => Z::string()->max(100)->optional(),
            'limit' => Z::coerceNumber()->int()->min(10)->max(400)->default(40),
        ]);
    }

    /**
     * `before`: as mensagens anteriores a esse `seq`; `after`: só as novas (atualização da conversa aberta); `since`
     * (com `after`): o `since` da resposta anterior, para trazer também as mensagens já mostradas que mudaram.
     */
    public static function threadQuery(): Schema
    {
        return Z::object([
            'before' => Z::string()->regex('/^\d{1,19}$/D', 'Cursor inválido.')->optional(),
            'after' => Z::string()->regex('/^\d{1,19}$/D', 'Cursor inválido.')->optional(),
            'since' => Z::isoDatetime()->optional(),
        ]);
    }

    public static function message(): Schema
    {
        return Z::object(['text' => Z::string('Escreva a mensagem.')->trim()->min(1, 'Escreva a mensagem.')->max(4096, 'A mensagem passa de 4.096 caracteres.')]);
    }

    public static function caption(): Schema
    {
        return Z::object(['caption' => Z::string()->max(1024, 'A legenda passa de 1.024 caracteres.')->optional()->nullable()]);
    }

    public static function template(): Schema
    {
        return Z::object([
            'templateId' => Z::string('Escolha o modelo.')->min(1, 'Escolha o modelo.')->max(40),
            'values' => Z::array(Z::object(['key' => Z::string()->min(1)->max(40), 'value' => Z::string()->max(1000)->optional()->nullable()]))->max(30)->default([]),
        ]);
    }

    public static function contact(): Schema
    {
        return Z::object(['name' => Z::string()->max(120, 'Use até 120 caracteres.')->optional()->nullable()]);
    }

    public static function start(): Schema
    {
        return Z::object([
            'phone' => Z::string('Informe o celular.')->trim()->min(8, 'Informe o celular com DDD.')->max(30),
            'name' => Z::string()->trim()->max(120, 'Use até 120 caracteres.')->optional()->nullable(),
        ]);
    }

    public static function contactsQuery(): Schema
    {
        return Z::object([
            'q' => Z::string()->max(100)->optional(),
            'limit' => Z::coerceNumber()->int()->min(10)->max(400)->default(40),
        ]);
    }

    public static function quickReplies(): Schema
    {
        return Z::object([
            'replies' => Z::array(Z::object([
                'shortcut' => Z::string('Informe o atalho.')->trim()->min(1, 'Informe o atalho.')->max(30, 'Use até 30 caracteres no atalho.'),
                'text' => Z::string('Escreva o texto.')->trim()->min(1, 'Escreva o texto.')->max(4096, 'O texto passa de 4.096 caracteres.'),
            ]))->max(SupportSettings::MAX_QUICK_REPLIES, 'Use até 100 respostas rápidas.'),
        ]);
    }

    public static function settings(): Schema
    {
        return Z::object(['hours' => Z::string()->trim()->max(80, 'Use até 80 caracteres.')->optional()->nullable()]);
    }

    public static function assistant(): Schema
    {
        return Z::object([
            'enabled' => Z::boolean()->optional(),
            'model' => Z::enum(array_keys(AnthropicService::MODELS), 'Modelo desconhecido.')->optional()->nullable(),
            'effort' => Z::enum(array_keys(AssistantSettings::EFFORTS), 'Esforço desconhecido.')->optional(),
            'dailyBudgetUsd' => Z::number('Informe o teto em dólares.')->min(0, 'O teto não pode ser negativo.')->max(1000, 'Use um teto de até US$ 1.000 por dia.')->optional(),
            'instructions' => Z::string()->trim()->max(AssistantSettings::MAX_INSTRUCTIONS, 'Use até 4.000 caracteres nas orientações.')->optional()->nullable(),
        ]);
    }

    public static function deleteContact(): Schema
    {
        return Z::object(['reason' => Z::string()->trim()->max(300)->optional()->nullable()]);
    }
}
