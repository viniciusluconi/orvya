<?php

namespace App\Modules\Support\Site;

use App\Core\Errors\Errors;
use App\Core\Services\SettingsService;
use App\Modules\Support\Assistant\AssistantSettings;
use DateTimeZone;
use Illuminate\Support\Carbon;

/**
 * Ajustes do chat do site em GlobalSetting (`support.siteChat`), salvos em Super Admin › Atendimento › Ajustes do
 * atendimento: ligado (padrão desligado, como tudo o que é novo e externo), a agenda da equipe no chat (dias da
 * semana, 1 = segunda … 7 = domingo; começo e fim em HH:MM; fuso) e `assistant`, as respostas com IA no site (padrão
 * desligado; o mesmo assistente do WhatsApp, em Atendimento › Assistente de IA). `online` é o chat ligado e agora
 * dentro da agenda; o texto do horário mostrado ao visitante é o do atendimento (`SupportSettings::hours()`). `app`: o
 * mesmo chat dentro do app (o ícone no canto, para quem está logado), que só vale com o chat do site ligado (padrão
 * desligado).
 */
class SiteChatSettings
{
    public const KEY = 'support.siteChat';

    public const DEFAULTS = ['enabled' => false, 'days' => [1, 2, 3, 4, 5], 'start' => '09:00', 'end' => '18:00', 'timezone' => 'America/Sao_Paulo', 'assistant' => false, 'app' => false];

    public const TIME = '/^([01]\d|2[0-3]):[0-5]\d$/D';

    public function __construct(private SettingsService $settings) {}

    /** @return array{enabled: bool, days: list<int>, start: string, end: string, timezone: string, assistant: bool, app: bool} */
    public function get(): array
    {
        $saved = $this->settings->get(self::KEY);

        return self::normalize(is_array($saved) ? $saved : []);
    }

    public function enabled(): bool
    {
        return $this->get()['enabled'];
    }

    /** O chat dentro do app: a chave `app` e o chat do site ligado (é o mesmo canal). */
    public function appEnabled(): bool
    {
        $s = $this->get();

        return $s['enabled'] && $s['app'];
    }

    /** A chave das respostas com IA no site (sozinha não basta: o assistente precisa estar ligado e pronto). */
    public function assistant(): bool
    {
        return $this->get()['assistant'];
    }

    /**
     * A IA responde o chat do site agora: chat ligado, a chave da IA no site ligada e o assistente ligado, pronto e
     * dentro do teto do dia (AssistantSettings::active, o mesmo do WhatsApp).
     */
    public function assistantActive(): bool
    {
        $s = $this->get();

        return $s['enabled'] && $s['assistant'] && app(AssistantSettings::class)->active();
    }

    /** Ligado e, agora, num dia e num horário da agenda (o fim não entra: até 18:00 é até 17:59). */
    public function online(?Carbon $now = null): bool
    {
        $s = $this->get();
        if (! $s['enabled']) {
            return false;
        }
        $local = ($now ?? Carbon::now())->copy()->setTimezone($s['timezone']);
        $time = $local->format('H:i');

        return in_array($local->dayOfWeekIso, $s['days'], true) && $time >= $s['start'] && $time < $s['end'];
    }

    /**
     * Salva só o que veio (o resto fica como estava). Devolve o antes e o depois, para a auditoria.
     *
     * @param  array{enabled?: bool, days?: list<int>, start?: string, end?: string, timezone?: string, assistant?: bool, app?: bool}  $input
     * @return array{before: array<string, mixed>, after: array<string, mixed>}
     */
    public function save(array $input, ?string $by = null): array
    {
        $before = $this->get();
        $after = self::normalize(array_intersect_key($input, self::DEFAULTS) + $before);
        if ($after['end'] <= $after['start']) {
            throw Errors::field('siteChat.end', 'O fim do horário precisa ser depois do começo.');
        }
        $this->settings->set(self::KEY, $after, $by);

        return ['before' => $before, 'after' => $after];
    }

    /**
     * @param  array<string, mixed>  $v
     * @return array{enabled: bool, days: list<int>, start: string, end: string, timezone: string, assistant: bool, app: bool}
     */
    private static function normalize(array $v): array
    {
        $days = [];
        foreach (is_array($v['days'] ?? null) ? $v['days'] : [] as $d) {
            if (is_numeric($d) && (int) $d >= 1 && (int) $d <= 7) {
                $days[(int) $d] = (int) $d;
            }
        }
        ksort($days);
        $time = static fn (mixed $t, string $fallback): string => is_string($t) && preg_match(self::TIME, $t) ? $t : $fallback;
        $tz = $v['timezone'] ?? null;

        return [
            'enabled' => ($v['enabled'] ?? false) === true,
            'days' => $days ? array_values($days) : self::DEFAULTS['days'],
            'start' => $time($v['start'] ?? null, self::DEFAULTS['start']),
            'end' => $time($v['end'] ?? null, self::DEFAULTS['end']),
            'timezone' => is_string($tz) && in_array($tz, DateTimeZone::listIdentifiers(), true) ? $tz : self::DEFAULTS['timezone'],
            'assistant' => ($v['assistant'] ?? false) === true,
            'app' => ($v['app'] ?? false) === true,
        ];
    }
}
