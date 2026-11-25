import { z } from 'zod';
import { INSTANCES } from '../enums';
import { isValidCnj, onlyDigits } from '../validators';
import { cnj, id, isoDate, money, optId, optIsoDate, optMoney, optStr } from './common';

// Schemas Zod do módulo "Processos" (doc 01 §3.8, doc 04 §B.2).

export const MATTER_TYPES = ['LAWSUIT', 'CASE'] as const;
export const VISIBILITIES = ['PUBLIC', 'PRIVATE', 'TEAM'] as const;
/** Polo da parte: ativo, passivo ou terceiro interessado (vindo da busca no tribunal). */
export const MATTER_PARTY_POLES = ['ACTIVE', 'PASSIVE', 'THIRD'] as const;
export type MatterPartyPole = (typeof MATTER_PARTY_POLES)[number];

export const matterPartySchema = z.object({
  id: z.string().optional().nullable(),
  contactId: optId,
  /** Nome para criar o contato na hora ("Adicionar <texto>"). */
  contactName: optStr,
  roleId: optId,
  /** Nome para criar a qualificação na hora (sem par). */
  roleName: optStr,
  /** Polo escolhido no cadastro; ausente nos clientes antigos da API, que seguem pela qualificação. */
  pole: z.enum(MATTER_PARTY_POLES).optional().nullable(),
  isClient: z.boolean().default(false),
  isMainClient: z.boolean().default(false),
});
export type MatterPartyInput = z.infer<typeof matterPartySchema>;

/** Linhas de partes: cliente exige contato + qualificação; envolvido exige contato quando a linha foi iniciada. */
export function validateParties(parties: MatterPartyInput[], ctx: z.RefinementCtx, base: (string | number)[] = ['parties']) {
  let clients = 0;
  parties.forEach((p, i) => {
    const hasContact = !!(p.contactId || p.contactName);
    const hasRole = !!(p.roleId || p.roleName);
    if (p.isClient) {
      clients++;
      if (!hasContact) ctx.addIssue({ code: 'custom', path: [...base, i, 'contactId'], message: 'Informe o cliente' });
      if (!hasRole) ctx.addIssue({ code: 'custom', path: [...base, i, 'roleId'], message: 'Informe a qualificação' });
    } else if (!hasContact && hasRole) {
      ctx.addIssue({ code: 'custom', path: [...base, i, 'contactId'], message: 'Informe o nome do envolvido' });
    }
  });
  if (clients === 0) ctx.addIssue({ code: 'custom', path: [...base], message: 'Informe ao menos um cliente' });
}

const matterBase = z.object({
  type: z.enum(MATTER_TYPES).default('LAWSUIT'),
  /** Compatibilidade com clientes existentes; o título persistido é derivado das partes. */
  title: z.string().trim().optional().default(''),
  parties: z.array(matterPartySchema).default([]),
  instance: z.enum(INSTANCES).optional().nullable(),
  cnjNumber: cnj,
  courtId: optId,
  courtDivision: optStr,
  courtBranch: optStr,
  courtForum: optStr,
  actionType: optStr,
  tribunalUrl: z
    .string()
    .trim()
    .optional()
    .nullable()
    .refine((v) => !v || /^https?:\/\/\S+$/i.test(v), 'Link inválido')
    .transform((v) => (v ? v : null)),
  subject: optStr,
  notes: optStr,
  claimValue: optMoney,
  convictionValue: optMoney,
  distributedAt: optIsoDate,
  /** Responsável: um usuário OU uma equipe, como nas atividades. */
  responsibleId: optId,
  responsibleTeamId: z.string().optional().nullable(),
  visibility: z.enum(VISIBILITIES).default('PUBLIC'),
  teamId: optId,
  fromConsultationId: optId,
  /** Segredo de justiça (a análise com IA fica desligada); ausente, fica como está. */
  judicialSecrecy: z.boolean().optional(),
});

const refineMatter = (v: z.infer<typeof matterBase>, ctx: z.RefinementCtx) => {
  validateParties(v.parties, ctx);
  if (!v.responsibleId && !v.responsibleTeamId) ctx.addIssue({ code: 'custom', path: ['responsibleId'], message: 'Selecione o responsável' });
  if (v.visibility === 'TEAM' && !v.teamId) ctx.addIssue({ code: 'custom', path: ['teamId'], message: 'Selecione a equipe' });
};

export const matterSchema = matterBase.superRefine(refineMatter);
export type MatterInput = z.infer<typeof matterSchema>;

