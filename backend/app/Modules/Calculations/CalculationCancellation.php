<?php

namespace App\Modules\Calculations;

/** O `AbortController` da rotina de índices: o worker sinaliza o encerramento e a rotina para no próximo ponto de checagem. */
final class CalculationCancellation
{
    public bool $aborted = false;

    public function abort(): void
    {
        $this->aborted = true;
    }
}
