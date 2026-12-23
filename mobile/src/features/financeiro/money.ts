import { Decimal } from 'decimal.js';

/**
 * Contas com os valores da API, que são decimais em texto. O mesmo valor chega de dois jeitos ("1500" e "1500.00"), por isso
 * a comparação também passa por aqui.
 */
type Money = string | null | undefined;

export const sumMoney = (values: Money[]): string =>
  values.reduce<Decimal>((sum, value) => sum.plus(value || 0), new Decimal(0)).toFixed(2);

export const sameMoney = (a: Money, b: Money) => new Decimal(a || 0).equals(b || 0);

export const isNegative = (value: Money) => new Decimal(value || 0).lt(0);

/** Parte de um total, de 0 a 1. */
export const shareOf = (value: Money, total: Money) =>
  sameMoney(total, null) ? 0 : new Decimal(value || 0).div(total || 1).toNumber();
