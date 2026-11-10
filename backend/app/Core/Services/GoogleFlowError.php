<?php

namespace App\Core\Services;

use RuntimeException;

/** Falha do fluxo Google com o código exibido pela tela de origem (`?erroGoogle=<código>`). */
class GoogleFlowError extends RuntimeException
{
    public function __construct(public readonly string $flowCode)
    {
        parent::__construct($flowCode);
    }
}
