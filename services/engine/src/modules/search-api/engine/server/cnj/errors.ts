export type CnjLimitCode = 'PAUSED' | 'CIRCUIT_OPEN' | 'BUSY';

export class CnjLimitError extends Error {
  readonly code: CnjLimitCode;
  readonly retryAfterMs: number;
  constructor(code: CnjLimitCode, retryAfterMs: number) {
    super(code);
    this.name = 'CnjLimitError';
    this.code = code;
    this.retryAfterMs = retryAfterMs;
  }
}

/** Acesso suspenso em todas as instâncias, até o prazo da nova tentativa (DJEN) ou o teste do painel. */
export class CnjAccessError extends Error {
  constructor(readonly status: number) {
    super('Acesso ao CNJ suspenso após recusa.');
    this.name = 'CnjAccessError';
  }
}
