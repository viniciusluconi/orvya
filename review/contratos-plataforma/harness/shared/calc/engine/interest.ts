// engine/interest.ts
import { D, ONE, round8, roundSavingsRate, type Decimal } from './decimal';
import {
  comp,
  compToDate,
  daysBetween,
  daysInMonth,
  maxDate,
  minDate,
  nextMonthStart,
  plusDays,
  ymd,
  type LocalDate,
} from './local-date';
import { CalcError } from './errors';
import { SegmentSum, SuffixProduct, lowerBound, type RateSegment } from './accumulators';
import type { InterestRule, RateSeriesCode } from './types';
import type { IndexProvider } from './provider';

export const TEMA1368_FIRST_DATE: LocalDate = '1995-03-01'; // DV-04
export const RATE_6_12_FIRST_DATE: LocalDate = '1964-10-01';
export const DEFAULT_CUTOVER_12: LocalDate = '2003-02-12'; // DV-12
export const DEFAULT_LEGAL_RATE_START: LocalDate = '2024-08-30';
export const SAVINGS_FIRST_DATE: LocalDate = '1991-02-01'; // DV-06
export const SAVINGS_NEW_RULE_DATE: LocalDate = '2012-05-04';

/** FJ − 1 = num / den, exato. Calcule J = roundInternal(A × num / den): multiplique antes de dividir (R-020). */
export interface InterestExcess {
  num: Decimal;
  den: Decimal;
}
const excess = (fj: Decimal): InterestExcess => ({
  num: fj.sub(ONE),
  den: ONE,
});

// Taxas diárias exatas (R-025, R-026): taxa % com até 6 casas ÷ 100 ÷ dias do período (28, 29, 30, 31 ou 365).
// Numerador inteiro sobre o denominador comum mmc(28, 29, 30, 31, 365) × 10⁸ → soma sem erro de arredondamento.
const LCM_DAYS = 27_563_340;
const DAY_RATE_DEN = D(LCM_DAYS).mul(100_000_000);
const perDayNumerator = (pct: Decimal, daysInPeriod: number): Decimal =>
  pct.mul(1_000_000).mul(LCM_DAYS / daysInPeriod);

/** R-029: a série precisa cobrir até t1 − 1 dia. */
function assertRateCoverage(p: IndexProvider, series: RateSeriesCode, t1: LocalDate): void {
  const { coveredThrough } = p.coverage(series);
  if (coveredThrough < plusDays(t1, -1)) {
    const next = plusDays(coveredThrough, 1);
    throw new CalcError('RATE_NOT_AVAILABLE', {
      series,
      date: next,
      maxUpdateDate: next,
    });
  }
}

/** Verifica, antes do laço das parcelas, se a série de juros cobre a data de atualização (t1). */
export function assertInterestCoverage(p: IndexProvider, rule: InterestRule, t1: LocalDate): void {
  switch (rule.kind) {
    case 'LEGAL_RATE_TEMA1368':
      assertRateCoverage(p, 'TAXA_LEGAL', t1);
      break;
    case 'LEGAL_RATE_12_6':
      if (t1 > (rule.legalRateStartDate ?? DEFAULT_LEGAL_RATE_START)) assertRateCoverage(p, 'TAXA_LEGAL', t1);
      break;
    case 'SAVINGS':
      assertRateCoverage(p, 'SELIC_META', t1);
      break;
    case 'SELIC_DAILY':
      assertRateCoverage(p, 'SELIC_DIARIA', t1);
      break;
    default:
      break;
  }
}

/** Taxa da poupança (% a.m.) no aniversário `date` (R-027). */
export function savingsRatePct(p: IndexProvider, date: LocalDate): Decimal {
  if (date < SAVINGS_NEW_RULE_DATE) return D('0.5');
  const target = p.selicTargetAt(date);
  if (target === undefined) throw new CalcError('RATE_NOT_AVAILABLE', { series: 'SELIC_META', date });
  if (target.gt('8.5')) return D('0.5');
  return roundSavingsRate(ONE.add(target.mul('0.7').div(100)).pow(ONE.div(12)).sub(1).mul(100));
}

/** R-023: juros de contagem. Simples: fração exata; composta: potência (FJ não é arredondado, R-024). */
function countingExcess(
  rule: Extract<InterestRule, { kind: 'COUNTING' }>,
  t0: LocalDate,
  t1: LocalDate,
): InterestExcess {
  const r = D(rule.ratePct).div(100);
  const nDays = daysBetween(t0, t1); // R-005
  const nMonths = comp(t1) - comp(t0);
  if (!rule.compound) {
    if (rule.period === 'DAY') return { num: r.mul(nDays), den: ONE };
    if (rule.period === 'MONTH')
      return rule.proRata ? { num: r.mul(nDays), den: D(30) } : { num: r.mul(nMonths), den: ONE };
    return rule.proRata ? { num: r.mul(nDays), den: D(360) } : { num: r.mul(nMonths), den: D(12) }; // YEAR
  }
  const base = r.add(1);
  if (rule.period === 'DAY') return excess(base.pow(nDays));
  if (rule.period === 'MONTH') return excess(base.pow(rule.proRata ? D(nDays).div(30) : D(nMonths)));
  return excess(base.pow(rule.proRata ? D(nDays).div(360) : D(nMonths).div(12))); // YEAR (DV-02)
}

