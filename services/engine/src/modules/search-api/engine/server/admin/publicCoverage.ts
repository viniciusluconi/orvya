import { getPublicCourtConfig } from '../publicCourts/config';
import { courtHasGrade, GRADE_LABELS, PUBLIC_COURT_DEFS, PUBLIC_COURTS, PUBLIC_GRADES } from '../publicCourts/courts';
import { BOARD_GROUPS, courtGroup, type BoardGroup } from './statusBoard';

/**
 * Cobertura pública dos tribunais (página "Cobertura dos tribunais" do site, 03/12/2026): por
 * tribunal, a sigla, o nome, as UFs, as instâncias, os sistemas e a forma de coleta — direto no
 * tribunal (conector próprio ligado) ou pelo JUS.BR (PDPJ). Sem dados de uso nem configuração.
 */

const TRT_UF: Record<string, string[]> = {
  TRT1: ['RJ'], TRT2: ['SP'], TRT3: ['MG'], TRT4: ['RS'], TRT5: ['BA'], TRT6: ['PE'], TRT7: ['CE'], TRT8: ['PA', 'AP'],
  TRT9: ['PR'], TRT10: ['DF', 'TO'], TRT11: ['AM', 'RR'], TRT12: ['SC'], TRT13: ['PB'], TRT14: ['RO', 'AC'], TRT15: ['SP'],
  TRT16: ['MA'], TRT17: ['ES'], TRT18: ['GO'], TRT19: ['AL'], TRT20: ['SE'], TRT21: ['RN'], TRT22: ['PI'], TRT23: ['MT'],
  TRT24: ['MS'],
};
const TRF_UF: Record<string, string[]> = {
  TRF1: ['AC', 'AM', 'AP', 'BA', 'DF', 'GO', 'MA', 'MT', 'PA', 'PI', 'RO', 'RR', 'TO'],
  TRF2: ['RJ', 'ES'],
  TRF3: ['SP', 'MS'],
  TRF4: ['RS', 'SC', 'PR'],
  TRF5: ['PE', 'AL', 'CE', 'PB', 'RN', 'SE'],
  TRF6: ['MG'],
};

/** UFs atendidas pelo tribunal ("TRF4" → RS, SC e PR), e não só a da sede, que é a do catálogo do banco. */
export function ufsOf(acronym: string): string[] {
  if (TRT_UF[acronym]) return TRT_UF[acronym];
  if (TRF_UF[acronym]) return TRF_UF[acronym];
  if (acronym === 'TJDFT') return ['DF'];
  const match = /^(?:TJ|JF)([A-Z]{2})$/.exec(acronym);
  return match ? [match[1]] : ['Nacional'];
}

type CoverageCourt = {
  acronym: string;
  name: string;
  group: BoardGroup;
  ufs: string[];
  grades: string[];
  systems: string[];
  /** DIRECT: coleta direta no tribunal; JUSBR: pelo JUS.BR (PDPJ) e pelas publicações do DJEN. */
  source: 'DIRECT' | 'JUSBR';
};

export async function publicCoverage() {
  const configs = await Promise.all(PUBLIC_COURTS.map((court) => getPublicCourtConfig(court)));
  const byAcronym = new Map<string, CoverageCourt>();
  PUBLIC_COURTS.forEach((court, index) => {
    const def = PUBLIC_COURT_DEFS[court];
    const config = configs[index];
    const direct = config.enabled && !config.jusbrOnly && !def.noReader;
    const grades = PUBLIC_GRADES.filter((grade) => courtHasGrade(court, grade)).map((grade) => GRADE_LABELS[grade]);
    // Rótulo do sistema sem a instância ("eproc (2º grau)" → "eproc").
    const system = def.systemLabel.replace(/\s*\(.*\)$/, '');
    const current = byAcronym.get(def.acronym);
    if (!current) {
      byAcronym.set(def.acronym, {
        acronym: def.acronym,
        name: def.name,
        group: courtGroup(court),
        ufs: ufsOf(def.acronym),
        grades,
        systems: [system],
        source: direct ? 'DIRECT' : 'JUSBR',
      });
      return;
    }
    for (const grade of grades) if (!current.grades.includes(grade)) current.grades.push(grade);
    if (!current.systems.includes(system)) current.systems.push(system);
    if (direct) current.source = 'DIRECT';
  });
  const courts = [...byAcronym.values()];
  return {
    at: new Date().toISOString(),
    summary: {
      courts: courts.length,
      direct: courts.filter((court) => court.source === 'DIRECT').length,
      jusbr: courts.filter((court) => court.source === 'JUSBR').length,
    },
    groups: BOARD_GROUPS.filter((group) => ['STATE', 'FEDERAL', 'LABOR', 'SUPERIOR'].includes(group.key)).map((group) => ({
      key: group.key,
      label: group.label,
      courts: courts.filter((court) => court.group === group.key),
    })),
  };
}
