<?php

namespace App\Core\Shared\Calc\Engine;

use RuntimeException;

/**
 * Erro de cálculo ou de validação (engine/errors.ts). `details` traz os dados do erro (inclui `seq` quando há parcela).
 *
 * Códigos: INVALID_UPDATE_DATE, INVALID_ITEM_DATE, INVALID_INTEREST_FROM, INVALID_NUMBER, OUT_OF_RANGE, INVALID_FIELD,
 * TOO_MANY_ITEMS, NO_ITEMS, INDEX_NOT_AVAILABLE, ITEM_BEFORE_INDEX_START, INDEX_GAP, RATE_NOT_AVAILABLE.
 */
final class CalcError extends RuntimeException
{
    /** @param array<string, mixed> $details */
    public function __construct(public readonly string $errorCode, public array $details = [])
    {
        parent::__construct($errorCode);
    }

    /** @return array{code: string, details: array<string, mixed>} */
    public function toArray(): array
    {
        return ['code' => $this->errorCode, 'details' => $this->details];
    }
}
