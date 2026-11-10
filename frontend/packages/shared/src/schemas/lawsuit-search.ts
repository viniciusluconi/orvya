// Busca automática de processos (LawsuitMonitor): tipos de busca, contratos e validações compartilhados pela API e pela tela.
import { z } from 'zod';
import { UFS } from '../enums';
import { isValidCnj, onlyDigits } from '../validators';

/** Modos persistidos em `LawsuitMonitor.mode`. `COURT_SELECTION` é legado: só o CNJ em um tribunal escolhido. */
export const LAWSUIT_MONITOR_MODES = ['CNJ', 'COURT_SELECTION', 'OAB_BATCH', 'MODALITY'] as const;
export type LawsuitMonitorMode = (typeof LAWSUIT_MONITOR_MODES)[number];
export const LAWSUIT_MONITOR_STATUSES = ['QUEUED', 'RUNNING', 'PAUSED', 'FOUND', 'NOT_FOUND', 'FAILED', 'LINKED'] as const;
export type LawsuitMonitorStatus = (typeof LAWSUIT_MONITOR_STATUSES)[number];
export const LAWSUIT_MONITOR_STATUS_LABEL: Record<LawsuitMonitorStatus, string> = {
  QUEUED: 'Na fila',
  RUNNING: 'Buscando',
  PAUSED: 'Pausada',
  FAILED: 'Falhou',
  FOUND: 'Encontrado',
  NOT_FOUND: 'Não encontrado',
  LINKED: 'Vinculado',
};
/** Situações de busca ainda em execução no servidor. */
export const LAWSUIT_MONITOR_PENDING_STATUSES: readonly LawsuitMonitorStatus[] = ['QUEUED', 'RUNNING'];
export const MAX_CNJ_PER_SEARCH = 40;
export const MAX_COURTS_PER_OAB_SEARCH = 40;
/** Modalidade do catálogo da API Buscas usada pela busca por OAB (Comunica/DJEN). */
export const OAB_SEARCH_MODALITY_ID = 'djen.oab';

/** Grupos de resultados: buscas individuais, em lote e vínculos de monitoramento. */
export const LAWSUIT_SEARCH_GROUPS = ['INDIVIDUAL', 'BATCH', 'LINKS'] as const;
export type LawsuitSearchGroup = (typeof LAWSUIT_SEARCH_GROUPS)[number];

/**
 * Tipos de busca oferecidos ao escritório. Cada tipo tem uma única identidade, finalidade e regra de
 * monitoramento; os modos persistidos (inclusive os legados) pertencem a exatamente um tipo.
 * - CNJ: rota automática pelo número (Comunica/DJEN, conector do tribunal, JUS.BR e DataJud), em até 40 números.
 * - OAB: processos com publicações da inscrição no DJEN, em todos os tribunais ou nos escolhidos.
 * - SOURCE: somente a fonte escolhida no catálogo (sistema do tribunal e instância, JUS.BR ou STF), sem alternativa.
 */
export const LAWSUIT_SEARCH_KINDS = ['CNJ', 'OAB', 'SOURCE'] as const;
export type LawsuitSearchKind = (typeof LAWSUIT_SEARCH_KINDS)[number];

export interface LawsuitSearchKindInfo {
  label: string;
  description: string;
  /** Modo gravado nas buscas criadas por este tipo. */
  mode: LawsuitMonitorMode;
  /** Modos persistidos que pertencem a este tipo (o primeiro é o atual). */
  modes: readonly LawsuitMonitorMode[];
  group: Exclude<LawsuitSearchGroup, 'LINKS'>;
  /** A importação solicita monitoramento sem a opção marcada. */
  monitorOnImport: boolean;
}

