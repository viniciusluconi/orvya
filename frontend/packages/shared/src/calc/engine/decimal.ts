// engine/decimal.ts
import DecimalJs from 'decimal.js';

export const Decimal = DecimalJs.clone({
  precision: 40,
  rounding: DecimalJs.ROUND_HALF_EVEN,
});
export type Decimal = InstanceType<typeof Decimal>;
export const D = (v: string | number): Decimal => new Decimal(v); // number somente para literais inteiros
export const ZERO = D(0);
export const ONE = D(1);

// Únicas funções de arredondamento do módulo. Não chame toDecimalPlaces/toSignificantDigits fora deste arquivo.
export const roundHalfEven = (x: Decimal, dp: number): Decimal =>
  x.toDecimalPlaces(dp, DecimalJs.ROUND_HALF_EVEN);
export const roundHalfUp = (x: Decimal, dp: number): Decimal =>
  x.toDecimalPlaces(dp, DecimalJs.ROUND_HALF_UP);
export const roundInternal = (x: Decimal): Decimal => roundHalfEven(x, 2); // R-070: A, J, H, M523, H523
export const round8 = (x: Decimal): Decimal => roundHalfEven(x, 8); // R-071: FJ das modalidades de Taxa Legal
export const roundDisplay = (x: Decimal): Decimal => roundHalfUp(x, 2); // R-072: exibição de valores
export const roundSavingsRate = (x: Decimal): Decimal => roundHalfUp(x, 4); // R-074: taxa da poupança (% a.m.)
/** R-075: exibição de fatores na memória de cálculo (15 dígitos significativos). */
export const roundFactorDisplay = (x: Decimal): Decimal => x.toSignificantDigits(15, DecimalJs.ROUND_HALF_UP);
