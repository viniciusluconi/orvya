// engine/in-memory-provider.ts
import { D, type Decimal } from './decimal';
import { compToYm, type LocalDate } from './local-date';
import { lowerBound } from './accumulators';
import type { IndexProvider } from './provider';
import type { SeriesCode, SeriesCoverage } from './types';

/** Formato das séries em memória; produzido por loadProvider a partir do banco. */
export type SeriesData = {
  periodicity: 'MONTHLY' | 'DAILY' | 'EVENT';
  firstDate: LocalDate;
  coveredThrough: LocalDate;
  values?: Record<string, string>; // 'YYYY-MM' (mensal) ou 'YYYY-MM-DD' (diária) → %
  changes?: Array<[LocalDate, string]>; // EVENT (SELIC_META): [data de vigência, % a.a.] em ordem crescente
};

export class InMemoryProvider implements IndexProvider {
  private readonly daily = new Map<
    string,
    { dates: LocalDate[]; rows: Array<{ date: LocalDate; pct: Decimal }> }
  >();

  constructor(private readonly data: Record<string, SeriesData>) {
    for (const [code, s] of Object.entries(data)) {
      if (typeof s !== 'object' || s.periodicity !== 'DAILY') continue; // ignora chaves como "_comment"
      const rows = Object.entries(s.values ?? {})
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([date, v]) => ({ date, pct: D(v) }));
      this.daily.set(code, { dates: rows.map((r) => r.date), rows });
    }
  }
  private s(code: string): SeriesData {
    const s = this.data[code];
    if (!s) throw new Error(`Série não carregada: ${code}`);
    return s;
  }
  coverage(code: SeriesCode): SeriesCoverage {
    const s = this.s(code);
    return { firstDate: s.firstDate, coveredThrough: s.coveredThrough };
  }
  monthlyPct(code: SeriesCode, competence: number): Decimal | undefined {
    const v = this.s(code).values?.[compToYm(competence)];
    return v === undefined ? undefined : D(v);
  }
  dailyPct(code: 'CDI_DIARIO' | 'SELIC_DIARIA', from: LocalDate, toExclusive: LocalDate) {
    this.s(code);
    const d = this.daily.get(code)!;
    return d.rows.slice(lowerBound(d.dates, from), lowerBound(d.dates, toExclusive));
  }
  selicTargetAt(date: LocalDate): Decimal | undefined {
    let v: string | undefined;
    for (const [d, val] of this.s('SELIC_META').changes ?? []) {
      if (d > date) break;
      v = val;
    }
    return v === undefined ? undefined : D(v);
  }
}