export const LAWSUIT_SEARCH_KIND: Record<LawsuitSearchKind, LawsuitSearchKindInfo> = {
  CNJ: {
    label: 'Pelo número CNJ',
    description:
      'Identifica o tribunal pelo número e consulta automaticamente as fontes disponíveis: Diário de Justiça Eletrônico Nacional, sistema do tribunal e JUS.BR.',
    mode: 'CNJ',
    modes: ['CNJ'],
    group: 'INDIVIDUAL',
    monitorOnImport: true,
  },
  OAB: {
    label: 'Pela OAB',
    description:
      'Encontra os processos com publicações da inscrição no Diário de Justiça Eletrônico Nacional, em todos os tribunais ou somente nos escolhidos.',
    mode: 'OAB_BATCH',
    modes: ['OAB_BATCH'],
    group: 'BATCH',
    monitorOnImport: false,
  },
  SOURCE: {
    label: 'Por tribunal ou fonte',
    description:
      'Consulta somente a fonte escolhida: o sistema de um tribunal em uma instância, o JUS.BR ou o STF. Se a fonte não responder, a busca não usa alternativas.',
    mode: 'MODALITY',
    modes: ['MODALITY', 'COURT_SELECTION'],
    group: 'INDIVIDUAL',
    monitorOnImport: false,
  },
};

/** Tipo de uma busca gravada (ou de um valor de URL, aceitando os nomes antigos das abas). */
export function lawsuitSearchKindOf(mode: string | null | undefined): LawsuitSearchKind | null {
  if (!mode) return null;
  if ((LAWSUIT_SEARCH_KINDS as readonly string[]).includes(mode)) return mode as LawsuitSearchKind;
  return LAWSUIT_SEARCH_KINDS.find((kind) => (LAWSUIT_SEARCH_KIND[kind].modes as readonly string[]).includes(mode)) ?? null;
}

/** Modos persistidos de um grupo de resultados. */
export const lawsuitSearchGroupModes = (group: Exclude<LawsuitSearchGroup, 'LINKS'>): LawsuitMonitorMode[] =>
  LAWSUIT_SEARCH_KINDS.filter((kind) => LAWSUIT_SEARCH_KIND[kind].group === group).flatMap((kind) => [...LAWSUIT_SEARCH_KIND[kind].modes]);

/** A importação de um resultado desta busca solicita monitoramento automaticamente. */
export const lawsuitSearchMonitorsOnImport = (mode: string) => {
  const kind = lawsuitSearchKindOf(mode);
  return !!kind && LAWSUIT_SEARCH_KIND[kind].monitorOnImport;
};

/** Aba e caminho dos resultados de uma busca (links de alertas e notificações). */
export const lawsuitSearchResultsTab = (mode: string): 'individual' | 'batch' =>
  LAWSUIT_SEARCH_KIND[lawsuitSearchKindOf(mode) ?? 'CNJ'].group === 'BATCH' ? 'batch' : 'individual';
export const lawsuitSearchResultsPath = (search: { id: string; mode: string }) =>
  `/app/lawsuit-search/results?tab=${lawsuitSearchResultsTab(search.mode)}&search=${encodeURIComponent(search.id)}`;

/** "a, b; c" ou array → lista de números CNJ (só dígitos). */
export function splitCnjList(v: string | string[]): string[] {
  const parts = (Array.isArray(v) ? v : [v]).flatMap((s) => s.split(/[,;\n]/)).map((s) => s.trim()).filter(Boolean);
  return parts.map(onlyDigits);
}

const ufEnum = z.enum(UFS, { error: 'Selecione a UF' });

/** Inscrição na OAB: 2 a 8 dígitos e a letra opcional (suplementar), sem pontos ou espaços. */
export const oabNumberSchema = z
  .string({ error: 'Obrigatório' })
  .trim()
  .transform((v) => v.replace(/[.\s/-]/g, '').toUpperCase())
  .pipe(z.string().regex(/^\d{2,8}[A-Z]?$/, 'Informe o número da OAB (ex.: 123456 ou 123456A).'));

const cnjNumbersSchema = z.union([z.string(), z.array(z.string())]).superRefine((v, ctx) => {
  const list = [...new Set(splitCnjList(v))];
  if (list.length === 0) ctx.addIssue({ code: 'custom', message: 'Informe ao menos um número CNJ' });
  else if (list.length > MAX_CNJ_PER_SEARCH) ctx.addIssue({ code: 'custom', message: `Máximo de ${MAX_CNJ_PER_SEARCH} números por busca` });
  else {
    const bad = list.filter((n) => !isValidCnj(n));
    if (bad.length) ctx.addIssue({ code: 'custom', message: `Número CNJ inválido: ${bad.slice(0, 3).join(', ')}${bad.length > 3 ? '…' : ''}` });
  }
});

