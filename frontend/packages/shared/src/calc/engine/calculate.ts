// engine/calculate.ts
import { D, ZERO, ONE, roundDisplay, roundInternal, type Decimal } from './decimal';
import { comp, compToYm, daysBetween, firstOfMonth, type LocalDate } from './local-date';
import { CalcError } from './errors';
import { assertCorrectionCoverage, makeCorrection } from './correction';
import { assertInterestCoverage, makeInterest } from './interest';
import type {
  CalculationCostResult,
  CalculationInput,
  CalculationItemResult,
  CalculationResult,
  SeriesCode,
} from './types';
import type { IndexProvider } from './provider';

export const ENGINE_VERSION = '2.0.0';
const s = (x: Decimal) => x.toFixed(); // valor exato, sem perda (ex.: "107.503")
const m2 = (x: Decimal) => x.toFixed(2); // valor que já tem no máximo 2 casas (ex.: "1075.00")

/** Séries que o cálculo consulta: índice (se houver) e série da regra de juros. Usado para pré-carregar o provedor. */
export function requiredSeries(input: Pick<CalculationInput, 'index' | 'interest'>): SeriesCode[] {
  const out: SeriesCode[] = [];
  if (input.index !== 'NONE') out.push(input.index);
  switch (input.interest.kind) {
    case 'LEGAL_RATE_TEMA1368':
    case 'LEGAL_RATE_12_6':
      out.push('TAXA_LEGAL');
      break;
    case 'SAVINGS':
      out.push('SELIC_META');
      break;
    case 'SELIC_DAILY':
      out.push('SELIC_DIARIA');
      break;
    default:
      break;
  }
  return out;
}

