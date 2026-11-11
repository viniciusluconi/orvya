<?php

namespace App\Modules\Activities;

use Illuminate\Support\Carbon;
use Normalizer;

/** Compara audiências agendadas com os dados extraídos dos andamentos (court-hearing-match.ts). */
final class CourtHearingMatch
{
    /** @return list<string> */
    private static function hearingKinds(string $title): array
    {
        $value = mb_strtolower((string) preg_replace('/[\x{0300}-\x{036f}]/u', '', (string) Normalizer::normalize($title, Normalizer::FORM_D)), 'UTF-8');

        return array_values(array_filter([
            preg_match('/(?:conciliac|mediac)/', $value) ? 'CONCILIATION' : null,
            preg_match('/instruc/', $value) ? 'INSTRUCTION' : null,
            preg_match('/(?<![A-Za-z0-9_])una(?![A-Za-z0-9_])/', $value) ? 'UNA' : null,
        ]));
    }

    public static function compatibleHearingTitles(string $first, string $second): bool
    {
        $a = self::hearingKinds($first);
        $b = self::hearingKinds($second);

        return $a === [] || $b === [] || array_intersect($a, $b) !== [];
    }

    /** @return array{title: string, date: ?string, time: ?string} */
    public static function hearingSlotOf(mixed $hearing): array
    {
        /** @var Carbon|null $startAt */
        $startAt = data_get($hearing, 'startAt');

        return [
            'title' => (string) data_get($hearing, 'title'),
            'date' => $startAt ? ActivityUtils::spDateOf($startAt) : null,
            'time' => $startAt && ! data_get($hearing, 'allDay') ? $startAt->copy()->utc()->subMilliseconds(ActivityUtils::SP_OFFSET_MS)->format('H:i') : null,
        ];
    }

    /** Só compara informações presentes no andamento; um horário conhecido nunca corresponde a outro. @param array{title: string, date?: ?string, time?: ?string} $slot */
    public static function matchesCourtHearing(mixed $hearing, array $slot): bool
    {
        if (! data_get($hearing, 'startAt') || ! self::compatibleHearingTitles((string) data_get($hearing, 'title'), (string) $slot['title'])) {
            return false;
        }
        $current = self::hearingSlotOf($hearing);
        $date = $slot['date'] ?? null;
        $time = $slot['time'] ?? null;

        return (! $date || $current['date'] === $date) && (! $time || ! $current['time'] || $current['time'] === $time);
    }

    /**
     * `active` contém somente audiências abertas e não excluídas do mesmo processo.
     *
     * @param  array<string, mixed>  $detection
     * @param  list<mixed>  $active
     * @return array{action: string, candidates: list<mixed>}|null
     */
    public static function planCourtHearing(array $detection, array $active): ?array
    {
        $matching = array_values(array_filter($active, static fn ($hearing) => self::matchesCourtHearing($hearing, $detection)));
        if ($detection['event'] === 'CANCELED') {
            return $matching !== [] ? ['action' => 'CANCEL', 'candidates' => $matching] : null;
        }
        // Inclui a nova data de uma redesignação já aplicada manualmente no app.
        if ($matching !== []) {
            return null;
        }
        if ($detection['event'] === 'SCHEDULED') {
            return ['action' => 'CREATE', 'candidates' => []];
        }
        $previous = ['title' => $detection['title'], 'date' => $detection['previousDate'] ?? null, 'time' => $detection['previousTime'] ?? null];
        $candidates = array_values(array_filter($active, static fn ($hearing) => self::matchesCourtHearing($hearing, $previous)));

        return $candidates !== [] ? ['action' => 'RESCHEDULE', 'candidates' => $candidates] : ['action' => 'CREATE', 'candidates' => []];
    }
}
