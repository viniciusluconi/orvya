/**
 * Equivalente no Orvya de cada modalidade da referência de mercado (`compare.ts`), com os textos da
 * tela. Módulo sem dependências: a página (no navegador) usa os rótulos sem carregar a comparação.
 */

export type Coverage = 'OWN' | 'OWN_OTHER_SYSTEM' | 'JUSBR' | 'NONE';
export type CoverageNote = 'ACCOUNT' | 'PUBLIC_ONLY';

/** Do melhor para o pior equivalente (o do órgão é o melhor entre as modalidades). */
export const COVERAGE_ORDER: Coverage[] = ['OWN', 'OWN_OTHER_SYSTEM', 'JUSBR', 'NONE'];
