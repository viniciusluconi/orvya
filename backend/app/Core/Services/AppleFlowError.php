<?php

namespace App\Core\Services;

use RuntimeException;

/** Falha do Iniciar sessão com a Apple, com o código que vira a mensagem do app (`details.reason`). */
class AppleFlowError extends RuntimeException
{
    public function __construct(public readonly string $flowCode)
    {
        parent::__construct($flowCode);
    }
}
