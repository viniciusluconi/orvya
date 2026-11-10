import type { PublicCourt } from '@prisma/client';
/**
 * Consultar processos (JUS.BR / PDPJ): tipos e listas compartilhados entre as telas
 * (`src/features/process-lookup/`), as rotas (`src/app/api/jusbr/`) e o servidor
 * (`src/server/jusbr/`). A busca é pelo número CNJ, pela OAB do advogado ou pela classe e número
 * do STF, e usa só a linha da busca (`LookupRow`). O monitoramento explícito consulta andamentos públicos no worker; a busca/cadastro não traz documentos do
 * JUS.BR.
 */

/**
 * Como a conta da plataforma entra no SSO do PJe (card do painel): certificado digital A1 (.pfx)
 * ou CPF e senha. Ambos usam a chave TOTP quando o SSO pede o segundo fator.
 */
export const JUSBR_AUTH_METHODS = [
  { value: 'CERTIFICATE', label: 'Certificado digital (.pfx)' },
  { value: 'PASSWORD', label: 'CPF e senha' },
] as const;
export type JusbrAuthMethod = (typeof JUSBR_AUTH_METHODS)[number]['value'];
/** Tamanho máximo do .pfx enviado pelo painel. */
export const JUSBR_MAX_PFX_BYTES = 100 * 1024;

// ---------- Busca ----------

/** "Pesquisar por" (modalidades do portal usadas pelo Orvya). */
export const JUSBR_SEARCH_TYPES = [
  { value: 'NUMERO', label: 'Número do Processo' },
  { value: 'OAB', label: 'OAB' },
  { value: 'STF', label: 'STF – Por Classe e Número' },
] as const;
export type JusbrSearchType = (typeof JUSBR_SEARCH_TYPES)[number]['value'];
/** Classes do STF aceitas na busca "Por Classe e Número" (lista do portal). */
export const STF_CLASSES = [
  'AC',
  'ACO',
  'ADC',
  'ADI',
  'ADO',
  'ADPF',
  'AI',
  'AImp',
  'AO',
  'AOE',
  'AP',
  'AR',
  'ARE',
  'AS',
  'CC',
  'Cm',
  'EI',
  'EL',
  'EP',
  'Ext',
  'HC',
  'HD',
  'IF',
  'Inq',
  'MI',
  'MS',
  'PADM',
  'Pet',
  'PPE',
  'PSV',
  'RC',
  'Rcl',
  'RE',
  'RHC',
  'RHD',
  'RMI',
  'RMS',
  'RvC',
  'SIRDR',
  'SL',
  'SS',
  'STA',
  'STP',
  'TPA',
] as const;

/** Tamanho máximo do cursor da página seguinte. */
export const JUSBR_CURSOR_MAX = 500;
/**
 * Cursor da página seguinte (OAB e STF): os valores de `searchAfter` da página anterior unidos por
 * vírgula (`parseSearchPage`), como números, datas e identificadores. Ele volta do navegador e sai
 * para o PDPJ com a conta da plataforma, então só aceita letras sem acento, dígitos e `_.:+-`
 * entre as vírgulas: espaços, aspas, `<`, `>`, barras e outros símbolos são recusados (o servidor
 * também não emite cursor fora deste formato).
 */
export const JUSBR_CURSOR_PATTERN = /^[0-9A-Za-z_.:+-]+(?:,[0-9A-Za-z_.:+-]+)*$/;

/** Se `value` é um cursor no formato aceito (`JUSBR_CURSOR_PATTERN`, até `JUSBR_CURSOR_MAX`). */
export function isJusbrCursor(value: string): boolean {
  return value.length <= JUSBR_CURSOR_MAX && JUSBR_CURSOR_PATTERN.test(value);
}

/**
 * Critério validado da busca (`jusbrSearchQuerySchema`). `value` já vai no formato do parâmetro do
 * portal: os 20 dígitos do CNJ, a OAB ("PR94049") ou "CLASSE-número" do STF ("ADI-1234").
 * `cursor`: a página seguinte (`searchAfter`), na OAB e no STF, no formato de `JUSBR_CURSOR_PATTERN`.
 */
export type JusbrSearchCriteria = {
  type: JusbrSearchType;
  value: string;
  cursor: string | null;
};

// ---------- Resultados ----------

export type LookupCodeName = { code: number | null; name: string };