export const matterLookupSchema = z.object({
  cnjNumber: z.string().transform(onlyDigits).refine(isValidCnj, 'Número CNJ inválido'),
  courtId: optId,
});
export type MatterLookupInput = z.infer<typeof matterLookupSchema>;
export interface MatterLookupResult {
  cnjNumber: string;
  court: { id: string; code: string; name: string } | null;
  instance: (typeof INSTANCES)[number] | null;
  courtDivision: string | null;
  actionType: string | null;
  subject: string | null;
  claimValue: string | null;
  distributedAt: string | null;
  parties: {
    contactId: string | null;
    contactName: string;
    roleId: string | null;
    roleName: string | null;
    pole: MatterPartyPole | null;
    isClient: boolean;
  }[];
}

export const LAST_MOVEMENT_KINDS = ['LAST_MOVEMENT', 'NO_MOVEMENT', 'CREATED', 'DISTRIBUTED', 'CLOSED'] as const;
export const LAST_MOVEMENT_KIND_LABEL: Record<(typeof LAST_MOVEMENT_KINDS)[number], string> = {
  LAST_MOVEMENT: 'Último andamento',
  NO_MOVEMENT: 'Sem movimento',
  CREATED: 'Cadastrados',
  DISTRIBUTED: 'Distribuídos',
  CLOSED: 'Encerrados',
};
export const MONITOR_STATUSES = ['LINKED', 'UNLINKED', 'FAILED'] as const;
export const MONITOR_STATUS_LABEL: Record<(typeof MONITOR_STATUSES)[number], string> = {
  LINKED: 'Vinculados',
  UNLINKED: 'Não vinculados',
  FAILED: 'Com falha de conexão',
};

export const matterFiltersSchema = z.object({
  status: z.enum(['ACTIVE', 'CLOSED', 'ALL']).default('ACTIVE'),
  lastMovement: z
    .object({ kind: z.enum(LAST_MOVEMENT_KINDS), from: optIsoDate, to: optIsoDate })
    .optional()
    .nullable(),
  responsibleIds: z.array(z.string()).default([]),
  clientIds: z.array(z.string()).default([]),
  teamId: optId,
  type: z.enum(['LAWSUIT', 'CASE', 'ALL']).default('ALL'),
  important: z.boolean().optional().nullable(),
  monitorStatus: z.array(z.enum(MONITOR_STATUSES)).default([]),
  instances: z.array(z.enum(INSTANCES)).default([]),
  q: z.string().trim().optional().nullable(),
});
export type MatterFilters = z.infer<typeof matterFiltersSchema>;

export const matterSearchSchema = matterFiltersSchema.extend({
  sort: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(25),
  cursor: z.string().optional().nullable(),
});
export type MatterSearch = z.infer<typeof matterSearchSchema>;

export const MATTER_BULK_ACTIONS = ['CHANGE_CLIENT', 'CHANGE_RESPONSIBLE', 'CLOSE', 'ACTIVATE', 'DELETE', 'CREATE_MONITORS', 'UNLINK', 'MARK_IMPORTANT', 'UNMARK_IMPORTANT'] as const;
export type MatterBulkAction = (typeof MATTER_BULK_ACTIONS)[number];
/** Particípio usado na mensagem "Os processos selecionados estão sendo <ação>…". */
export const MATTER_BULK_PROGRESS: Record<MatterBulkAction, string> = {
  CHANGE_CLIENT: 'alterados',

  CHANGE_RESPONSIBLE: 'alterados',
  CLOSE: 'encerrados',
  ACTIVATE: 'ativados',
  DELETE: 'excluídos',
  CREATE_MONITORS: 'vinculados ao tribunal',
  UNLINK: 'desvinculados do tribunal',
  MARK_IMPORTANT: 'marcados como importantes',
  UNMARK_IMPORTANT: 'desmarcados como importantes',
};

export const matterBulkSchema = z
  .object({
    action: z.enum(MATTER_BULK_ACTIONS),
    ids: z.array(z.string()).min(1, 'Selecione ao menos um processo').max(500, 'Máximo de 500 processos por vez'),
    params: z
      .object({ clientId: optId, roleId: optId, responsibleId: optId })
      .prefault({}),
  })
  .superRefine((v, ctx) => {
    if (v.action === 'CHANGE_CLIENT' && !v.params.clientId) ctx.addIssue({ code: 'custom', path: ['params', 'clientId'], message: 'Selecione o cliente' });
    if (v.action === 'CHANGE_RESPONSIBLE' && !v.params.responsibleId)
      ctx.addIssue({ code: 'custom', path: ['params', 'responsibleId'], message: 'Selecione o responsável' });
  });
export type MatterBulkInput = z.infer<typeof matterBulkSchema>;

