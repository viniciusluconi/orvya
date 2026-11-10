// engine/currency.ts
import { D, ONE, type Decimal } from './decimal';
import type { LocalDate } from './local-date';

/** [início da nova moeda, divisor]. */
export const CURRENCY_REFORMS: ReadonlyArray<readonly [LocalDate, number]> = [
  ['1942-11-01', 1000],
  ['1967-02-13', 1000],
  ['1970-05-15', 1],
  ['1986-02-28', 1000],
  ['1989-01-16', 1000],
  ['1990-03-16', 1],
  ['1993-08-01', 1000],
  ['1994-07-01', 2750],
];

export function currencyDivisor(itemDate: LocalDate, df: LocalDate): Decimal {
  // R-007
  let k = ONE;
  for (const [start, div] of CURRENCY_REFORMS) if (itemDate < start && start <= df) k = k.mul(D(div));
  return k;
}
