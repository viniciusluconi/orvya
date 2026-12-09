import { describe, expect, it } from 'vitest';
import { calculate } from './calculate';
import { InMemoryProvider } from './in-memory-provider';
import { defaultInput } from '../presentation/defaults';
import { validateInput } from './validate';
import type { CalculationInput } from './types';

// Oracle independente: aritmética racional BigInt, sem decimal.js, fixtures de
// paridade ou chamadas às funções de arredondamento/acumulação do motor.
function halfEven(n: bigint, d: bigint) {
  const sign = n < 0n ? -1n : 1n;
  n *= sign;
  const q = n / d,
    r = n % d;
  return sign * (q + (2n * r > d || (2n * r === d && q % 2n === 1n) ? 1n : 0n));
}
const money = (c: bigint) =>
  `${c < 0 ? '-' : ''}${(c < 0 ? -c : c) / 100n}.${String((c < 0 ? -c : c) % 100n).padStart(2, '0')}`;
const item = (value: string, date = '2024-01-01', seq = 1) => ({
  seq,
  value,
  date,
  description: '',
  interestFrom: null,
  kind: 'DEBIT' as const,
});
function input(overrides: Partial<CalculationInput> = {}): CalculationInput {
  return {
    ...defaultInput('2024-03-01'),
    index: 'NONE',
    interest: { kind: 'NONE' },
    items: [item('1000.00')],
    ...overrides,
  };
}
const empty = new InMemoryProvider({});
const monthly = (values: Record<string, string>) =>
  new InMemoryProvider({
    IPCA: { periodicity: 'MONTHLY', firstDate: '2024-01-01', coveredThrough: '2024-02-29', values },
  });
describe('independent arithmetic and civil-date oracle', () => {
  it.each(['0.01', '0.05', '1.25', '999999999999.99', '-1234.56'])(
    'compounds monthly percentages exactly for %s',
    (value) => {
      const cents = BigInt(value.replace('.', ''));
      // 1.25% then -0.40%: 10125/10000 × 9960/10000.
      const result = calculate(
        input({ index: 'IPCA', deflate: true, items: [item(value)] }),
        monthly({ '2024-01': '1.25', '2024-02': '-0.40' }),
      );
      expect(result.summary.grandTotalDisplay).toBe(money(halfEven(cents * 10125n * 9960n, 10000n ** 2n)));
    },
  );
  it.each([
    ['1.00', '1.00'],
    ['3.00', '3.02'],
    ['-1.00', '-1.00'],
    ['-3.00', '-3.02'],
  ])('banker rounding on a half-cent: %s', (value, expected) => {
    expect(
      calculate(
        input({ updateDate: '2024-02-01', index: 'IPCA', items: [item(value)] }),
        monthly({ '2024-01': '0.5', '2024-02': '0' }),
      ).summary.grandTotalDisplay,
    ).toBe(expected);
  });
  it('counts leap days with an exclusive final date and prorates by 30', () => {
    const result = calculate(
      input({
        items: [item('1000', '2024-02-01')],
        interest: { kind: 'COUNTING', ratePct: '1', period: 'MONTH', compound: false, proRata: true },
      }),
      empty,
    );
    expect(result.items[0].interestDays).toBe(29);
    expect(result.items[0].interest).toBe(money(halfEven(100000n * 29n, 100n * 30n)));
    expect(result.summary.grandTotalDisplay).toBe('1009.67');
  });
  it('partial payment has its own accrual window and is never penalized', () => {
    const result = calculate(
      input({
        items: [item('1000'), item('-400', '2024-02-01', 2)],
        interest: { kind: 'COUNTING', ratePct: '1', period: 'MONTH', compound: false, proRata: false },
        penalty: { percent: '2', onInterest: false, onFutureInstallments: false },
      }),
      empty,
    );
    // 1000 + 20 + 20 - 400 - 4 = 636.
    expect(result.items.map((x) => [x.interest, x.penaltyDisplay])).toEqual([
      ['20.00', '20.00'],
      ['-4.00', '0.00'],
    ]);
    expect(result.summary.grandTotalDisplay).toBe('636.00');
  });
  it.each([true, false])('deflation floor is applied to accumulated factor: enabled=%s', (deflate) => {
    const result = calculate(input({ index: 'IPCA', deflate }), monthly({ '2024-01': '-2', '2024-02': '1' }));
    expect(result.summary.grandTotalDisplay).toBe(deflate ? '989.80' : '1000.00');
  });
  it('fails closed on a missing month, even if metadata claims coverage', () => {
    expect(() => calculate(input({ index: 'IPCA' }), monthly({ '2024-02': '1' }))).toThrowError(
      expect.objectContaining({ code: 'INDEX_GAP' }),
    );
  });
  it('rejects impossible civil dates instead of normalizing to March', () => {
    expect(() => validateInput(input({ items: [item('100', '2023-02-29')] }))).toThrow();
    expect(() => validateInput(input({ items: [item('100', '2024-02-29')] }))).not.toThrow();
  });
  it('splits the 6% to 12% annual rate exactly at the configured transition', () => {
    const result = calculate(
      input({
        updateDate: '2024-03-01',
        items: [item('36500', '2024-02-28')],
        interest: { kind: 'LEGAL_RATE_12_6', cutover12Date: '2024-02-29', legalRateStartDate: '2024-08-30' },
      }),
      new InMemoryProvider({
        TAXA_LEGAL: {
          periodicity: 'MONTHLY',
          firstDate: '2024-08-30',
          coveredThrough: '2024-08-30',
          values: {},
        },
      }),
    );
    // One day at 6%/365 plus one at 12%/365. Factor is rounded to 8 places by contract.
    const factorExcess = halfEven(18n * 100000000n, 100n * 365n);
    expect(result.items[0].interest).toBe(money(halfEven(3650000n * factorExcess, 100000000n)));
  });
});
