// Schemas Zod do módulo "publications" (pesquisas em diários, publicações, tratamento). A busca automática de processos fica em `lawsuit-search.ts`.
import { z } from 'zod';
import { UFS } from '../enums';
import { isValidCnj, isValidCpf, onlyDigits } from '../validators';
import { isoDateTime } from './common';
import { isValidISODate } from '../dates';

export const PUBLICATION_STATUSES = ['RECEIVED', 'ASSIGNED', 'REJECTED'] as const;
export type PublicationStatus = (typeof PUBLICATION_STATUSES)[number];
export const PUBLICATION_STATUS_LABEL: Record<PublicationStatus, string> = {
  RECEIVED: 'Recebida',
  ASSIGNED: 'Concluída',
  REJECTED: 'Dispensada',
};

/** Única modalidade de pesquisa: as intimações eletrônicas individuais (INTIMACAO) foram descontinuadas. */
export const PUBLICATION_SEARCH_KINDS = ['DIARIO'] as const;
export const PUBLICATION_SCOPES = ['ALL', 'ONE_STATE', 'MANY_STATES'] as const;
export const PUBLICATION_SCOPE_LABEL: Record<(typeof PUBLICATION_SCOPES)[number], string> = {
  ALL: 'Todos os diários',
  ONE_STATE: 'Um estado',
  MANY_STATES: 'Diferentes estados',
};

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
    name: z
      .string({ error: 'Obrigatório' })
      .trim()
      .min(3, 'Informe o nome completo')
      .max(200, 'Máximo de 200 caracteres'),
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
    recipientIds: z.array(z.string().min(1)).min(1, 'Informe quem recebe as publicações'),
    isActive: z.boolean().default(true),
  })
  .superRefine((v, ctx) => {
    if (v.personKind === 'PF') {
      if (!v.oabNumber) ctx.addIssue({ code: 'custom', path: ['oabNumber'], message: 'Obrigatório' });
      if (!v.oabUf) ctx.addIssue({ code: 'custom', path: ['oabUf'], message: 'Obrigatório' });
    }
    if (v.scope === 'ONE_STATE' && v.states.length !== 1)
      ctx.addIssue({ code: 'custom', path: ['states'], message: 'Selecione um estado' });
    if (v.scope === 'MANY_STATES' && v.states.length < 2)
      ctx.addIssue({ code: 'custom', path: ['states'], message: 'Selecione ao menos dois estados' });
  });

const pubDate = z
  .string({ error: 'Obrigatório' })
  .trim()
  .refine(
    (v) =>
      isValidISODate(v) ||
      isoDateTime.safeParse(v).success ||
      (/^\d{2}\/\d{2}\/\d{4}$/.test(v) && isValidISODate(v.split('/').reverse().join('-'))),
    'Data inválida (use AAAA-MM-DD ou DD/MM/AAAA)',
  );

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

/** Atividade sugerida a partir do texto de uma publicação (revisada pelo usuário antes da atribuição). */
export interface PublicationSuggestion {
  type: 'TASK' | 'EVENT' | 'DEADLINE' | 'HEARING';
  title: string;
  dueDate?: string | null;
  startAt?: string | null;
  reason?: string | null;
}
