import type { PublicCourt } from '@prisma/client';
import { ACCOUNT_PROFILES } from '../publicCourts/courtAccount';
import {
  courtGrade,
  courtHasGrade,
  gradeProfiles,
  isPublicCourt,
  PUBLIC_COURT_DEFS,
  type PublicCourtDef,
} from '../publicCourts/courts';
import { COVERAGE_ORDER, type Coverage, type CoverageNote } from './labels';
import referenceJson from './market-reference-20261014.json';
import {
  marketReferenceSchema,
  type MarketReference,
  type ReferenceModality,
  type ReferenceOrgan,
} from './schema';
/** Fora dos conectores do processo: o Orvya não tem equivalente, mesmo lendo o tribunal. */
const outside = (reason: string) => ({ coverage: 'NONE' as const, reason });

/**
 * Correções das inferências por modalidade (id do documento), sempre com o motivo. Sem elas, o
 * tribunal lido pelo Orvya faria estas modalidades parecerem "por outro sistema", mas são sistemas
 * à parte do processo judicial: execução penal (VEP/SEEU), precatórios, processos administrativos
 * do tribunal, corregedoria e balcão virtual.
 */
export const OVERRIDES: Record<string, { coverage: Coverage; notes?: CoverageNote[]; reason: string }> = {
  M347: outside('Execução penal do TJDFT (VEP), sistema próprio.'),
  M358: outside('Execução penal do TJES, sistema próprio.'),
  M377: outside('Vara de execuções penais do TJMA, sistema próprio.'),
  M432: outside('Execuções penais do TJPB, sistema próprio.'),
  M434: outside('VEP do TJPB, sistema próprio.'),
  M472: outside('Execuções penais do TJRJ (Projudi da VEP), sistema próprio.'),
  M508: outside('Execuções criminais do TJRS, sistema próprio.'),
  M536: outside('Vara de execução criminal do TJSP, sistema próprio.'),
  M474: outside('Precatórios do TJRJ: consulta de pagamentos, não do processo.'),
  M518: outside('Precatórios do TJSC: consulta de pagamentos, não do processo.'),
  M660: outside('Precatórios e RPV do TRF1: consulta de pagamentos, não do processo.'),
  M535: outside('Requisitórios do TJSP: consulta de pagamentos, não do processo.'),
  M329: outside('Processo administrativo do TJBA (SIGA).'),
  M340: outside('Processos administrativos do TJCE (CPA).'),
  M366: outside('Processo administrativo digital do TJGO.'),
  M363: outside('Balcão virtual do TJGO: atendimento, não consulta do processo.'),
  M429: outside('Corregedoria do TJPB: procedimentos administrativos.'),
  // O conector do CNJ lê o PJe da Corregedoria Nacional; o do plenário fica atrás do CAPTCHA do AWS WAF.
  M013: outside('PJe do plenário do CNJ: CAPTCHA do AWS WAF, sem leitura própria.'),
  M014: outside('PJe do plenário do CNJ: CAPTCHA do AWS WAF, sem leitura própria.'),
};

export type ComparedModality = ReferenceModality & {
  coverage: Coverage;
  notes: CoverageNote[];
  /** O que o Orvya usa no lugar ("TJPR — eproc", "JUS.BR"); `null` sem equivalente. */
  orvya: string | null;
};

export type ComparedOrgan = Omit<ReferenceOrgan, 'modalities'> & {
  /** Conector do Orvya do mesmo tribunal (`null` sem conector). */
  court: PublicCourt | null;
  /** O melhor equivalente entre as modalidades do órgão. */
  coverage: Coverage;
  counts: Record<Coverage, number>;
  modalities: ComparedModality[];
};

export type ComparedReference = {
  capturedAt: string;
  organs: ComparedOrgan[];
  totals: { organs: number; modalities: number } & Record<Coverage, number>;
};

let parsed: MarketReference | null = null;

/** O JSON validado pelo schema (uma vez por processo). */
export function marketReference(): MarketReference {
  parsed ??= marketReferenceSchema.parse(referenceJson);
  return parsed;
}

