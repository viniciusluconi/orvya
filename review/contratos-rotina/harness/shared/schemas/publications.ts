// Schemas Zod do módulo "publications" (pesquisas em diários, publicações, tratamento). A busca automática de processos fica em `lawsuit-search.ts`.
import { z } from 'zod';
import { ACTIVITY_TYPES, UFS } from '../enums';
import { isValidCnj, isValidCpf, onlyDigits } from '../validators';
import { isoDate, isoDateTime } from './common';
import { isValidISODate } from '../dates';

export const PUBLICATION_STATUSES = ['RECEIVED', 'ASSIGNED', 'REJECTED'] as const;
export type PublicationStatus = (typeof PUBLICATION_STATUSES)[number];
export const PUBLICATION_STATUS_LABEL: Record<PublicationStatus, string> = {
  RECEIVED: 'Recebida',
  ASSIGNED: 'Concluída',
  REJECTED: 'Dispensada',
};

export const PUBLICATION_SEARCH_KINDS = ['DIARIO', 'INTIMACAO'] as const;
export const PUBLICATION_SCOPES = ['ALL', 'ONE_STATE', 'MANY_STATES'] as const;
export const PUBLICATION_SCOPE_LABEL: Record<(typeof PUBLICATION_SCOPES)[number], string> = {
  ALL: 'Todos os diários',
  ONE_STATE: 'Um estado',
  MANY_STATES: 'Diferentes estados',
};

/** Tribunais disponíveis para intimações eletrônicas (lista observada no original). */
export const SUBPOENA_COURTS = [
  'CNJ', 'DJE', 'JFES', 'JFPR', 'JFRJ', 'JFRS', 'JFSC', 'TJAM', 'TJAP', 'TJBA', 'TJCE', 'TJDFT', 'TJES', 'TJMA', 'TJMG', 'TJMT', 'TJPA',
  'TJPB', 'TJPE', 'TJPI', 'TJPR', 'TJRJ', 'TJRS', 'TJSC', 'TJSP', 'TRF1', 'TRF2', 'TRF3', 'TRF4', 'TRF5', 'TST', 'STJ',
] as const;

