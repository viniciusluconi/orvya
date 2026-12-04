<?php

namespace App\Modules\Support\Inbox;

use App\Models\SupportInbox;
use Illuminate\Support\Carbon;
use Throwable;

/**
 * Ajustes de uma caixa de website (o widget), com os padrões do Chatwoot: aparência, boas-vindas, mensagem de saudação,
 * tempo de resposta, formulário inicial, avaliação, horário de atendimento e a mensagem fora do horário.
 */
final class InboxSettings
{
    public const REPLY_TIMES = ['in_a_few_minutes', 'in_a_few_hours', 'in_a_day'];

    public const REPLY_TIME_LABELS = ['in_a_few_minutes' => 'Normalmente responde em alguns minutos', 'in_a_few_hours' => 'Normalmente responde em algumas horas', 'in_a_day' => 'Normalmente responde em um dia'];

    public const FIELD_MODES = ['off', 'optional', 'required'];

    public const DAYS = ['0', '1', '2', '3', '4', '5', '6'];

    public const DEFAULTS = [
        'color' => '#1f93ff',
        'position' => 'right',
        'launcher' => 'standard',
        'launcherTitle' => 'Fale conosco',
        'welcomeTitle' => 'Olá! 👋',
        'welcomeTagline' => 'Estamos aqui para ajudar. Pergunte o que quiser.',
        'greetingEnabled' => false,
        'greetingMessage' => '',
        'replyTime' => 'in_a_few_minutes',
        'preChat' => ['enabled' => false, 'message' => 'Antes de começar, conte quem é você.', 'name' => 'optional', 'email' => 'required', 'phone' => 'off'],
        'csat' => true,
        'attachments' => true,
        'endConversation' => true,
        'hours' => [
            'enabled' => false,
            'timezone' => 'America/Sao_Paulo',
            'days' => [
                '1' => ['09:00', '18:00'], '2' => ['09:00', '18:00'], '3' => ['09:00', '18:00'], '4' => ['09:00', '18:00'], '5' => ['09:00', '18:00'],
            ],
        ],
        'awayMessage' => 'No momento estamos fora do horário de atendimento. Deixe a sua mensagem que respondemos assim que voltarmos.',
        // O identificador confirmado pelo HMAC é o id do usuário do Orvya (a caixa do app.orvya.net): liga o contato a ele.
        'linkOrvyaUsers' => false,
    ];

    /**
     * Ajustes completos (os que faltam vêm dos padrões; valores fora do lugar também).
     *
     * @return array<string, mixed>
     */
    public static function of(SupportInbox $inbox): array
    {
        return self::normalize(is_array($inbox->settings) ? $inbox->settings : []);
    }

    /**
     * @param  array<string, mixed>  $raw
     * @return array<string, mixed>
     */
    public static function normalize(array $raw): array
    {
        $d = self::DEFAULTS;
        $text = static fn (string $key, int $max) => is_string($raw[$key] ?? null) ? mb_substr(trim($raw[$key]), 0, $max) : $d[$key];
        $bool = static fn (string $key) => is_bool($raw[$key] ?? null) ? $raw[$key] : $d[$key];
        $pre = is_array($raw['preChat'] ?? null) ? $raw['preChat'] : [];
        $mode = static fn (string $field) => in_array($pre[$field] ?? null, self::FIELD_MODES, true) ? $pre[$field] : $d['preChat'][$field];
        $hours = is_array($raw['hours'] ?? null) ? $raw['hours'] : (is_object($raw['hours'] ?? null) ? get_object_vars($raw['hours']) : []);
        $days = [];
        $rawDays = $hours['days'] ?? null;
        $rawDays = is_object($rawDays) ? get_object_vars($rawDays) : $rawDays;
        foreach (is_array($rawDays) ? $rawDays : $d['hours']['days'] as $day => $range) {
            $day = (string) $day;
            if (in_array($day, self::DAYS, true) && is_array($range) && count($range) === 2 && self::time($range[0]) && self::time($range[1]) && $range[0] < $range[1]) {
                $days[$day] = [$range[0], $range[1]];
            }
        }
        ksort($days);
        $timezone = is_string($hours['timezone'] ?? null) && in_array($hours['timezone'], timezone_identifiers_list(), true) ? $hours['timezone'] : $d['hours']['timezone'];

        return [
            'color' => is_string($raw['color'] ?? null) && preg_match('/^#[0-9a-fA-F]{6}$/D', $raw['color']) ? strtolower($raw['color']) : $d['color'],
            'position' => in_array($raw['position'] ?? null, ['left', 'right'], true) ? $raw['position'] : $d['position'],
            'launcher' => in_array($raw['launcher'] ?? null, ['standard', 'expanded_bubble'], true) ? $raw['launcher'] : $d['launcher'],
            'launcherTitle' => $text('launcherTitle', 40) ?: $d['launcherTitle'],
            'welcomeTitle' => $text('welcomeTitle', 80),
            'welcomeTagline' => $text('welcomeTagline', 300),
            'greetingEnabled' => $bool('greetingEnabled'),
            'greetingMessage' => $text('greetingMessage', 1000),
            'replyTime' => in_array($raw['replyTime'] ?? null, self::REPLY_TIMES, true) ? $raw['replyTime'] : $d['replyTime'],
            'preChat' => [
                'enabled' => is_bool($pre['enabled'] ?? null) ? $pre['enabled'] : $d['preChat']['enabled'],
                'message' => is_string($pre['message'] ?? null) ? mb_substr(trim($pre['message']), 0, 300) : $d['preChat']['message'],
                'name' => $mode('name'),
                'email' => $mode('email'),
                'phone' => $mode('phone'),
            ],
            'csat' => $bool('csat'),
            'attachments' => $bool('attachments'),
            'endConversation' => $bool('endConversation'),
            'hours' => ['enabled' => is_bool($hours['enabled'] ?? null) ? $hours['enabled'] : $d['hours']['enabled'], 'timezone' => $timezone, 'days' => (object) $days],
            'awayMessage' => $text('awayMessage', 1000),
            'linkOrvyaUsers' => $bool('linkOrvyaUsers'),
        ];
    }

    private static function time(mixed $value): bool
    {
        return is_string($value) && preg_match('/^(?:[01]\d|2[0-3]):[0-5]\d$/D', $value) === 1;
    }

    /** Dentro do horário de atendimento da caixa (sem horário ligado, sempre). */
    public static function online(SupportInbox $inbox, ?Carbon $at = null): bool
    {
        $hours = self::of($inbox)['hours'];
        if (! $hours['enabled']) {
            return true;
        }
        try {
            $local = ($at ?? Carbon::now())->copy()->setTimezone($hours['timezone']);
        } catch (Throwable) {
            return true;
        }
        $range = ((array) $hours['days'])[(string) $local->dayOfWeek] ?? null;
        if (! $range) {
            return false;
        }
        $now = $local->format('H:i');

        return $now >= $range[0] && $now < $range[1];
    }
}