export function calculate(input: CalculationInput, p: IndexProvider): CalculationResult {
  const upd = input.updateDate;
  const df = firstOfMonth(upd); // R-001
  assertCorrectionCoverage(p, input.index, upd); // R-014
  assertInterestCoverage(p, input.interest, upd); // R-029
  const correction = makeCorrection(p, input.index, upd);
  const interest = makeInterest(p, input.interest, upd);
  const warnings: CalculationResult['warnings'] = [];
  const rows: Array<
    CalculationItemResult & {
      _A: Decimal;
      _J: Decimal;
      _M: Decimal;
      _T: Decimal;
    }
  > = [];
  const costs: Array<CalculationCostResult & { _A: Decimal }> = [];
  const pct = D(input.penalty.percent);

  for (const it of input.items) {
    // R-062: ordem digitada
    try {
      if (!it.date) {
        if (it.value && !D(it.value).isZero())
          warnings.push({ code: 'ROW_WITHOUT_DATE_IGNORED', seq: it.seq });
        continue;
      }
      const V = D(it.value ?? '0');
      const F = correction(it.date, input.deflate);
      const A = roundInternal(V.mul(F)); // R-013
      const hasWindow = input.index !== 'NONE' && comp(it.date) < comp(df);
      const compFrom = hasWindow ? compToYm(comp(it.date)) : null;
      const compTo = hasWindow ? compToYm(comp(df) - 1) : null;
      if (it.kind === 'COST') {
        // R-016
        costs.push({
          seq: it.seq,
          date: it.date,
          description: it.description,
          value: m2(V),
          competenceFrom: compFrom,
          competenceTo: compTo,
          correctionFactor: s(F),
          updatedValue: m2(A),
          _A: A,
        });
        continue;
      }
      const isFuture = it.date > upd; // R-004
      const t0: LocalDate = it.interestFrom ?? it.date; // R-005
      let FJ = ONE,
        J = ZERO,
        hasInterest = false;
      if (!isFuture && input.interest.kind !== 'NONE') {
        // R-021
        if (t0 < upd) {
          const x = interest(t0); // FJ − 1 = num / den
          FJ = ONE.add(x.num.div(x.den));
          J = roundInternal(A.mul(x.num).div(x.den)); // R-020, R-022
          hasInterest = true;
        } else if (it.interestFrom) {
          // R-006
          warnings.push({ code: 'INTEREST_FROM_AFTER_UPDATE', seq: it.seq });
        }
      }
      let M = ZERO; // R-030, R-031
      if (pct.gt(0) && V.gt(0) && (!isFuture || input.penalty.onFutureInstallments)) {
        M = (input.penalty.onInterest ? A.add(J) : A).mul(pct).div(100);
      }
      const T = A.add(J).add(M);
      rows.push({
        seq: it.seq,
        date: it.date,
        description: it.description,
        value: m2(V),
        isPayment: V.lt(0),
        isFuture,
        correctionFactor: s(F),
        updatedValue: m2(A),
        competenceFrom: compFrom,
        competenceTo: compTo,
        interestFrom: hasInterest ? t0 : null,
        interestTo: hasInterest ? upd : null,
        interestDays: hasInterest ? daysBetween(t0, upd) : 0,
        interestMonths: hasInterest ? comp(upd) - comp(t0) : 0,
        interestFactor: s(FJ),
        interest: m2(J),
        penalty: s(M),
        penaltyDisplay: m2(roundDisplay(M)),
        total: s(T),
        totalDisplay: m2(roundDisplay(T)),
        _A: A,
        _J: J,
        _M: M,
        _T: T,
      });
    } catch (e) {
      if (e instanceof CalcError && e.details.seq === undefined) e.details.seq = it.seq; // erro identifica a parcela
      throw e;
    }
  }
  if (rows.length + costs.length === 0) throw new CalcError('NO_ITEMS');
  if (rows.some((r) => r.isFuture)) warnings.push({ code: 'FUTURE_ITEMS' });
  if (input.interest.kind === 'SELIC_DAILY' && input.index !== 'NONE')
    warnings.push({ code: 'SELIC_WITH_CORRECTION' });

  const sum = (xs: Decimal[]) => xs.reduce((a, b) => a.add(b), ZERO);
  const S1 = sum(rows.map((r) => r._T)); // R-060
  let H = ZERO; // R-040, R-041
  if (input.attorneyFee.type === 'PERCENT') {
    const pctH = D(input.attorneyFee.value);
    if (pctH.gt(0)) {
      const base = input.attorneyFee.onPenalty ? S1 : sum(rows.map((r) => r._A.add(r._J)));
      H = base.gt(0) ? roundInternal(base.mul(pctH).div(100)) : ZERO; // nada devido, nada de honorários
    }
  } else {
    H = D(input.attorneyFee.value);
  }
  const S2 = S1.add(H);
  // R-050; só sobre saldo a receber: pagamento maior que a dívida não gera multa nem honorários contra o credor.
  const on523 = S2.gt(0) ? roundInternal(S2.mul('0.10')) : ZERO;
  const M523 = input.article523 !== 'NONE' ? on523 : ZERO;
  const H523 = input.article523 === 'FINE_AND_FEES' ? on523 : ZERO;
  const S3 = S2.add(M523).add(H523);
  const C = sum(costs.map((c) => c._A));
  const L = input.freeField ? D(input.freeField.value) : ZERO; // R-061
  const TOTAL = S3.add(C).add(L);
  const sumM = sum(rows.map((r) => r._M));

  return {
    engineVersion: ENGINE_VERSION,
    updateDate: upd,
    correctionBaseDate: df,
    index: input.index,
    interestKind: input.interest.kind,
    seriesCoverage: requiredSeries(input).map((code) => ({
      code,
      ...p.coverage(code),
    })),
    items: rows.map(({ _A, _J, _M, _T, ...r }) => r),
    costs: costs.map(({ _A, ...c }) => c),
    columnTotals: {
      // R-072, R-073
      value: m2(sum(rows.map((r) => D(r.value)))),
      updatedValue: m2(sum(rows.map((r) => r._A))),
      interest: m2(sum(rows.map((r) => r._J))),
      penalty: s(sumM),
      penaltyDisplay: m2(roundDisplay(sumM)),
      total: s(S1),
      totalDisplay: m2(roundDisplay(S1)),
    },
    summary: {
      subtotal: s(S1),
      subtotalDisplay: m2(roundDisplay(S1)),
      attorneyFee: m2(H),
      subtotalAfterFees: s(S2),
      subtotalAfterFeesDisplay: m2(roundDisplay(S2)),
      art523Fine: m2(M523),
      art523Fees: m2(H523),
      subtotalAfter523: s(S3),
      subtotalAfter523Display: m2(roundDisplay(S3)),
      costsTotal: m2(C),
      freeField: input.freeField && !L.isZero() ? input.freeField : null,
      grandTotal: s(TOTAL),
      grandTotalDisplay: m2(roundDisplay(TOTAL)),
    },
    warnings,
  };
}
