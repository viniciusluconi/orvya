import { describe, expect, it } from 'vitest';
import { calculate } from './engine/calculate';
import { InMemoryProvider } from './engine/in-memory-provider';
import type { CalculationInput } from './engine/types';
import { validateInput } from './engine/validate';
import { defaultInput } from './presentation/defaults';
import { interestHeader } from './presentation/messages';
import { buildSheet } from './presentation/sheet';

// Mesmos casos de backend/tests/Unit/Lote03DebitosTest.php: a tela usa este código e o PDF usa o PHP.
const item = (value: string, date: string | null = '2026-01-01', extra = {}) => ({
  seq: 1,
  value,
  date,
  description: '',
  interestFrom: null as string | null,
  kind: 'DEBIT' as const,
  ...extra,
});
const months = Object.fromEntries(
  Array.from({ length: 37 * 12 }, (_, i) => [
    `${1990 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`,
    '0',
  ]),
);
const series = new InMemoryProvider({
  IPCA: { periodicity: 'MONTHLY', firstDate: '1990-01-01', coveredThrough: '2026-12-31', values: months },
  SELIC_DIARIA: {
    periodicity: 'DAILY',
    firstDate: '2026-01-01',
    coveredThrough: '2026-12-31',
    values: { '2026-02-02': '0.05' },
  },
});
const sheetOf = (overrides: Partial<CalculationInput>) => {
  const input = validateInput({
    ...defaultInput('2026-10-01'),
    index: 'NONE',
    interest: { kind: 'NONE' },
    ...overrides,
  });
  const result = calculate(input, series);
  return { result, sheet: buildSheet(input, result, '2026-10-01T12:00:00.000Z') };
};
const onePercent = {
  kind: 'COUNTING',
  ratePct: '1',
  period: 'MONTH',
  compound: false,
  proRata: true,
} as const;

describe('avisos do motor na planilha', () => {
  it('avisa da SELIC somada ao índice', () => {
    const { sheet } = sheetOf({ index: 'IPCA', interest: { kind: 'SELIC_DAILY' }, items: [item('1000.00')] });
    expect(sheet.notes).toContain(
      'A SELIC já inclui atualização monetária; verifique se a correção pelo índice deve ser mantida.',
    );
  });

  it('avisa da parcela sem data e dos juros zerados', () => {
    const { sheet } = sheetOf({
      interest: onePercent,
      items: [
        item('1000.00'),
        item('500.00', null),
        item('300.00', '2026-01-01', { interestFrom: '2026-10-01' }),
      ],
    });
    expect(sheet.notes).toContain('Parcela 2 tem valor, mas não tem data, e foi ignorada.');
    expect(sheet.notes).toContain(
      'Parcela 3: os juros começam na data de atualização ou depois dela e ficaram zerados.',
    );
  });

  it('junta os avisos iguais, com as parcelas em intervalo', () => {
    const late = item('300.00', '2026-01-01', { interestFrom: '2026-10-01' });
    const { sheet } = sheetOf({
      interest: onePercent,
      items: [late, late, late, late, item('10.00', null), item('10.00', null), item('10.00'), late],
    });
    expect(sheet.notes).toContain(
      'Parcelas 1 a 4 e 8: os juros começam na data de atualização ou depois dela e ficaram zerados.',
    );
    expect(sheet.notes).toContain('Parcelas 5 e 6 têm valor, mas não têm data, e foram ignoradas.');
    expect(sheet.notes).toHaveLength(3);
  });

  it('mantém uma nota só para as parcelas futuras', () => {
    const { result, sheet } = sheetOf({ items: [item('1000.00'), item('1000.00', '2026-12-01')] });
    expect(result.warnings).toEqual([{ code: 'FUTURE_ITEMS' }]);
    expect(sheet.notes).toHaveLength(2);
    expect(sheet.notes[0]).toMatch(/^\(\*\) Parcela com vencimento posterior/);
  });
});

it('a planilha diz como a poupança conta os meses', () => {
  expect(interestHeader({ kind: 'SAVINGS' })).toBe(
    'Juros de mora: juros da poupança (sem TR), uma taxa mensal a cada virada de mês',
  );
});
