// engine/errors.ts
export type ErrorCode =
  | 'INVALID_UPDATE_DATE'
  | 'INVALID_ITEM_DATE'
  | 'INVALID_INTEREST_FROM'
  | 'INVALID_NUMBER'
  | 'OUT_OF_RANGE'
  | 'INVALID_FIELD'
  | 'TOO_MANY_ITEMS'
  | 'NO_ITEMS'
  | 'INDEX_NOT_AVAILABLE'
  | 'ITEM_BEFORE_INDEX_START'
  | 'INDEX_GAP'
  | 'RATE_NOT_AVAILABLE';

/** Erro de cálculo ou de validação. `details` traz os dados do erro (inclui `seq` quando há parcela). */
export class CalcError extends Error {
  constructor(
    public readonly code: ErrorCode,
    public readonly details: Record<string, unknown> = {},
  ) {
    super(code);
  }
}

/** Lançado por validateInput com todos os problemas encontrados de uma vez (API → HTTP 422). */
export class ValidationFailed extends Error {
  constructor(public readonly errors: CalcError[]) {
    super('VALIDATION_FAILED');
  }
}