export type LookupParty = {
  name: string;
  pole: 'ACTIVE' | 'PASSIVE' | 'THIRD';
  /** "AUTOR", "RÉU", "APELANTE"… */
  role: string | null;
  kind: 'INDIVIDUAL' | 'COMPANY' | null;
  /**
   * CPF (11 dígitos) ou CNPJ (14 caracteres, numérico ou alfanumérico) sem a máscara: fica no
   * servidor; as telas recebem `null`.
   */
  document: string | null;
  /**
   * Consulta pública dos tribunais: dígitos visíveis do CPF/CNPJ mascarado pelo portal ("076"),
   * usados só para conferir um homônimo do escritório (fica no servidor, como o documento).
   */
  documentPrefix?: string | null;
  lawyers: { name: string; oab: string | null }[];
};

/**
 * Fonte da linha: o JUS.BR (`PDPJ`, padrão das linhas sem este campo), a consulta pública de um
 * tribunal (`TJPR`, `TJSC`, `TJRS`, `TJSP`), com o sistema ("eproc", "e-SAJ"), ou as comunicações
 * do DJEN (`DJEN`: resumo das publicações, partes pelos destinatários, sem CPF/CNPJ) ou a capa do
 * DataJud (`DATAJUD`: códigos da TPU, sem partes; só no servidor, no enriquecimento).
 */
export type LookupSource = {
  connector: 'PDPJ' | 'DJEN' | 'DATAJUD' | PublicCourt;
  system: string | null;
  collectedAt: string;
  movementsComplete?: boolean;
};

/** Andamento público lido junto com a linha (só no servidor: gravado no cadastro do processo). */
export type LookupMovement = {
  key: string;
  at: string;
  description: string;
  detail: string | null;
  sequence: number | null;
  /** Instância e sistema do ato (o recurso pode usar outro sistema); ausentes nas linhas antigas. */
  grade?: 'G1' | 'G2' | 'TR' | 'SUP';
  system?: 'EPROC' | 'ESAJ' | 'PROJUDI' | 'PJE' | 'TJSE' | 'STJ';
  movedBy?: string | null;
};

/**
 * Tramitação resumida (JUS.BR): grau, tribunal, órgão, classe, situação e datas, para o retrato da
 * fonte do cadastro (`MatterSourceSnapshot`). Sem partes nem documentos.
 */
export type LookupPhase = {
  degree: string | null;
  court: string | null;
  division: string | null;
  classe: string | null;
  active: boolean;
  distributedAt: string | null;
  lastMovementAt: string | null;
};

/** Linha da busca (a primeira tramitação relevante do processo). */
export type LookupRow = {
  /** Número com a máscara CNJ. */
  number: string;
  digits: string;
  court: {
    acronym: string | null;
    name: string | null;
    jtr: string | null;
    segment: string | null;
  };
  /** "G1", "G2", "JE", "TR"… */
  degree: string | null;
  /** "aaaa-mm-ddThh:mm" na hora local do tribunal. */
  filedAt: string | null;
  distributedAt: string | null;
  lastMovementAt: string | null;
  lastMovement: string | null;
  classe: LookupCodeName | null;
  subjects: LookupCodeName[];
  division: { id: number | null; name: string } | null;
  parties: LookupParty[];
  claimAmount: number | null;
  /** Quantidade de tramitações (fases) do processo. */
  phases: number;
  /** Alguma tramitação ativa (JUS.BR, `ativo`); `undefined` em linhas antigas e dos tribunais. */
  active?: boolean | null;
  /** Tramitações resumidas (JUS.BR), até `LOOKUP_ROW_LIMITS.phases`. */
  phaseList?: LookupPhase[];
  /** Magistrado e situação informados pelo tribunal (consulta pública). */
  judge?: string | null;
  status?: string | null;
  /** Fonte da linha (sem o campo: JUS.BR). */
  source?: LookupSource;
  /** Andamentos da consulta pública (só no servidor; as telas não os recebem). */
  movements?: LookupMovement[];
};

/**
 * Uma página da busca. Pelo número, a página é única; pela OAB e pelo STF, `cursor` traz a página
 * seguinte, cada uma uma consulta na cota. A tela de OAB percorre essas páginas no worker.
 */
