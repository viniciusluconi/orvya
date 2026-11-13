<?php

namespace App\Modules\Support\Outreach;

use App\Core\Services\SettingsService;
use App\Modules\Support\SupportChannels;
use Illuminate\Support\Carbon;
use Throwable;

/**
 * Ajustes das mensagens automáticas (GlobalSetting `support.outreach`): a chave geral (desligada por padrão), o horário
 * de envio (horário de Brasília, sem domingos por padrão), os limites de frequência por número e, por jornada, ligada
 * ou desligada e os dias. As jornadas de conta e cobrança vêm ligadas (valem quando a chave geral for ligada); as de
 * marketing vêm desligadas.
 */
final class OutreachSettings
{
    public const SETTING = 'support.outreach';

    public const TZ = 'America/Sao_Paulo';

    public const DEFAULTS = ['enabled' => false, 'startHour' => 9, 'endHour' => 20, 'sundays' => false, 'dailyLimit' => 2, 'marketingEveryDays' => 7];

    public function __construct(private SettingsService $settings, private SupportChannels $channels) {}

    /**
     * @return array{enabled: bool, startHour: int, endHour: int, sundays: bool, dailyLimit: int, marketingEveryDays: int, journeys: array<string, array{enabled: bool, days: list<int>|null}>}
     */
    public function get(): array
    {
        $v = $this->settings->get(self::SETTING, []);
        $v = is_array($v) ? $v : [];
        $int = static fn (string $key, int $min, int $max) => isset($v[$key]) && is_numeric($v[$key]) ? max($min, min($max, (int) $v[$key])) : self::DEFAULTS[$key];
        $start = $int('startHour', 0, 23);
        $end = $int('endHour', 1, 24);
        $journeys = [];
        $saved = is_array($v['journeys'] ?? null) ? $v['journeys'] : [];
        foreach (OutreachJourneys::JOURNEYS as $key => $j) {
            $s = is_array($saved[$key] ?? null) ? $saved[$key] : [];
            $days = $j['days'];
            if ($days !== null && is_array($s['days'] ?? null)) {
                $clean = array_values(array_unique(array_filter(array_map('intval', $s['days']), static fn ($d) => $d >= 1 && $d <= ($j['daysMax'] ?? 30))));
                sort($clean);
                $days = $clean ? array_slice($clean, 0, 5) : $j['days'];
            }
            $journeys[$key] = ['enabled' => array_key_exists('enabled', $s) ? (bool) $s['enabled'] : $j['enabled'], 'days' => $days];
        }

        return [
            'enabled' => (bool) ($v['enabled'] ?? false),
            'startHour' => $start,
            'endHour' => $end > $start ? $end : min(24, $start + 1),
            'sundays' => (bool) ($v['sundays'] ?? false),
            'dailyLimit' => $int('dailyLimit', 1, 5),
            'marketingEveryDays' => $int('marketingEveryDays', 3, 60),
            'journeys' => $journeys,
        ];
    }

    /**
     * @param  array<string, mixed>  $input
     * @return array{before: array<string, mixed>, after: array<string, mixed>}
     */
    public function save(array $input, ?string $by): array
    {
        $before = $this->get();
        $next = $before;
        foreach (array_keys(self::DEFAULTS) as $key) {
            if (array_key_exists($key, $input)) {
                $next[$key] = $input[$key];
            }
        }
        foreach ((array) ($input['journeys'] ?? []) as $key => $j) {
            if (isset($next['journeys'][$key]) && is_array($j)) {
                $next['journeys'][$key] = array_intersect_key($j, ['enabled' => true, 'days' => true]) + $next['journeys'][$key];
            }
        }
        $this->settings->set(self::SETTING, $next, $by);

        return ['before' => $before, 'after' => $this->get()];
    }

    public function enabled(): bool
    {
        return $this->get()['enabled'];
    }

    /** @return array{enabled: bool, days: list<int>|null} */
    public function journey(string $key): array
    {
        return $this->get()['journeys'][$key] ?? ['enabled' => false, 'days' => null];
    }

    /** O que falta para enviar (vazio: pronto). */
    public function issues(): array
    {
        try {
            $channel = $this->channels->get('WHATSAPP');

            return $channel->ready() ? [] : [(string) ($channel->unavailableReason() ?? 'Conecte o WhatsApp em Integrações › WhatsApp.')];
        } catch (Throwable) {
            return ['Conecte o WhatsApp em Integrações › WhatsApp.'];
        }
    }

    /** Ligadas e com o canal pronto: o app mostra o aceite e as jornadas enviam. */
    public function active(): bool
    {
        return $this->enabled() && ! $this->issues();
    }

    /** Dentro do horário de envio agora (horário de Brasília). */
    public function inWindow(?Carbon $now = null): bool
    {
        $s = $this->get();
        $local = ($now ?? Carbon::now())->copy()->setTimezone(self::TZ);
        if (! $s['sundays'] && $local->dayOfWeek === Carbon::SUNDAY) {
            return false;
        }

        return $local->hour >= $s['startHour'] && $local->hour < $s['endHour'];
    }

    /** Horário de envio em texto, para a tela. */
    public function windowText(): string
    {
        $s = $this->get();

        return sprintf('das %dh às %dh (horário de Brasília)%s', $s['startHour'], $s['endHour'], $s['sundays'] ? ', todos os dias' : ', de segunda a sábado');
    }
}