const ufEnum = z.enum(UFS, { error: 'UF inválida' });
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Máximo de ${max} caracteres`)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));

export const publicationSearchSchema = z
  .object({
    kind: z.enum(PUBLICATION_SEARCH_KINDS).default('DIARIO'),
    personKind: z.enum(['PF', 'PJ']).default('PF'),
    name: z.string({ error: 'Obrigatório' }).trim().min(3, 'Informe o nome completo').max(200, 'Máximo de 200 caracteres'),
    homonymRisk: z.boolean({ error: 'Obrigatório' }),
    oabNumber: z
      .string()
      .optional()
      .nullable()
      .transform((v) => (v ? onlyDigits(v) || null : null)),
    oabUf: z
      .union([ufEnum, z.literal(''), z.null()])
      .optional()
      .transform((v) => (v ? v : null)),
    cpf: z
      .string()
      .optional()
      .nullable()
      .refine((v) => !v || isValidCpf(v), 'CPF inválido.')
      .transform((v) => (v ? onlyDigits(v) : null)),
    scope: z.enum(PUBLICATION_SCOPES).default('ALL'),
    states: z.array(ufEnum).default([]),
    courtCodes: z.array(z.string().trim().min(1)).default([]),
    recipientIds: z.array(z.string().min(1)).min(1, 'Informe quem recebe as publicações'),
    isActive: z.boolean().default(true),
  })
  .superRefine((v, ctx) => {
    if (v.kind === 'DIARIO' && v.personKind === 'PF') {
      if (!v.oabNumber) ctx.addIssue({ code: 'custom', path: ['oabNumber'], message: 'Obrigatório' });
      if (!v.oabUf) ctx.addIssue({ code: 'custom', path: ['oabUf'], message: 'Obrigatório' });
    }
    if (v.scope === 'ONE_STATE' && v.states.length !== 1) ctx.addIssue({ code: 'custom', path: ['states'], message: 'Selecione um estado' });
    if (v.scope === 'MANY_STATES' && v.states.length < 2) ctx.addIssue({ code: 'custom', path: ['states'], message: 'Selecione ao menos dois estados' });
    if (v.kind === 'INTIMACAO' && v.courtCodes.length === 0) ctx.addIssue({ code: 'custom', path: ['courtCodes'], message: 'Selecione ao menos um tribunal' });
  });
export type PublicationSearchInput = z.infer<typeof publicationSearchSchema>;

export const PUBLICATION_PERIODS = ['7d', '30d', '90d', '365d', 'all'] as const;
export const publicationListQuery = z.object({
  status: z.enum(PUBLICATION_STATUSES).default('RECEIVED'),
  q: z.string().trim().optional(),
  period: z.enum(PUBLICATION_PERIODS).default('all'),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().optional(),
});
export type PublicationListQuery = z.infer<typeof publicationListQuery>;

const pubDate = z
  .string({ error: 'Obrigatório' })
  .trim()
  .refine((v) => isValidISODate(v) || isoDateTime.safeParse(v).success || (/^\d{2}\/\d{2}\/\d{4}$/.test(v) && isValidISODate(v.split('/').reverse().join('-'))), 'Data inválida (use AAAA-MM-DD ou DD/MM/AAAA)');

export const publicationImportItem = z.object({
  publishedAt: pubDate,
  journal: optText(200),
  content: z.string({ error: 'Obrigatório' }).trim().min(10, 'Conteúdo muito curto').max(50000),
  cnjNumber: z
    .string()
    .optional()
    .nullable()
    .refine((v) => !v || isValidCnj(v), 'Número CNJ inválido')
    .transform((v) => (v ? onlyDigits(v) : null)),
});
export type PublicationImportItem = z.infer<typeof publicationImportItem>;

/** Importação manual: `items` (JSON) ou `csv` (texto com cabeçalho data;diario;conteudo;cnj — separador `;` ou `,`). */
export const publicationImportSchema = z
  .object({
    items: z.array(publicationImportItem).max(500, 'Máximo de 500 publicações por importação').optional(),
    csv: z.string().max(5_000_000).optional(),
    searchId: z.string().optional().nullable(),
  })
  .refine((v) => (v.items && v.items.length > 0) || (v.csv && v.csv.trim().length > 0), { message: 'Informe o arquivo ou as publicações', path: ['csv'] });
export type PublicationImportInput = z.infer<typeof publicationImportSchema>;

const dateOrNull = z
  .union([isoDate, z.literal(''), z.null()])
  .optional()
  .transform((v) => (v ? v : null));
const dateTimeOrNull = z
  .union([z.string().datetime({ offset: true, message: 'Data/hora inválida' }), z.literal(''), z.null()])
  .optional()
  .transform((v) => (v ? v : null));

export const publicationActivitySchema = z
  .object({
    type: z.enum(ACTIVITY_TYPES),
    title: z.string({ error: 'Obrigatório' }).trim().min(1, 'Obrigatório').max(500),
    dueDate: dateOrNull,
    startAt: dateTimeOrNull,
    responsibleId: z.string({ error: 'Obrigatório' }).min(1, 'Obrigatório'),
  })
  .superRefine((v, ctx) => {
    if (v.type === 'DEADLINE' && !v.dueDate) ctx.addIssue({ code: 'custom', path: ['dueDate'], message: 'Informe a data do prazo' });
    if ((v.type === 'HEARING' || v.type === 'EVENT') && !v.startAt) ctx.addIssue({ code: 'custom', path: ['startAt'], message: 'Informe data e hora' });
  });
export type PublicationActivityInput = z.infer<typeof publicationActivitySchema>;

export const publicationAssignSchema = z.object({
  matterId: z.string({ error: 'Selecione o processo' }).min(1, 'Selecione o processo'),
  createActivities: z.array(publicationActivitySchema).max(20).default([]),
  workflowId: z
    .string()
    .optional()
    .nullable()
    .transform((v) => (v ? v : null)),
});
export type PublicationAssignInput = z.infer<typeof publicationAssignSchema>;

/** Atividade sugerida a partir do texto de uma publicação (revisada pelo usuário antes da atribuição). */
export interface PublicationSuggestion {
  type: 'TASK' | 'EVENT' | 'DEADLINE' | 'HEARING';
  title: string;
  dueDate?: string | null;
  startAt?: string | null;
  reason?: string | null;
}
