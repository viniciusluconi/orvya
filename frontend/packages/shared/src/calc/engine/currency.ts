// engine/currency.ts
import { D, ONE, type Decimal } from './decimal';
import type { LocalDate } from './local-date';

/** [início da nova moeda, divisor, símbolo da moeda que ela substituiu]. */
export const CURRENCY_REFORMS: ReadonlyArray<readonly [LocalDate, number, string]> = [
  ['1942-11-01', 1000, 'Rs'],
  ['1967-02-13', 1000, 'Cr$'],
  ['1970-05-15', 1, 'NCr$'],
  ['1986-02-28', 1000, 'Cr$'],
  ['1989-01-16', 1000, 'Cz$'],
  ['1990-03-16', 1, 'NCz$'],
  ['1993-08-01', 1000, 'Cr$'],
  ['1994-07-01', 2750, 'CR$'],
];

/** Símbolo da moeda vigente na data da parcela. */
export const currencySymbol = (itemDate: LocalDate): string =>
  CURRENCY_REFORMS.find(([start]) => itemDate < start)?.[2] ?? 'R$';

export function currencyDivisor(itemDate: LocalDate, df: LocalDate): Decimal {
  // R-007
  let k = ONE;
  for (const [start, div] of CURRENCY_REFORMS) if (itemDate < start && start <= df) k = k.mul(D(div));
  return k;
}