/** Conector do Orvya pelo código do órgão ("TRT02" → TRT2; Projudi do TJPR → TJPR_PROJUDI). */
export function orvyaCourt(code: string, system?: ReferenceModality['system']): PublicCourt | null {
  const normalized = code.toUpperCase().replace(/^(TRF|TRT)0(\d)$/, '$1$2');
  if (!isPublicCourt(normalized)) return null;
  return normalized === 'TJPR' && system === 'PROJUDI' ? 'TJPR_PROJUDI' : normalized;
}

/** O JUS.BR é a alternativa nacional (Estadual, Federal, Trabalho e o STF por classe e número). */
function jusbrCovers(organ: ReferenceOrgan): boolean {
  return (
    organ.segment === 'STATE' ||
    organ.segment === 'FEDERAL' ||
    organ.segment === 'LABOR' ||
    organ.code === 'STF'
  );
}

function hostOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** Endereços antigos da mesma consulta: o `ww2.stj.jus.br/processo/pesquisa` redireciona ao `processo.stj.jus.br`. */
const HOST_ALIASES: Record<string, string> = { 'ww2.stj.jus.br': 'processo.stj.jus.br' };

/** O perfil do Orvya lê a modalidade pelo mesmo sistema ou pelo mesmo endereço. */
function sameReader(profile: PublicCourtDef, modality: ReferenceModality): boolean {
  if (profile.system === modality.system) return true;
  if (!modality.host) return false;
  const host = HOST_ALIASES[modality.host] ?? modality.host;
  return [profile.baseUrl, profile.portalUrl, profile.accountBaseUrl].some((url) => hostOf(url) === host);
}

function compareModality(organ: ReferenceOrgan, modality: ReferenceModality): ComparedModality {
  const override = OVERRIDES[modality.id];
  if (override)
    return {
      ...modality,
      coverage: override.coverage,
      notes: override.notes ?? [],
      orvya: override.coverage === 'JUSBR' ? 'JUS.BR' : null,
    };
  const national = (): ComparedModality =>
    jusbrCovers(organ) && modality.country === 'BR'
      ? { ...modality, coverage: 'JUSBR', notes: [], orvya: 'JUS.BR' }
      : { ...modality, coverage: 'NONE', notes: [], orvya: null };
  if (modality.country !== 'BR') return { ...modality, coverage: 'NONE', notes: [], orvya: null };
  if (modality.system === 'JUSBR') return national();
  const court = orvyaCourt(organ.code, modality.system);
  if (!court) return national();
  const grade = modality.grade ?? courtGrade(court);
  if (!courtHasGrade(court, grade)) return national();
  const profiles = gradeProfiles(court, grade);
  const own = profiles.find((profile) => sameReader(profile, modality));
  const account = court in ACCOUNT_PROFILES;
  const notes: CoverageNote[] = modality.login ? [account ? 'ACCOUNT' : 'PUBLIC_ONLY'] : [];
  return {
    ...modality,
    coverage: own ? 'OWN' : 'OWN_OTHER_SYSTEM',
    notes,
    orvya: (own ?? profiles[0])?.label ?? PUBLIC_COURT_DEFS[court].label,
  };
}

const emptyCounts = (): Record<Coverage, number> => ({ OWN: 0, OWN_OTHER_SYSTEM: 0, JUSBR: 0, NONE: 0 });

/** Referência inteira comparada (memorizada: depende só do JSON e do catálogo em código). */
let compared: ComparedReference | null = null;

export function compareMarketReference(): ComparedReference {
  if (compared) return compared;
  const reference = marketReference();
  const totals = { organs: reference.organs.length, modalities: 0, ...emptyCounts() };
  const organs = reference.organs.map((organ): ComparedOrgan => {
    const modalities = organ.modalities.map((modality) => compareModality(organ, modality));
    const counts = emptyCounts();
    for (const modality of modalities) {
      counts[modality.coverage] += 1;
      totals[modality.coverage] += 1;
    }
    totals.modalities += modalities.length;
    return {
      ...organ,
      court: orvyaCourt(organ.code),
      coverage: COVERAGE_ORDER.find((coverage) => counts[coverage] > 0) ?? 'NONE',
      counts,
      modalities,
    };
  });
  compared = { capturedAt: reference.capturedAt, organs, totals };
  return compared;
}
