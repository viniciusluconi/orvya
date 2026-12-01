<?php

namespace App\Modules\Support;

use App\Core\Validation\Schema;
use App\Core\Validation\Z;

/** Validação do Atendimento (Super Admin › Atendimento) e do aceite das mensagens automáticas. */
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

    /** Ajustes do atendimento: o horário da equipe em texto. */
    public static function settings(): Schema
    {
        return Z::object([
            'hours' => Z::string()->trim()->max(80, 'Use até 80 caracteres.')->optional()->nullable(),
        ]);
    }

    /** Mensagens automáticas (Super Admin): chave geral, horário, limites e, por jornada, ligada e os dias. */
    public static function outreach(): Schema
    {
        $journeys = [];
        foreach (Outreach\OutreachJourneys::JOURNEYS as $key => $j) {
            $journeys[$key] = Z::object([
                'enabled' => Z::boolean()->optional(),
                'days' => Z::array(Z::coerceNumber()->int()->min(1, 'Use dias a partir de 1.')->max($j['daysMax'] ?? 30, 'Use até '.($j['daysMax'] ?? 30).' dias.'))->max(5, 'Use até 5 dias.')->optional()->nullable(),
            ])->optional();
        }

        return Z::object([
            'enabled' => Z::boolean()->optional(),
            'startHour' => Z::coerceNumber()->int()->min(0)->max(23, 'Use uma hora de 0 a 23.')->optional(),
            'endHour' => Z::coerceNumber()->int()->min(1)->max(24, 'Use uma hora de 1 a 24.')->optional(),
            'sundays' => Z::boolean()->optional(),
            'dailyLimit' => Z::coerceNumber()->int()->min(1, 'Use pelo menos 1 mensagem por dia.')->max(5, 'Use até 5 mensagens por dia.')->optional(),
            'marketingEveryDays' => Z::coerceNumber()->int()->min(3, 'Use pelo menos 3 dias entre as mensagens de marketing.')->max(60, 'Use até 60 dias.')->optional(),
            'journeys' => Z::object($journeys)->optional(),
        ])->refine(static fn ($v) => ! isset($v['startHour'], $v['endHour']) || $v['endHour'] > $v['startHour'], ['path' => ['endHour'], 'message' => 'O fim do horário precisa ser depois do começo.']);
    }

    public static function outreachSends(): Schema
    {
        return Z::object([
            'journey' => Z::enum(array_keys(Outreach\OutreachJourneys::JOURNEYS), 'Jornada desconhecida.')->optional(),
            'limit' => Z::coerceNumber()->int()->min(10)->max(200)->default(50),
        ]);
    }

    /** Aceite das mensagens automáticas no app (true: aceita; false: recusa). */
    public static function consent(): Schema
    {
        return Z::object([
            'account' => Z::boolean()->optional()->nullable(),
            'marketing' => Z::boolean()->optional()->nullable(),
        ]);
    }

    public static function deleteContact(): Schema
    {
        return Z::object(['reason' => Z::string()->trim()->max(300)->optional()->nullable()]);
    }
}
