// presentation/defaults.ts
import type { LocalDate } from '../engine/local-date';
import type { CalculationInput, IndexCode } from '../engine/types';

/** Índice padrão do formulário. */
export const DEFAULT_INDEX: IndexCode = 'IPCA_15';
export const DEFAULT_ROWS = 1;

/** Estado inicial do formulário: 1 linha vazia; `today` no fuso America/Sao_Paulo. */
export function defaultInput(today: LocalDate): CalculationInput {
  return {
    description: '',
    updateDate: today,
    index: DEFAULT_INDEX,
    deflate: false,
    interest: { kind: 'LEGAL_RATE_TEMA1368' },
    penalty: { percent: '0', onInterest: false, onFutureInstallments: false },
    attorneyFee: { type: 'PERCENT', value: '0', onPenalty: true },
    article523: 'NONE',
    freeField: null,
    items: Array.from({ length: DEFAULT_ROWS }, (_, i) => ({
      seq: i + 1,
      date: null,
      value: null,
      interestFrom: null,
      description: '',
      kind: 'DEBIT' as const,
    })),
  };
}
