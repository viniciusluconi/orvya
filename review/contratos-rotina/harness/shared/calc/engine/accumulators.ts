// engine/accumulators.ts
import { ONE, ZERO, type Decimal } from './decimal';
import { daysBetween, type LocalDate } from './local-date';

/** Primeiro índice i com sorted[i] >= key (datas ISO e 'YYYY-MM' comparam como texto). */
export function lowerBound(sorted: readonly string[], key: string): number {
  let lo = 0,
    hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] < key) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Produtos acumulados do fim para o início: from(i) = Π_{j ≥ i} (1 + pct_j / 100); from(length) = 1.
 * Construído uma vez por cálculo (a data final é a mesma para todas as parcelas); consulta O(1).
 */
export class SuffixProduct {
  private readonly acc: Decimal[];
  constructor(pcts: readonly Decimal[]) {
    this.acc = new Array<Decimal>(pcts.length + 1);
    this.acc[pcts.length] = ONE;
    for (let i = pcts.length - 1; i >= 0; i--) this.acc[i] = this.acc[i + 1].mul(ONE.add(pcts[i].div(100)));
  }
  get length(): number {
    return this.acc.length - 1;
  }
  from(i: number): Decimal {
    return this.acc[Math.min(Math.max(i, 0), this.length)];
  }
}

/** Segmento [start, end) com valor diário constante `perDay` (na Taxa Legal: numerador inteiro exato). */
export interface RateSegment {
  start: LocalDate;
  end: LocalDate;
  perDay: Decimal;
}

/**
 * Soma de valores diários de uma data até o fim do último segmento: from(t0) = Σ_{d = t0}^{fim − 1} perDay(d).
 * Os segmentos devem ser contíguos e crescentes. Equivale à soma dia a dia (R-025, R-026).
 */
export class SegmentSum {
  private readonly starts: LocalDate[];
  private readonly suffix: Decimal[];
  constructor(private readonly segs: readonly RateSegment[]) {
    this.starts = segs.map((s) => s.start);
    this.suffix = new Array<Decimal>(segs.length + 1);
    this.suffix[segs.length] = ZERO;
    for (let i = segs.length - 1; i >= 0; i--) {
      this.suffix[i] = this.suffix[i + 1].add(segs[i].perDay.mul(daysBetween(segs[i].start, segs[i].end)));
    }
  }
  from(t0: LocalDate): Decimal {
    const k = lowerBound(this.starts, t0); // primeiro segmento com start >= t0
    if (k < this.segs.length && this.starts[k] === t0) return this.suffix[k];
    if (k === 0) return this.suffix[0]; // t0 antes do primeiro segmento (chamador valida)
    const s = this.segs[k - 1]; // segmento que contém t0
    if (t0 >= s.end) return this.suffix[k];
    return s.perDay.mul(daysBetween(t0, s.end)).add(this.suffix[k]);
  }
}
