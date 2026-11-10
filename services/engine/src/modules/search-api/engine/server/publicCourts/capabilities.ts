import type { PublicSystem } from './courts';

/**
 * O que cada sistema lê (atualizar junto com os parsers): a matriz de capacidades do painel (Cobertura das buscas) e os avisos das modalidades da
 * Consulta processual (`process-search/catalog.ts`).
 */
export const SYSTEM_CAPABILITIES: Record<
  PublicSystem,
  { parties: string; lawyers: string; movements: string; judge: boolean }
> = {
  EPROC: { parties: 'polos e papel', lawyers: 'com OAB', movements: 'todos', judge: true },
  ESAJ: {
    parties: 'papel → polo',
    lawyers: 'OAB quando o portal mostra',
    movements: 'até o teto de páginas',
    judge: true,
  },
  PROJUDI: {
    parties: 'polos (papel só com conta)',
    lawyers: 'com OAB',
    movements: 'tabela; parcial quando a página enche',
    judge: true,
  },
  PJE: {
    parties: 'polos e papel',
    lawyers: 'com OAB',
    movements: 'completo quando a contagem confere',
    judge: true,
  },
  TJSE: { parties: 'polos', lawyers: 'quando o portal mostra', movements: 'por página', judge: true },
  STJ: { parties: 'papel → polo', lawyers: 'com OAB', movements: 'todas as fases', judge: true },
};
