<?php

namespace App\Core\Shared\Calc\Engine;

/**
 * Soma de valores diários de uma data até o fim do último segmento: from(t0) = Σ_{d = t0}^{fim − 1} perDay(d).
 * Cada segmento é [start, end) com valor diário constante `perDay` (na Taxa Legal: numerador inteiro exato).
 * Os segmentos devem ser contíguos e crescentes. Equivale à soma dia a dia (R-025, R-026).
 */
final class SegmentSum
{
    /** @var list<string> */
    private array $starts;

    /** @var array<int, Dec> */
    private array $suffix = [];

    /** @param list<array{start: string, end: string, perDay: Dec}> $segs */
    public function __construct(private readonly array $segs)
    {
        $this->starts = array_map(static fn ($s) => $s['start'], $segs);
        $n = count($segs);
        $this->suffix[$n] = Dec::zero();
        for ($i = $n - 1; $i >= 0; $i--) {
            $this->suffix[$i] = $this->suffix[$i + 1]->add($segs[$i]['perDay']->mul(LocalDate::daysBetween($segs[$i]['start'], $segs[$i]['end'])));
        }
    }

    public function from(string $t0): Dec
    {
        $k = Accumulators::lowerBound($this->starts, $t0); // primeiro segmento com start >= t0
        if ($k < count($this->segs) && $this->starts[$k] === $t0) {
            return $this->suffix[$k];
        }
        if ($k === 0) {
            return $this->suffix[0]; // t0 antes do primeiro segmento (chamador valida)
        }
        $s = $this->segs[$k - 1]; // segmento que contém t0
        if (strcmp($t0, $s['end']) >= 0) {
            return $this->suffix[$k];
        }

        return $s['perDay']->mul(LocalDate::daysBetween($t0, $s['end']))->add($this->suffix[$k]);
    }
}