export const lawsuitMonitorCreateSchema = z
  .discriminatedUnion('mode', [
    z.object({ mode: z.literal('CNJ'), cnjNumbers: cnjNumbersSchema }),
    z.object({
      mode: z.literal('OAB_BATCH'),
      oabNumber: oabNumberSchema,
      oabUf: ufEnum,
      /** Vazio: todos os tribunais. */
      courtIds: z.array(z.string().min(1)).max(MAX_COURTS_PER_OAB_SEARCH, `Máximo de ${MAX_COURTS_PER_OAB_SEARCH} tribunais`).default([]),
    }),
    z.object({
      mode: z.literal('MODALITY'),
      modalityId: z.string({ error: 'Selecione a fonte' }).min(1, 'Selecione a fonte').max(80),
      parameters: z.record(z.string(), z.string().max(120)).default({}),
    }),
    /** Legado da API: normalizado pelo servidor (OAB → busca pela OAB no tribunal; CNJ → somente o tribunal escolhido). */
    z.object({
      mode: z.literal('COURT_SELECTION'),
      courtId: z.string({ error: 'Selecione o tribunal ou órgão' }).min(1, 'Selecione o tribunal ou órgão'),
      searchType: z.enum(['CNJ', 'OAB']),
      cnjNumber: z.string().optional().nullable(),
      oabNumber: z.string().optional().nullable(),
      oabUf: z.union([ufEnum, z.literal(''), z.null()]).optional(),
    }),
  ])
  .superRefine((v, ctx) => {
    if (v.mode !== 'COURT_SELECTION') return;
    if (v.searchType === 'CNJ' && (!v.cnjNumber || !isValidCnj(v.cnjNumber))) ctx.addIssue({ code: 'custom', path: ['cnjNumber'], message: 'Número CNJ inválido' });
    if (v.searchType === 'OAB') {
      if (!oabNumberSchema.safeParse(v.oabNumber ?? '').success) ctx.addIssue({ code: 'custom', path: ['oabNumber'], message: 'Informe o número da OAB (ex.: 123456 ou 123456A).' });
      if (!v.oabUf) ctx.addIssue({ code: 'custom', path: ['oabUf'], message: 'Selecione a UF' });
    }
  });
export type LawsuitMonitorCreateInput = z.infer<typeof lawsuitMonitorCreateSchema>;

export const LAWSUIT_SEARCH_STATUS_FILTERS = ['PENDING', 'PAUSED', 'FOUND', 'LINKED', 'NOT_FOUND', 'FAILED'] as const;
export type LawsuitSearchStatusFilter = (typeof LAWSUIT_SEARCH_STATUS_FILTERS)[number];

export const lawsuitMonitorListQuery = z.object({
  /** Grupo de resultados ou um modo persistido. */
  mode: z.enum([...LAWSUIT_SEARCH_GROUPS, ...LAWSUIT_MONITOR_MODES]).optional(),
  status: z.enum([...LAWSUIT_SEARCH_STATUS_FILTERS, ...LAWSUIT_MONITOR_STATUSES]).optional(),
  /** Número CNJ ou inscrição OAB (parcial). */
  q: z.string().trim().max(40).optional().transform((v) => (v ? v : undefined)),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().optional(),
});
export type LawsuitMonitorListQuery = z.output<typeof lawsuitMonitorListQuery>;

export const lawsuitMonitorImportSchema = z.object({ resultIndex: z.coerce.number().int().min(0).default(0), monitor: z.boolean().default(false) });
/** Importação em lote: índices escolhidos, ou `all` (todos os não importados da busca, menos `exclude`). */
export const lawsuitMonitorImportBatchSchema = z
  .object({
    all: z.boolean().default(false),
    monitor: z.boolean().default(false),
    resultIndexes: z.array(z.number().int().min(0)).max(1000).default([]),
    exclude: z.array(z.number().int().min(0)).max(1000).default([]),
  })
  .refine((b) => b.all || b.resultIndexes.length > 0, { message: 'Selecione ao menos um processo.', path: ['resultIndexes'] });
export type LawsuitMonitorImportBatchInput = z.infer<typeof lawsuitMonitorImportBatchSchema>;
