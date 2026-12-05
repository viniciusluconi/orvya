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
            // Filtros da lista (como os do Chatwoot): todas, aguardando a equipe, minhas e adiadas; e por etiqueta.
            'filter' => Z::enum(['all', 'waiting', 'mine', 'snoozed'])->default('all'),
            'label' => Z::string()->max(40)->optional(),
            'inbox' => Z::string()->max(40)->optional(),
        ]);
    }

    /** Etiquetas da equipe: a lista inteira é salva de uma vez (sem `id` cria; o que sumir da lista é apagado). */
    public static function labels(): Schema
    {
        return Z::object([
            'labels' => Z::array(Z::object([
                'id' => Z::string()->max(40)->optional()->nullable(),
                'name' => Z::string('Informe o nome.')->trim()->min(1, 'Informe o nome.')->max(40, 'Use até 40 caracteres no nome.'),
                'color' => Z::string()->regex('/^#[0-9a-fA-F]{6}$/D', 'Cor inválida.'),
            ]))->max(SupportOrganizer::MAX_LABELS, 'Use até 50 etiquetas.'),
        ]);
    }

    /** Etiquetas da conversa (a lista inteira). */
    public static function conversationLabels(): Schema
    {
        return Z::object(['labelIds' => Z::array(Z::string()->max(40))->max(SupportOrganizer::MAX_LABELS)]);
    }

    /** Nota interna: o texto (as @menções vêm no texto, pelo nome de quem atende). */
    public static function note(): Schema
    {
        return Z::object(['text' => Z::string('Escreva a nota.')->trim()->min(1, 'Escreva a nota.')->max(4096, 'A nota passa de 4.096 caracteres.')]);
    }

    /** Adiar até uma data e hora (no futuro, até 90 dias) ou reativar (`until` vazio). */
    public static function snooze(): Schema
    {
        return Z::object(['until' => Z::isoDatetime()->optional()->nullable()]);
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

    /** Relatórios: período em dias (7, 30 ou 90) e canal (vazio: todos). */
    public static function reportsQuery(): Schema
    {
        return Z::object([
            'days' => Z::coerceNumber()->int()->refine(static fn ($v) => in_array($v, [7, 30, 90], true), 'Use 7, 30 ou 90 dias.')->default(30),
            'channel' => Z::string()->regex('/^[A-Z_]{1,20}$/D', 'Canal inválido.')->optional(),
        ]);
    }

    public static function deleteContact(): Schema
    {
        return Z::object(['reason' => Z::string()->trim()->max(300)->optional()->nullable()]);
    }

    // ---------------------------------------------------------------- caixas de entrada e widget

    /** Nova caixa de website. */
    public static function inboxCreate(): Schema
    {
        return Z::object([
            'name' => Z::string('Informe o nome.')->trim()->min(1, 'Informe o nome.')->max(60, 'Use até 60 caracteres.'),
            'allowedDomains' => Z::array(Z::string()->max(200))->max(30, 'Use até 30 domínios.')->optional(),
            'settings' => Z::record(Z::string()->max(40), Z::any())->optional(),
        ]);
    }

    /** Edição da caixa (na do WhatsApp, só o nome). */
    public static function inboxUpdate(): Schema
    {
        return Z::object([
            'name' => Z::string('Informe o nome.')->trim()->min(1, 'Informe o nome.')->max(60, 'Use até 60 caracteres.')->optional(),
            'enabled' => Z::boolean()->optional(),
            'hmacMandatory' => Z::boolean()->optional(),
            'allowMobileWebview' => Z::boolean()->optional(),
            'allowedDomains' => Z::array(Z::string()->max(200))->max(30, 'Use até 30 domínios.')->optional(),
            'settings' => Z::record(Z::string()->max(40), Z::any())->optional(),
            'captainAssistantId' => Z::string()->max(40)->optional()->nullable(),
        ]);
    }

    /** Dados do contato no widget (formulário inicial e `setUser`). */
    private static function widgetContactShape(): array
    {
        return [
            'name' => Z::string()->trim()->max(80, 'Use até 80 caracteres.')->optional()->nullable(),
            'email' => Z::string()->trim()->max(200)->email('E-mail inválido.')->optional()->nullable(),
            'phone' => Z::string()->trim()->max(30)->optional()->nullable(),
        ];
    }

    public static function widgetContact(): Schema
    {
        return Z::object(self::widgetContactShape());
    }

    /** `setUser` do SDK: identificador (até 120), o HMAC em hex e os atributos (até 50, valores simples). */
    public static function widgetSetUser(): Schema
    {
        return Z::object(self::widgetContactShape() + [
            'identifier' => Z::string('Informe o identificador.')->trim()->min(1, 'Informe o identificador.')->max(120),
            'identifierHash' => Z::string()->regex('/^[0-9a-fA-F]{64}$/D', 'HMAC inválido.')->optional()->nullable(),
            'customAttributes' => Z::record(Z::string()->regex('/^[A-Za-z0-9_.-]{1,40}$/D'), Z::union([Z::string()->max(500), Z::number(), Z::boolean(), Z::null()]))->optional()->nullable(),
        ]);
    }

    public static function widgetMessage(): Schema
    {
        return Z::object([
            'text' => Z::string()->max(4096, 'A mensagem passa de 4.096 caracteres.')->optional()->nullable(),
            'replyId' => Z::string()->regex('/^[A-Za-z0-9:_-]{1,80}$/D')->optional()->nullable(),
            'page' => Z::string()->max(2000)->optional()->nullable(),
            'locale' => Z::string()->max(20)->optional()->nullable(),
            'contact' => Z::object(self::widgetContactShape())->optional()->nullable(),
        ]);
    }

    /** Reação a uma mensagem: um emoji, ou nulo para tirar. */
    public static function reaction(): Schema
    {
        return Z::object([
            'messageId' => Z::string()->regex('/^[A-Za-z0-9_-]{1,40}$/D', 'Mensagem inválida.')->optional(),
            'emoji' => Z::string()->max(16, 'Escolha um emoji.')->optional()->nullable(),
        ]);
    }

    public static function widgetPoll(): Schema
    {
        return Z::object([
            'after' => Z::string()->regex('/^\d{1,19}$/D', 'Cursor inválido.')->optional(),
            'before' => Z::string()->regex('/^\d{1,19}$/D', 'Cursor inválido.')->optional(),
        ]);
    }

    public static function widgetTyping(): Schema
    {
        return Z::object(['typing' => Z::boolean()]);
    }
}