export type LookupSearchResult = {
  rows: LookupRow[];
  /** Processos encontrados no JUS.BR (todas as páginas, com os que não aparecem). */
  total: number;
  /** Itens desta página que não aparecem (processo sigiloso ou sem número CNJ). */
  hidden: number;
  cursor: string | null;
  /**
   * Metadados brutos exclusivos da coleta persistida; não confundem filtro com fim.
   * `unknownSecrecy`: linhas da página sem `nivelSigilo` no processo (medição, item 0.3).
   */
  pagination?: { rawCount: number; invalidCursor: boolean; unknownSecrecy?: number };
};
/**
 * Tetos da linha enviada no "Cadastrar no Orvya" (`lookupRowSchema`). A tela corta a linha nesses
 * tetos antes de enviar (`lookupImportRow`): o JUS.BR não tem limite (ex.: um banco com dezenas de
 * advogados), e a linha da tela é só a reserva da linha completa guardada no servidor.
 */
export const LOOKUP_ROW_LIMITS = {
  name: 300,
  courtAcronym: 20,
  jtr: 10,
  segment: 60,
  degree: 20,
  role: 100,
  oab: 40,
  lastMovement: 2000,
  subjects: 30,
  parties: 200,
  lawyers: 50,
  phases: 100,
  claimAmount: 9_999_999_999_999.99,
} as const;

function cut(value: string | null, max: number): string | null {
  const trimmed = value?.slice(0, max).trim();
  return trimmed ? trimmed : null;
}

function integerOrNull(value: number | null): number | null {
  return value !== null && Number.isInteger(value) ? value : null;
}

function codeNameCut(value: LookupCodeName): LookupCodeName | null {
  const name = cut(value.name, LOOKUP_ROW_LIMITS.name);
  return name ? { code: integerOrNull(value.code), name } : null;
}

/** Linha da tela → corpo do cadastro: só os campos da `LookupRow`, dentro dos tetos do schema. */
export function lookupImportRow(row: LookupRow): LookupRow {
  const limits = LOOKUP_ROW_LIMITS;
  const divisionName = row.division ? cut(row.division.name, limits.name) : null;
  return {
    number: row.number,
    digits: row.digits,
    court: {
      acronym: cut(row.court.acronym, limits.courtAcronym),
      name: cut(row.court.name, limits.name),
      jtr: cut(row.court.jtr, limits.jtr),
      segment: cut(row.court.segment, limits.segment),
    },
    degree: cut(row.degree, limits.degree),
    filedAt: row.filedAt,
    distributedAt: row.distributedAt,
    lastMovementAt: row.lastMovementAt,
    lastMovement: cut(row.lastMovement, limits.lastMovement),
    classe: row.classe ? codeNameCut(row.classe) : null,
    subjects: row.subjects
      .flatMap((subject) => {
        const value = codeNameCut(subject);
        return value ? [value] : [];
      })
      .slice(0, limits.subjects),
    division:
      row.division && divisionName ? { id: integerOrNull(row.division.id), name: divisionName } : null,
    parties: row.parties.slice(0, limits.parties).flatMap((party) => {
      const name = cut(party.name, limits.name);
      if (!name) return [];
      return [
        {
          name,
          pole: party.pole,
          role: cut(party.role, limits.role),
          kind: party.kind,
          document: null,
          lawyers: party.lawyers.slice(0, limits.lawyers).map((lawyer) => ({
            name: lawyer.name.slice(0, limits.name),
            oab: cut(lawyer.oab, limits.oab),
          })),
        },
      ];
    }),
    claimAmount:
      row.claimAmount !== null && row.claimAmount >= 0 && row.claimAmount <= limits.claimAmount
        ? row.claimAmount
        : null,
    phases: Math.min(Math.max(0, Math.trunc(row.phases)), limits.phases),
    ...(row.active !== undefined ? { active: row.active } : {}),
    ...(row.phaseList?.length
      ? {
          phaseList: row.phaseList.slice(0, limits.phases).map((phase) => ({
            degree: cut(phase.degree, limits.degree),
            court: cut(phase.court, limits.courtAcronym),
            division: cut(phase.division, limits.name),
            classe: cut(phase.classe, limits.name),
            active: phase.active,
            distributedAt: phase.distributedAt,
            lastMovementAt: phase.lastMovementAt,
          })),
        }
      : {}),
    ...(row.judge !== undefined ? { judge: cut(row.judge, limits.name) } : {}),
    ...(row.status !== undefined ? { status: cut(row.status, limits.name) } : {}),
    ...(row.source ? { source: row.source } : {}),
  };
}