export const matterImportantSchema = z.object({ important: z.boolean() });
export const matterHonoraryBannerSchema = z.object({ dismissed: z.boolean().default(true) });
export const matterCurrentInstanceSchema = z.object({ instance: z.enum(INSTANCES) });
export const matterAttachSchema = z.object({ childId: id });
export const matterAttachToSchema = z.object({ parentId: id });

export const matterPartyUpsertSchema = matterPartySchema.superRefine((p, ctx) => {
  if (!p.contactId && !p.contactName) ctx.addIssue({ code: 'custom', path: ['contactId'], message: 'Informe o nome do envolvido' });
  if (p.isClient && !p.roleId && !p.roleName) ctx.addIssue({ code: 'custom', path: ['roleId'], message: 'Informe a qualificação' });
});

// ---------------- Recursos e desdobramentos ----------------
export const INSTANCE_KINDS = ['APPEAL', 'INCIDENT'] as const;
export const INSTANCE_KIND_LABEL = { APPEAL: 'Recurso', INCIDENT: 'Desdobramento' } as const;
export const COURT_SEARCH_TYPES = ['CNJ', 'ORIGIN'] as const;
export const COURT_SEARCH_TYPE_LABEL = { CNJ: 'Pelo número do processo (CNJ)', ORIGIN: 'Pelo número de origem' } as const;

export const matterInstanceSchema = z
  .object({
    monitor:z.boolean().default(false),
    kind: z.enum(INSTANCE_KINDS),
    mode: z.enum(['AUTO', 'MANUAL']).default('MANUAL'),
    /** Instância de origem: id de MatterInstance ou null (instância principal do processo). */
    parentId: optId,
    instance: z.enum(INSTANCES, { error: 'Obrigatório' }),
    courtId: z.string({ error: 'Obrigatório' }).min(1, 'Obrigatório'),
    searchType: z.enum(COURT_SEARCH_TYPES).optional().nullable(),
    cnjNumber: cnj,
  })
  .superRefine((v, ctx) => {
    if (v.mode === 'AUTO' && !v.searchType) ctx.addIssue({ code: 'custom', path: ['searchType'], message: 'Obrigatório' });
    if (v.mode === 'AUTO' && v.searchType === 'CNJ' && !v.cnjNumber) ctx.addIssue({ code: 'custom', path: ['cnjNumber'], message: 'Obrigatório' });
  });
export type MatterInstanceInput = z.infer<typeof matterInstanceSchema>;

// ---------------- Históricos (andamentos) ----------------
export const movementSchema = z.object({
  contentHtml: z.string({ error: 'Obrigatório' }).min(1, 'Obrigatório'),
  responsibleId: optId,
  date: isoDate,
  time: z
    .string()
    .optional()
    .nullable()
    .refine((v) => !v || /^([01]\d|2[0-3]):[0-5]\d$/.test(v), 'Hora inválida')
    .transform((v) => (v ? v : null)),
  instanceId: optId,
  shareWithClient: z.boolean().default(false),
});
export type MovementInput = z.infer<typeof movementSchema>;

export const movementsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(25),
  cursor: z.string().optional(),
  q: z.string().optional(),
  source: z.enum(['MANUAL', 'AUTOMATIC', 'ALL']).default('ALL'),
  instanceId: z.string().optional(),
  matterId: z.string().optional(),
});
export const movementPositionQuerySchema = movementsQuerySchema.pick({ q: true, source: true, instanceId: true });

// ---------------- Valores (demandas) ----------------
export const DEMAND_RISKS = [1, 2, 3] as const;
const optPct = z
  .union([z.string(), z.number()])
  .optional()
  .nullable()
  .transform((v) => (v === '' || v === null || v === undefined ? null : String(v).replace(',', '.')))
  .refine((v) => v === null || (/^\d+(\.\d{1,4})?$/.test(v) && Number(v) <= 1000), 'Percentual inválido');
const optType = z.coerce.number().int().min(1).max(2).optional().nullable().or(z.literal('').transform(() => null));

export const demandSchema = z.object({
  subject: z.string({ error: 'Obrigatório' }).trim().min(1, 'Obrigatório').max(300),
  originalValue: money,
  baseDate: isoDate,
  indexCode: optStr,
  interestType: optType,
  interestPct: optPct,
  penaltyType: optType,
  penaltyPct: optPct,
  risk: z.coerce.number().int().min(1).max(3).optional().nullable().or(z.literal('').transform(() => null)),
  provisionPct: optPct,
});
export type DemandInput = z.infer<typeof demandSchema>;

export const economicIndexImportSchema = z.object({ csv: z.string().min(1, 'Obrigatório') });
