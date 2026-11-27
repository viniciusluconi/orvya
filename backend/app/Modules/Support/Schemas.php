<?php

namespace App\Modules\Support;

use App\Core\Validation\Schema;
use App\Core\Validation\Z;
use App\Modules\Reviews\Ai\AnthropicService;
use App\Modules\Reviews\Ai\OpenAiService;
use App\Modules\Support\Assistant\AssistantSettings;
use App\Modules\Support\Site\SiteChatService;
use App\Modules\Support\Site\SiteChatSettings;
use DateTimeZone;

/** Validação do Atendimento (Super Admin › Atendimento) e do chat do site (pelo servidor do site). */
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

    /** Ajustes do atendimento: o horário da equipe em texto e, com `siteChat`, o chat do site (ligado, agenda e IA). */
    public static function settings(): Schema
    {
        $day = 'Use dias de 1 (segunda) a 7 (domingo).';

        return Z::object([
            'hours' => Z::string()->trim()->max(80, 'Use até 80 caracteres.')->optional()->nullable(),
            'siteChat' => Z::object([
                'enabled' => Z::boolean()->optional(),
                'days' => Z::array(Z::coerceNumber()->int($day)->min(1, $day)->max(7, $day))->min(1, 'Escolha pelo menos um dia.')->max(7, 'Escolha até 7 dias.')->optional(),
                'start' => Z::string()->regex(SiteChatSettings::TIME, 'Use o horário no formato 09:00.')->optional(),
                'end' => Z::string()->regex(SiteChatSettings::TIME, 'Use o horário no formato 18:00.')->optional(),
                'timezone' => Z::string()->refine(static fn ($tz) => in_array($tz, DateTimeZone::listIdentifiers(), true), 'Fuso horário desconhecido.')->optional(),
                // Respostas com IA no site (o assistente do Atendimento), desligadas por padrão.
                'assistant' => Z::boolean()->optional(),
                // O mesmo chat dentro do app (ícone no canto), desligado por padrão.
                'app' => Z::boolean()->optional(),
            ])->refine(static fn ($v) => ! isset($v['start'], $v['end']) || $v['end'] > $v['start'], ['path' => ['end'], 'message' => 'O fim do horário precisa ser depois do começo.'])->optional(),
        ]);
    }

    // ---------------------------------------------------------------- chat do site (servidor do site, com a chave)

    /**
     * Começo da conversa no chat do site. A mensagem é conferida de novo depois de limpa (1 a 1.000 caracteres, até 3
     * links); a página fora do formato de caminho é descartada sem recusar a mensagem; `website` é o campo isca.
     * O site identifica o visitante pelo telefone. Clientes anteriores podem enviar o e-mail como forma de contato.
     * O serviço exige ao menos um dos dois campos e normaliza o telefone antes de consumir a prova de trabalho.
     */
    public static function siteChatStart(): Schema
    {
        return Z::object([
            'name' => Z::string('Informe o nome em texto.')->trim()->max(80, 'Use até 80 caracteres no nome.')->optional()->nullable(),
            'email' => Z::string('Informe o e-mail.')->trim()->toLowerCase()->min(1, 'Informe o e-mail.')->max(160, 'Use até 160 caracteres no e-mail.')->email('Informe um e-mail válido.')->optional()->nullable(),
            'account' => Z::enum(SiteChatService::ACCOUNTS, 'Escolha uma das opções.')->optional()->nullable(),
            'phone' => Z::string('Informe o telefone.')->trim()->max(30, 'Confira o telefone: use o DDD e o número.')->optional()->nullable(),
            'message' => Z::string('Escreva a mensagem.')->max(4000, 'A mensagem passa de 1.000 caracteres.'),
            'page' => Z::any()->optional(),
            'website' => Z::any()->optional(),
            'altcha' => Z::string('Confirme que você não é um robô.')->min(10, 'Confirme que você não é um robô.')->max(2000, 'Confirme que você não é um robô.'),
        ]);
    }

    /** Começo do atendimento pelo chat dentro do app: o telefone (o nome e o e-mail são os da conta logada) e a mensagem. */
    public static function appChatStart(): Schema
    {
        return Z::object([
            'phone' => Z::string('Informe o telefone.')->trim()->min(1, 'Informe o telefone.')->max(30, 'Confira o telefone: use o DDD e o número.'),
            'message' => Z::string('Escreva a mensagem.')->max(4000, 'A mensagem passa de 1.000 caracteres.'),
            'page' => Z::any()->optional(),
        ]);
    }

    /** Consulta do visitante: as mensagens com `seq` maior que `after` (padrão 0). */
    public static function siteChatPoll(): Schema
    {
        return Z::object(['after' => Z::string()->regex('/^\d{1,18}$/D', 'Cursor inválido.')->optional()]);
    }

    /** Mensagem do visitante numa conversa já começada (conferida de novo depois de limpa). */
    public static function siteChatMessage(): Schema
    {
        return Z::object([
            'text' => Z::string('Escreva a mensagem.')->max(4000, 'A mensagem passa de 1.000 caracteres.'),
            'website' => Z::any()->optional(),
        ]);
    }

    public static function assistant(): Schema
    {
        return Z::object([
            'enabled' => Z::boolean()->optional(),
            'provider' => Z::enum(array_keys(AssistantSettings::PROVIDERS), 'Provedor de IA desconhecido.')->optional(),
            'model' => Z::enum([...array_keys(AnthropicService::MODELS), ...array_keys(OpenAiService::models('api'))], 'Modelo desconhecido.')->optional()->nullable(),
            'effort' => Z::enum(array_keys(AssistantSettings::EFFORTS), 'Esforço desconhecido.')->optional(),
            'dailyBudgetUsd' => Z::number('Informe o teto em dólares.')->min(0, 'O teto não pode ser negativo.')->max(1000, 'Use um teto de até US$ 1.000 por dia.')->optional(),
            'instructions' => Z::string()->trim()->max(AssistantSettings::MAX_INSTRUCTIONS, 'Use até 4.000 caracteres nas orientações.')->optional()->nullable(),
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
