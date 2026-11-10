<?php

namespace App\Core\Shared\Calc\Engine;

use RuntimeException;

/**
 * Séries em memória (engine/in-memory-provider.ts); os dados são produzidos por LoadProvider a partir do banco.
 *
 * Formato de cada série: `periodicity` (MONTHLY | DAILY | EVENT), `firstDate`, `coveredThrough`,
 * `values` ('YYYY-MM' ou 'YYYY-MM-DD' → %) e, na EVENT (SELIC_META), `changes` ([data de vigência, % a.a.] em ordem crescente).
 */
final class InMemoryProvider implements IndexProvider
{
    /** @var array<string, array{dates: list<string>, rows: list<array{date: string, pct: Dec}>}> */
    private array $daily = [];

    /** @param array<string, mixed> $data */
    public function __construct(private readonly array $data)
    {
        foreach ($data as $code => $s) {
            if (! is_array($s) || ($s['periodicity'] ?? null) !== 'DAILY') {
                continue; // ignora chaves como "_comment"
            }
            $values = $s['values'] ?? [];
            $dates = array_map('strval', array_keys($values));
            usort($dates, 'strcmp');
            $rows = [];
            foreach ($dates as $date) {
                $rows[] = ['date' => $date, 'pct' => Dec::of((string) $values[$date])];
            }
            $this->daily[(string) $code] = ['dates' => $dates, 'rows' => $rows];
        }
    }

    /** @return array<string, mixed> */
    private function s(string $code): array
    {
        $s = $this->data[$code] ?? null;
        if (! $s) {
            throw new RuntimeException("Série não carregada: $code");
        }

        return $s;
    }

    public function coverage(string $code): array
    {
        $s = $this->s($code);

        return ['firstDate' => $s['firstDate'], 'coveredThrough' => $s['coveredThrough']];
    }

    public function monthlyPct(string $code, int $competence): ?Dec
    {
        $v = $this->s($code)['values'][LocalDate::compToYm($competence)] ?? null;

        return $v === null ? null : Dec::of((string) $v);
    }

    public function dailyPct(string $code, string $from, string $toExclusive): array
    {
        $this->s($code);
        $d = $this->daily[$code];
        $start = Accumulators::lowerBound($d['dates'], $from);

        return array_slice($d['rows'], $start, max(0, Accumulators::lowerBound($d['dates'], $toExclusive) - $start));
    }

    public function selicTargetAt(string $date): ?Dec
    {
        $v = null;
        foreach ($this->s('SELIC_META')['changes'] ?? [] as [$d, $val]) {
            if (strcmp($d, $date) > 0) {
                break;
            }
            $v = $val;
        }

        return $v === null ? null : Dec::of((string) $v);
    }
}
