<?php

namespace App\Modules\Calculations;

use RuntimeException;

/** Série ainda sem dados (primeira carga do worker não terminou). */
final class SeriesNotLoaded extends RuntimeException
{
    public function __construct(public readonly string $series)
    {
        parent::__construct("Série sem dados carregados: $series");
    }
}
