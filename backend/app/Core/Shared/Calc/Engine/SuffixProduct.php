<?php

namespace App\Core\Shared\Calc\Engine;

/**
 * Produtos acumulados do fim para o início: from(i) = Π_{j ≥ i} (1 + pct_j / 100); from(length) = 1.
 * Construído uma vez por cálculo (a data final é a mesma para todas as parcelas); consulta O(1).
 */
final class SuffixProduct
{
    /** @var array<int, Dec> */
    private array $acc = [];

    private int $length;

    /** @param list<Dec> $pcts */
    public function __construct(array $pcts)
    {
        $this->length = count($pcts);
        $one = Dec::one();
        $this->acc[$this->length] = $one;
        for ($i = $this->length - 1; $i >= 0; $i--) {
            $this->acc[$i] = $this->acc[$i + 1]->mul($one->add($pcts[$i]->div(100)));
        }
    }

    public function length(): int
    {
        return $this->length;
    }

    public function from(int $i): Dec
    {
        return $this->acc[min(max($i, 0), $this->length)];
    }
}
