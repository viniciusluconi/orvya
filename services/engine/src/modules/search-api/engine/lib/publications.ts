import { BRAZIL_STATES } from './states';

/**
 * Siglas de tribunal do seletor "Tribunais" (`GET /api/djen/courts`): CNJ e os tribunais (STF, STJ, TST, TSE, STM, TRF1–TRF6, TRT1–TRT24, TRE-<UF>, TJ<UF>, TJMs).
 */
export function djenCourts(): string[] {
  const trf = Array.from({ length: 6 }, (_, index) => `TRF${index + 1}`);
  const trt = Array.from({ length: 24 }, (_, index) => `TRT${index + 1}`);
  const tre = BRAZIL_STATES.map((state) => `TRE-${state.uf}`);
  const tj = BRAZIL_STATES.map((state) => (state.uf === 'DF' ? 'TJDFT' : `TJ${state.uf}`));
  return ['CNJ', 'STF', 'STJ', 'TST', 'TSE', 'STM', ...trf, ...trt, ...tre, ...tj, 'TJMMG', 'TJMRS', 'TJMSP'];
}

/** Tribunais usados para dividir consultas que atingem o teto do DJEN, sem o STF. */
export const DJEN_QUERY_COURTS = djenCourts().filter((court) => court !== 'STF');
