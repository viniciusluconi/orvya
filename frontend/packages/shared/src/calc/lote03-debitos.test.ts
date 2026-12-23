import { describe, expect, it } from 'vitest';
import { calculate } from './engine/calculate';
import { currencySymbol } from './engine/currency';
import { InMemoryProvider } from './engine/in-memory-provider';
import type { CalculationInput } from './engine/types';
import { validateInput } from './engine/validate';
import { defaultInput } from './presentation/defaults';
import { interestHeader, UI_TEXT } from './presentation/messages';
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

describe('parcela anterior ao Real', () => {
  const NOTE =
    'Valores originais anteriores a 01/07/1994 estão na moeda da época e não são somados; os corrigidos já estão convertidos para real.';

  it('sai com o símbolo da época, sem somar com reais', () => {
    const { result, sheet } = sheetOf({
      index: 'IPCA',
      items: [
        item('100000.00', '1993-09-01'),
        item('1000.00'),
        item('5000.00', '1990-01-10', { kind: 'COST', description: 'Guia' }),
      ],
    });
    expect(result.items[0].updatedValue).toBe('36.36');
    expect(sheet.rows.map((r) => r.cells.value)).toEqual(['CR$ 100.000,00', '1.000,00']);
    expect(sheet.totals).toMatchObject({ value: '—', updatedValue: '1.036,36' });
    expect(sheet.vertical[0].lines[0].value).toBe('CR$ 100.000,00');
    expect(sheet.summary.map((l) => l.label)).toContain('10/01/1990 – Guia – valor original NCz$ 5.000,00');
    expect(sheet.notes).toContain(NOTE);
  });

  it('com a atualização até uma data anterior ao Real, sai na moeda dessa data', () => {
    const overrides: Partial<CalculationInput> = {
      updateDate: '1994-03-01',
      index: 'IPCA',
      freeField: { description: 'Desconto', value: '-500.00' },
      attorneyFee: { type: 'FIXED', value: '200.00', onPenalty: true },
    };
    const { result, sheet } = sheetOf({
      ...overrides,
      items: [item('100000.00', '1993-09-01'), item('5000000.00', '1993-07-01')],
    });
    expect(result.items.map((it) => it.updatedValue)).toEqual(['100000.00', '5000.00']);
    expect(sheet.summary.at(-1)?.value).toBe('CR$ 104.700,00');
    expect(sheet.vertical[1].lines.map((l) => l.value)).toEqual([
      'Cr$ 5.000.000,00',
      'CR$ 5.000,00',
      'CR$ 5.000,00',
    ]);
    expect(sheet.headerLines).toContain('Honorários: valor fixo de CR$ 200,00');
    expect(JSON.stringify(sheet).replaceAll('CR$', '')).not.toContain('R$');
    expect(sheet.notes[0]).toBe(
      'Valores originais anteriores a 01/07/1994 estão na moeda da época e não são somados; os corrigidos estão em CR$, sem conversão para real.',
    );
    // A partir do primeiro dia do Real, tudo sai convertido.
    const real = sheetOf({
      ...overrides,
      updateDate: '1994-07-01',
      items: [item('2750000.00', '1993-09-01')],
    }).sheet;
    expect(real.summary.at(-1)?.value).toBe('R$ 700,00');
    expect(real.notes).toContain(NOTE);
  });

  it('em reais, nada muda', () => {
    const { sheet } = sheetOf({ index: 'IPCA', items: [item('1000.00', '1994-07-01')] });
    expect(sheet.totals.value).toBe('1.000,00');
    expect(sheet.notes).toHaveLength(1);
  });

  it.each([
    ['1942-10-31', 'Rs'],
    ['1942-11-01', 'Cr$'],
    ['1967-02-13', 'NCr$'],
    ['1970-05-15', 'Cr$'],
    ['1986-02-28', 'Cz$'],
    ['1989-01-16', 'NCz$'],
    ['1990-03-16', 'Cr$'],
    ['1993-08-01', 'CR$'],
    ['1994-06-30', 'CR$'],
    ['1994-07-01', 'R$'],
  ])('moeda vigente em %s: %s', (date, symbol) => {
    expect(currencySymbol(date)).toBe(symbol);
  });
});

it('pagamento maior que a dívida não gera honorários nem encargos do art. 523', () => {
  const attorneyFee = { type: 'PERCENT', value: '10', onPenalty: true } as const;
  const over = sheetOf({
    article523: 'FINE_AND_FEES',
    attorneyFee,
    items: [item('1000.00'), item('-3000.00')],
  }).result.summary;
  expect([over.attorneyFee, over.art523Fine, over.art523Fees, over.grandTotalDisplay]).toEqual([
    '0.00',
    '0.00',
    '0.00',
    '-2000.00',
  ]);
  const due = sheetOf({
    article523: 'FINE_AND_FEES',
    attorneyFee,
    items: [item('1000.00'), item('-300.00')],
  }).result.summary;
  expect(due.grandTotalDisplay).toBe('924.00');
});

it('a planilha diz como a poupança conta os meses', () => {
  expect(interestHeader({ kind: 'SAVINGS' })).toBe(
    'Juros de mora: juros da poupança (sem TR), uma taxa mensal a cada virada de mês (início nos dias 29 a 31 conta do dia 1º do mês seguinte)',
  );
});

it('o art. 389 aponta para o IPCA', () => {
  expect(UI_TEXT.indexHelp).toContain('art. 389, parágrafo único, do Código Civil prevê o IPCA (IBGE)');
});
