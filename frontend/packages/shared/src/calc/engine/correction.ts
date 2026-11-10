// engine/correction.ts
import { ONE, type Decimal } from './decimal';
import { comp, firstOfMonth, lastOfMonth, plusDays, type LocalDate } from './local-date';
import { CalcError } from './errors';
import { currencyDivisor } from './currency';
import { SuffixProduct, lowerBound } from './accumulators';
import { MONTHLY_INDEXES, type IndexCode } from './types';
import type { IndexProvider } from './provider';

export const NONE_FIRST_DATE: LocalDate = '1994-07-01'; // R-012: "Sem correção" só em reais

/** R-014: a série precisa cobrir até DF − 1 dia. */
export function assertCorrectionCoverage(p: IndexProvider, index: IndexCode, updateDate: LocalDate): void {
  if (index === 'NONE') return;
  const df = firstOfMonth(updateDate);
  const { coveredThrough } = p.coverage(index);
  if (coveredThrough < plusDays(df, -1)) {
    throw new CalcError('INDEX_NOT_AVAILABLE', {
      index,
      coveredThrough,
      maxUpdateDate: lastOfMonth(plusDays(coveredThrough, 1)),
    });
  }
}

/**
 * Prepara o fator de correção F de um cálculo. Pré-condição: assertCorrectionCoverage.
 * Implementação por produto acumulado do fim (DF) para o início: mesmo resultado de
 * Π_{c = comp(dataParcela)}^{comp(DF) − 1} (1 + v_c/100), com consulta O(1) por parcela.
 */
export function makeCorrection(p: IndexProvider, index: IndexCode, updateDate: LocalDate) {
  const df = firstOfMonth(updateDate); // R-001
  const finish = (product: Decimal, itemDate: LocalDate, deflate: boolean): Decimal => {
    const f = product.lt(ONE) && !deflate ? ONE : product; // R-010: trava ANTES da moeda
    return f.div(currencyDivisor(itemDate, df)); // R-007
  };
  if (index === 'NONE') {
    // R-012
    return (itemDate: LocalDate, _deflate: boolean): Decimal => {
      if (itemDate < NONE_FIRST_DATE)
        throw new CalcError('ITEM_BEFORE_INDEX_START', {
          index,
          firstDate: NONE_FIRST_DATE,
        });
      return ONE;
    };
  }
  const { firstDate } = p.coverage(index);
  if (MONTHLY_INDEXES.has(index)) {
    // R-002, R-003
    const c0 = comp(firstDate);
    const cEnd = comp(df);
    const pcts: Decimal[] = [];
    for (let c = c0; c < cEnd; c++) {
      const v = p.monthlyPct(index, c);
      if (v === undefined) throw new CalcError('INDEX_GAP', { index, competence: c }); // falha de carga
      pcts.push(v);
    }
    const acc = new SuffixProduct(pcts);
    return (itemDate: LocalDate, deflate: boolean): Decimal => {
      if (comp(itemDate) < c0) throw new CalcError('ITEM_BEFORE_INDEX_START', { index, firstDate }); // R-015
      return finish(acc.from(comp(itemDate) - c0), itemDate, deflate);
    };
  }
  const rows = p.dailyPct('CDI_DIARIO', firstDate, df); // R-011: dias em [data, DF)
  const dates = rows.map((r) => r.date);
  const acc = new SuffixProduct(rows.map((r) => r.pct));
  return (itemDate: LocalDate, deflate: boolean): Decimal => {
    if (itemDate < firstDate) throw new CalcError('ITEM_BEFORE_INDEX_START', { index, firstDate }); // R-015
    return finish(acc.from(lowerBound(dates, itemDate)), itemDate, deflate);
  };
}
