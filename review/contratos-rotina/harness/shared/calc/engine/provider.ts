// engine/provider.ts
import type { Decimal } from './decimal';
import type { LocalDate } from './local-date';
import type { SeriesCode, SeriesCoverage } from './types';

/**
 * Acesso SÍNCRONO às séries. Todos os dados usados por calculate() precisam estar em memória antes da chamada
 * (em produção: loadProvider). Percentuais como publicados (0.56 = 0,56%).
 */
export interface IndexProvider {
  /** Início e último dia coberto da série. Lança Error se a série não foi carregada. */
  coverage(code: SeriesCode): SeriesCoverage;
  /** % da competência (índices mensais e TAXA_LEGAL); undefined se não publicado. */
  monthlyPct(code: SeriesCode, competence: number): Decimal | undefined;
  /** Dias publicados (dias úteis) em [from, toExclusive), em ordem crescente, % ao dia. */
  dailyPct(
    code: 'CDI_DIARIO' | 'SELIC_DIARIA',
    from: LocalDate,
    toExclusive: LocalDate,
  ): Array<{ date: LocalDate; pct: Decimal }>;
  /** Meta SELIC vigente na data (% a.a.); undefined se desconhecida. */
  selicTargetAt(date: LocalDate): Decimal | undefined;
}
