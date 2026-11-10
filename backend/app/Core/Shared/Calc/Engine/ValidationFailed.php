<?php

namespace App\Core\Shared\Calc\Engine;

use RuntimeException;

/** Lançado por validateInput com todos os problemas encontrados de uma vez (API → HTTP 422). */
final class ValidationFailed extends RuntimeException
{
    /** @param list<CalcError> $errors */
    public function __construct(public readonly array $errors)
    {
        parent::__construct('VALIDATION_FAILED');
    }
}