/** Segmentos [início, fim) de valor diário constante em [origin, t1), cortados em cada mês e nas datas de `breaks`. */
function segments(
  origin: LocalDate,
  t1: LocalDate,
  breaks: LocalDate[],
  perDay: (d: LocalDate) => Decimal,
): RateSegment[] {
  const out: RateSegment[] = [];
  for (let d = origin; d < t1;) {
    let end = minDate(nextMonthStart(d), t1);
    for (const b of breaks) if (b > d && b < end) end = b;
    out.push({ start: d, end, perDay: perDay(d) });
    d = end;
  }
  return out;
}

/** Numerador diário da Taxa Legal: TL[mês(d)] ÷ 100 ÷ diasNoMês(d) (R-025). */
function legalRatePerDay(p: IndexProvider, d: LocalDate): Decimal {
  const tl = p.monthlyPct('TAXA_LEGAL', comp(d));
  if (tl === undefined)
    throw new CalcError('RATE_NOT_AVAILABLE', {
      series: 'TAXA_LEGAL',
      date: d,
    });
  return perDayNumerator(tl, daysInMonth(d));
}

/**
 * Prepara (FJ − 1) de cada parcela para t1 = data de atualização. Pré-condição: assertInterestCoverage.
 * A função devolvida só é chamada com t0 < t1 (R-006).
 */
export function makeInterest(
  p: IndexProvider,
  rule: InterestRule,
  t1: LocalDate,
): (t0: LocalDate) => InterestExcess {
  switch (rule.kind) {
    case 'NONE':
      return () => ({ num: D(0), den: ONE });
    case 'COUNTING': // R-023
      return (t0) => countingExcess(rule, t0, t1);
    case 'LEGAL_RATE_TEMA1368': {
      // R-025
      const origin = maxDate(TEMA1368_FIRST_DATE, p.coverage('TAXA_LEGAL').firstDate);
      const sum = new SegmentSum(segments(origin, t1, [], (d) => legalRatePerDay(p, d)));
      return (t0) => {
        if (t0 < origin)
          throw new CalcError('RATE_NOT_AVAILABLE', {
            series: 'TAXA_LEGAL',
            date: t0,
            firstDate: origin,
          });
        return excess(round8(ONE.add(sum.from(t0).div(DAY_RATE_DEN))));
      };
    }
    case 'LEGAL_RATE_12_6': {
      // R-026
      const c12 = rule.cutover12Date ?? DEFAULT_CUTOVER_12;
      const tl0 = rule.legalRateStartDate ?? DEFAULT_LEGAL_RATE_START;
      const six = perDayNumerator(D(6), 365); // 365 também em ano bissexto
      const twelve = perDayNumerator(D(12), 365);
      const sum = new SegmentSum(
        segments(RATE_6_12_FIRST_DATE, t1, [c12, tl0], (d) =>
          d < c12 ? six : d < tl0 ? twelve : legalRatePerDay(p, d),
        ),
      );
      return (t0) => {
        if (t0 < RATE_6_12_FIRST_DATE) {
          throw new CalcError('RATE_NOT_AVAILABLE', {
            series: 'JUROS_6_12',
            date: t0,
            firstDate: RATE_6_12_FIRST_DATE,
          });
        }
        return excess(round8(ONE.add(sum.from(t0).div(DAY_RATE_DEN))));
      };
    }
    case 'SAVINGS': {
      // R-027 (capitalização mensal)
      const rates = new Map<LocalDate, Decimal>();
      const rate = (date: LocalDate) => {
        let r = rates.get(date);
        if (!r) {
          r = savingsRatePct(p, date);
          rates.set(date, r);
        }
        return r;
      };
      return (t0) => {
        if (t0 < SAVINGS_FIRST_DATE) {
          throw new CalcError('RATE_NOT_AVAILABLE', {
            series: 'POUPANCA',
            date: t0,
            firstDate: SAVINGS_FIRST_DATE,
          });
        }
        const start = ymd(t0).d <= 28 ? t0 : compToDate(comp(t0) + 1, 1); // dias 29–31 → dia 1º seguinte
        const anniversary = ymd(start).d;
        let f = ONE;
        for (let c = comp(start); c < comp(t1); c++)
          f = f.mul(ONE.add(rate(compToDate(c, anniversary)).div(100)));
        return excess(f);
      };
    }
    case 'SELIC_DAILY': {
      // R-028: dias em [t0, t1)
      const { firstDate } = p.coverage('SELIC_DIARIA');
      const rows = p.dailyPct('SELIC_DIARIA', firstDate, t1);
      const dates = rows.map((r) => r.date);
      const acc = new SuffixProduct(rows.map((r) => r.pct));
      return (t0) => {
        if (t0 < firstDate)
          throw new CalcError('RATE_NOT_AVAILABLE', {
            series: 'SELIC_DIARIA',
            date: t0,
            firstDate,
          });
        return excess(acc.from(lowerBound(dates, t0)));
      };
    }
  }
}
