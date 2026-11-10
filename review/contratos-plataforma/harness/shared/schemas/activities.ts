// Schemas Zod do módulo "activities" (atividades, listas de tarefas, comentários, checklists, feriados, alertas).
import { z } from 'zod';
import { ACTIVITY_STATUSES, ACTIVITY_TYPES, ALERT_CATEGORIES, ALL_ACTIVITY_TYPES, MODALITIES, RECURRENCE_RULES } from '../enums';
import { partialObject, isoDate, isoDateTime } from './common';

/** Aceita `a,b` ou `?x=a&x=b` (query) e devolve string[]. */
export const csvList = z
  .union([z.string(), z.array(z.string())])
  .optional()
  .transform((v) => (v === undefined ? undefined : (Array.isArray(v) ? v : [v]).flatMap((s) => s.split(',')).map((s) => s.trim()).filter(Boolean)));

const nullableStr = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Máximo de ${max} caracteres`)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));
/** URL http(s) opcional (ex.: link da sala virtual); vazio vira `null`. */
const nullableUrl = z
  .string()
  .trim()
  .max(500, 'Máximo de 500 caracteres')
  .refine((v) => !v || /^https?:\/\/[^\s]+$/i.test(v), 'Informe um link válido, começando com http:// ou https://')
  .optional()
  .nullable()
  .transform((v) => (v ? v : null));
const nullableId = z
  .string()
  .optional()
  .nullable()
  .transform((v) => (v ? v : null));
const dateOrNull = z
  .union([isoDate, z.literal(''), z.null()])
  .optional()
  .transform((v) => (v ? v : null));
const dateTimeOrNull = z
  .union([z.string().datetime({ offset: true, message: 'Data/hora inválida' }), z.literal(''), z.null()])
  .optional()
  .transform((v) => (v ? v : null));

export const ALERT_UNITS = ['HOURS', 'DAYS'] as const;
export type AlertUnit = (typeof ALERT_UNITS)[number];

/** Campos editáveis de uma atividade (sem o tipo). Regras por tipo em `validateActivityByType`. */
export const activityFields = z.object({
  title: z.string({ error: 'Obrigatório' }).trim().min(1, 'Obrigatório').max(500, 'Máximo de 500 caracteres'),
  titleItemId: nullableId,
  description: z.string().trim().max(10000, 'Máximo de 10000 caracteres').nullable().optional(),
  status: z.enum(ACTIVITY_STATUSES).optional(),
  priority: z.coerce.number().int().min(0).max(3).default(0),
  startAt: dateTimeOrNull,
  endAt: dateTimeOrNull,
  allDay: z.boolean().default(false),
  dueDate: dateOrNull,
  location: nullableStr(300),
  modality: z
    .union([z.enum(MODALITIES), z.literal(''), z.null()])
    .optional()
    .transform((v) => (v ? v : null)),
  courthouse: nullableStr(200),
  courtRoom: nullableStr(100),
  meetingUrl: nullableUrl,
  alertAmount: z
    .union([z.coerce.number().int().min(1, 'Mínimo 1').max(365, 'Máximo 365'), z.literal(''), z.null()])
    .optional()
    .transform((v) => (v === '' || v === undefined ? null : v)),
  alertUnit: z
    .union([z.enum(ALERT_UNITS), z.literal(''), z.null()])
    .optional()
    .transform((v) => (v ? v : null)),
  externalEmails: z.array(z.string().trim().toLowerCase().email('E-mail inválido.')).max(20).default([]),
  /** Responsável: um usuário (`responsibleId`) OU uma equipe (`responsibleTeamId`). */
  responsibleId: nullableId,
  responsibleTeamId: nullableId,
  participantIds: z.array(z.string()).max(50).default([]),
  taskListId: nullableId,
  matterId: nullableId,
  consultationId: nullableId,
  parentActivityId: nullableId,
  kanbanBoardId: nullableId,
  kanbanColumnId: nullableId,
  recurrenceRule: z
    .union([z.enum(RECURRENCE_RULES), z.literal(''), z.null()])
    .optional()
    .transform((v) => (v ? v : null)),
  recurrenceUntil: dateOrNull,
  sourcePublicationId: nullableId,
  sourceMovementId: nullableId,
});
export type ActivityFields = z.infer<typeof activityFields>;

type Issue = { path: string; message: string };

/** Regras por tipo (doc 01 §3.3). Retorna a lista de erros por campo. */
export function validateActivityByType(type: (typeof ACTIVITY_TYPES)[number], a: Partial<ActivityFields>): Issue[] {
  const e: Issue[] = [];
  if (!a.responsibleId && !a.responsibleTeamId) e.push({ path: 'responsibleId', message: 'Obrigatório' });
  if (a.responsibleId && a.responsibleTeamId) e.push({ path: 'responsibleId', message: 'Escolha um usuário ou uma equipe, não os dois' });
  if (type === 'TASK' && !a.taskListId) e.push({ path: 'taskListId', message: 'Obrigatório' });
  if (type === 'DEADLINE' && !a.dueDate) e.push({ path: 'dueDate', message: 'Obrigatório' });
  if (type === 'HEARING') {
    if (!a.startAt) e.push({ path: 'startAt', message: 'Obrigatório' });
    if (!a.matterId) e.push({ path: 'matterId', message: 'Obrigatório' });
  }
  if (type === 'EVENT') {
    if (!a.startAt) e.push({ path: 'startAt', message: 'Obrigatório' });
    if (!a.endAt) e.push({ path: 'endAt', message: 'Obrigatório' });
  }
  if (a.startAt && a.endAt && new Date(a.endAt) < new Date(a.startAt)) e.push({ path: 'endAt', message: 'O término deve ser após o início' });
  if (a.kanbanBoardId && !a.kanbanColumnId) e.push({ path: 'kanbanColumnId', message: 'Obrigatório' });
  if (a.alertAmount && !a.alertUnit) e.push({ path: 'alertUnit', message: 'Obrigatório' });
  if (a.recurrenceUntil && !a.recurrenceRule) e.push({ path: 'recurrenceRule', message: 'Obrigatório' });
  return e;
}

export const activityCreateSchema = activityFields
  .extend({ type: z.enum(ACTIVITY_TYPES, { error: 'Obrigatório' }) })
  .superRefine((a, ctx) => {
    for (const i of validateActivityByType(a.type, a)) ctx.addIssue({ code: 'custom', path: [i.path], message: i.message });
  });
export type ActivityCreateInput = z.infer<typeof activityCreateSchema>;

/** PUT: todos os campos opcionais; o serviço mescla com o registro e revalida por tipo. */
export const activityUpdateSchema = partialObject(activityFields).extend({ version: z.coerce.number().int().optional() });
export type ActivityUpdateInput = z.infer<typeof activityUpdateSchema>;

/** Registro (tipo RECORD): mesmo formulário do andamento manual — texto, responsável, data e hora. */
export const activityRecordSchema = z.object({
  contentHtml: z.string({ error: 'Obrigatório' }).min(1, 'Obrigatório').max(100_000, 'Texto muito longo'),
  matterId: z.string({ error: 'Obrigatório' }).min(1, 'Obrigatório'),
  responsibleId: nullableId,
  date: isoDate,
  time: z
    .string()
    .optional()
    .nullable()
    .refine((v) => !v || /^([01]\d|2[0-3]):[0-5]\d$/.test(v), 'Hora inválida')
    .transform((v) => (v ? v : null)),
});
export type ActivityRecordInput = z.infer<typeof activityRecordSchema>;

export const activityScopeQuery = z.object({ scope: z.enum(['this', 'following']).default('this') });

export const activityListQuery = z.object({
  types: csvList.pipe(z.array(z.enum(ALL_ACTIVITY_TYPES)).optional()),
  status: z.enum([...ACTIVITY_STATUSES, 'ALL', 'OVERDUE']).optional(),
  from: z.union([isoDate, isoDateTime]).optional(),
  to: z.union([isoDate, isoDateTime]).optional(),
  /** Usuários responsáveis — inclui as atividades das equipes de que eles fazem parte. */
  responsibleIds: csvList,
  responsibleTeamIds: csvList,
  participantIds: csvList,
  createdByIds: csvList,
  /** Combinação das atribuições (OR) para os ids em `people`: R=responsável, P=envolvido, C=quem criou. */
  people: csvList,
  roles: csvList,
  matterId: z.string().optional(),
  consultationId: z.string().optional(),
  taskListId: z.string().optional(),
  parentActivityId: z.string().optional(),
  q: z.string().optional(),
  includeOverdue: z.preprocess((v) => v === true || v === 'true' || v === '1', z.boolean()).optional(),
  /** Somente atividades "minhas" (responsável ou dono da lista) — área de trabalho. */
  mine: z.preprocess((v) => v === true || v === 'true' || v === '1', z.boolean()).optional(),
  priority: z.coerce.number().int().min(0).max(3).optional(),
  view: z.enum(['list', 'calendar']).default('list'),
  sort: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().optional(),
});
export type ActivityListQuery = z.infer<typeof activityListQuery>;

// Na ação rápida, campo ausente não altera nada: `dateOrNull` converteria a ausência em `null` e apagaria a data
// (ou recusaria a prioridade de prazos, eventos e audiências).
const keepUndefined = <T extends z.ZodTypeAny>(schema: T) => z.union([z.undefined(), schema]);

export const activityQuickSchema = z
  .object({
    responsibleId: z.string().min(1).optional(),
    responsibleTeamId: z.string().min(1).optional(),
    dueDate: keepUndefined(dateOrNull),
    startAt: keepUndefined(dateTimeOrNull),
    priority: z.coerce.number().int().min(0).max(3).optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'Informe ao menos um campo');

/** Conclusão: resultado opcional (campo de formulário multipart, com os documentos em `files`). */
export const activityCompleteSchema = z.object({ result: z.string().trim().max(5000, 'Use até 5.000 caracteres.').optional() });
export type ActivityCompleteInput = z.infer<typeof activityCompleteSchema>;

export const rescheduleSchema = z
  .object({ preset: z.enum(['TOMORROW', 'NEXT_MONDAY', 'NONE', 'DATE']), date: isoDate.optional() })
  .superRefine((v, ctx) => {
    if (v.preset === 'DATE' && !v.date) ctx.addIssue({ code: 'custom', path: ['date'], message: 'Obrigatório' });
  });

export const checklistItemSchema = z.object({
  id: z.string().optional(),
  text: z.string().trim().min(1, 'Obrigatório').max(500),
  done: z.boolean().default(false),
});
export const checklistSchema = z.object({
  title: z.string().trim().min(1, 'Obrigatório').max(200, 'Máximo de 200 caracteres'),
  items: z.array(checklistItemSchema).max(200).default([]),
});
export type ChecklistInput = z.infer<typeof checklistSchema>;

export const commentSchema = z.object({
  text: z.string().trim().min(1, 'Obrigatório').max(5000, 'Máximo de 5000 caracteres'),
  mentions: z.array(z.string()).max(50).default([]),
});

export const applyWorkflowSchema = z.object({ workflowId: z.string().min(1, 'Obrigatório') });

// ---------------- Listas de tarefas ----------------
export const taskListSchema = z.object({ name: z.string().trim().min(1, 'Obrigatório').max(60, 'Máximo de 60 caracteres') });
export const taskListReorderSchema = z.object({ ids: z.array(z.string()).min(1) });

// ---------------- Feriados ----------------
export const HOLIDAY_SCOPES = ['FORENSE', 'MUNICIPAL', 'ESTADUAL'] as const;
export const HOLIDAY_SCOPE_LABEL: Record<string, string> = { NACIONAL: 'Nacional', FORENSE: 'Forense', MUNICIPAL: 'Municipal', ESTADUAL: 'Estadual' };
export const holidaySchema = z.object({
  date: isoDate,
  name: z.string().trim().min(1, 'Obrigatório').max(120),
  scope: z.enum(HOLIDAY_SCOPES).default('FORENSE'),
  uf: z.string().trim().length(2).optional().nullable(),
  city: z.string().trim().max(120).optional().nullable(),
});

// ---------------- Alertas ----------------
export const alertListQuery = z.object({
  category: z.enum(ALERT_CATEGORIES).optional(),
  important: z.preprocess((v) => v === true || v === 'true' || v === '1', z.boolean()).optional(),
  unread: z.preprocess((v) => v === true || v === 'true' || v === '1', z.boolean()).optional(),
  read: z.preprocess((v) => v === true || v === 'true' || v === '1', z.boolean()).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
  cursor: z.string().optional(),
});
export const alertImportantSchema = z.object({ important: z.boolean() });

// ---------------- Área de trabalho ----------------
export const myActivitiesQuery = z.object({
  period: z.enum(['TODAY', 'WEEK', 'MONTH', 'NEXT_WEEK']).default('WEEK'),
  responsibleIds: csvList,
  scope: z.enum(['MINE', 'ALL']).default('MINE'),
});

// ---------------- Títulos tabelados de atividades ----------------
export const ACTIVITY_TITLE_TYPES = ['TASK', 'EVENT', 'DEADLINE', 'HEARING'] as const;
export type ActivityTitleType = (typeof ACTIVITY_TITLE_TYPES)[number];
export const activityTitleTypeSchema = z.enum(ACTIVITY_TITLE_TYPES);
export const activityTitleItemSchema = z.object({
  name: z.string().trim().min(1, 'Obrigatório').max(500, 'Máximo de 500 caracteres'),
  defaultDescription: z.string().trim().max(10000, 'Máximo de 10000 caracteres').nullable().optional(),
});
export interface ActivityTitleItem {
  id: string;
  type: ActivityTitleType;
  name: string;
  defaultDescription?: string | null;
}
