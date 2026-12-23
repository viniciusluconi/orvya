import type { TagRef } from '../tags/api';
import { INSTANCE_LABEL, type ActivityStatus, type Instance, type MatterFilters } from '@orvya/shared';

// Tipos das respostas da API de processos (apps/api/src/modules/matters).

export type MatterType = 'LAWSUIT' | 'CASE';
export type MatterStatus = 'ACTIVE' | 'CLOSED';

export interface MatterListItem {
  id: string;
  recordNumber: string;
  title: string;
  type: MatterType;
  status: MatterStatus;
  instance: Instance | null;
  cnjNumber: string | null;
  clientNames: string[];
  clientIds: string[];
  folder: { id: string; name: string; number: string | null } | null;
  actionType: string | null;
  subject: string | null;
  forum: string | null;
  lastMovementAt: string | null;
  distributedAt?: string | null;
  closedAt?: string | null;
  isImportant: boolean;
  isMonitored: boolean;
  monitorStatus: string | null;
  responsibleId: string | null;
  responsibleTeamId?: string | null;
  responsibleTeamName?: string | null;
  createdById: string;
  parentMatterId: string | null;
  attachedCount: number;
  /** Etiquetas do escritório aplicadas ao processo. */
  tags?: TagRef[];
}

export interface MattersPage {
  items: MatterListItem[];
  nextCursor: string | null;
  total: number;
  grandTotal: number;
}

export interface MatterParty {
  id: string;
  contactId: string;
  contactName: string;
  roleId: string | null;
  roleName: string | null;
  roleOppositeId: string | null;
  /** Polo gravado no cadastro (ou inferido da qualificação nos registros antigos). */
  pole: 'ACTIVE' | 'PASSIVE' | 'THIRD' | null;
  isClient: boolean;
  isMainClient: boolean;
}

export interface MatterInstanceRow {
  id: string;
  kind: 'APPEAL' | 'INCIDENT';
  parentId: string | null;
  instance: Instance;
  courtId: string | null;
  court?: { id: string; code: string; name: string } | null;
  cnjNumber: string | null;
  status: string;
  isMonitored: boolean;
  createdAt: string;
}

export interface MatterDetail {
  /** Etiquetas do escritório aplicadas ao processo. */
  tags?: TagRef[];
  id: string;
  recordNumber: string;
  type: MatterType;
  title: string;
  status: MatterStatus;
  instance: Instance | null;
  instanceLabel: string | null;
  cnjNumber: string | null;
  cnjFormatted: string | null;
  court: { id: string; code: string; name: string } | null;
  courtId: string | null;
  courtDivision: string | null;
  courtBranch: string | null;
  courtForum: string | null;
  actionType: string | null;
  tribunalUrl: string | null;
  subject: string | null;
  notes: string | null;
  claimValue: string | null;
  convictionValue: string | null;
  distributedAt: string | null;
  /** Responsável: usuário (`responsibleId`) ou equipe (`responsibleTeam`); `responsibleName` traz "Equipe X" nesse caso. */
  responsibleId: string | null;
  responsibleName: string | null;
  responsibleTeamId: string | null;
  responsibleTeam: { id: string; name: string } | null;
  createdById: string;
  createdByName: string | null;
  visibility: 'PUBLIC' | 'PRIVATE' | 'TEAM';
  teamId: string | null;
  team: { id: string; name: string } | null;
  /** Segredo de justiça (uma API anterior não envia). */
  judicialSecrecy?: boolean;
  isImportant: boolean;
  isMonitored: boolean;
  monitorStatus: string | null;
  lastMovementAt: string | null;
  closedAt: string | null;
  folder: { id: string; name: string; number: string | null } | null;
  folderId: string | null;
  parentMatter: { id: string; title: string; type: MatterType; status: MatterStatus } | null;
  attached: { id: string; title: string; type: MatterType; status: MatterStatus; cnjNumber: string | null }[];
  instances: MatterInstanceRow[];
  honoraryBannerDismissed: boolean;
  fromConsultation: { id: string; subject: string } | null;
  parties: MatterParty[];
  clientNames: string[];
  version: number;
  createdAt: string;
  permissions: { canEdit: boolean; canDelete: boolean };
}

export interface Movement {
  provenance?: { source: string; provisional: boolean; loadedAt?: string };
  id: string;
  /** Conteúdo aberto (só no andamento manual): volta no `If-Match` da edição. */
  version?: string | null;
  matterId: string;
  instanceId: string | null;
  source: 'MANUAL' | 'AUTOMATIC' | 'PUBLICATION';
  occurredAt: string;
  contentHtml: string;
  responsibleId: string | null;
  responsibleName: string | null;
  createdByName: string | null;
  shareWithClient: boolean;
  matter?: { id: string; title: string; type: MatterType; cnjNumber: string | null };
  permissions: { canEdit: boolean; canDelete: boolean };
  /** Andamento do TJPR (Projudi/eproc) com documentos que o Orvya abre no tribunal (`MovementCourtDocuments`). */
  courtDocuments?: boolean;
  /** Número do evento no tribunal (Projudi, eproc); nulo nas fontes sem numeração e nos registros manuais. */
  eventNumber?: number | null;
  /** Audiências criadas a partir do andamento (só nas listas do próprio processo). */
  linkedActivities?: { id: string; title: string; status: ActivityStatus; startAt: string | null }[];
}

export interface DemandRow {
  indexMissing?: boolean;
  id: string;
  subject: string;
  originalValue: string;
  baseDate: string;
  indexCode: string | null;
  interestType: number | null;
  interestPct: string | null;
  penaltyType: number | null;
  penaltyPct: string | null;
  risk: number | null;
  riskLabel: string | null;
  provisionPct: string | null;
  correctedValue: string | null;
  correctedAt: string | null;
  provisionValue: string;
  correctedProvisionValue: string;
  calc?: {
    factor: number;
    indexMissing: boolean;
    months: number;
    corrected: number;
    interest: number;
    penalty: number;
    total: number;
    indexStartMonth: string | null;
    indexEndMonth: string | null;
  };
}

export interface DemandTotals {
  original: string;
  corrected: string;
  provision: string;
  correctedProvision: string;
}

export interface Overview {
  matter: MatterDetail;
  honoraryBanner: boolean;
  movements: { total: number; items: Movement[] };
  /** Publicações vinculadas ao processo (andamentos de origem PUBLICATION), na aba Publicações. */
  publications?: { total: number };
  instances: {
    root: {
      instance: Instance | null;
      status: MatterStatus;
      isMonitored: boolean;
      monitorStatus: string | null;
    };
    items: MatterInstanceRow[];
  };
  demands: { count: number; totals: DemandTotals; items: DemandRow[]; lastCorrectedAt: string | null };
  attachments: { parent: MatterDetail['parentMatter']; children: MatterDetail['attached'] };
  nextActivities: {
    open: number;
    done: number;
    overdue: number;
    canceled: number;
    items: {
      id: string;
      type: 'TASK' | 'EVENT' | 'DEADLINE' | 'HEARING';
      title: string;
      dueDate: string | null;
      startAt: string | null;
      allDay: boolean;
      priority?: number;
      responsibleName: string | null;
    }[];
  };
  documents: {
    total: number;
    items: {
      id: string;
      kind: string;
      description: string;
      fileName: string | null;
      url: string | null;
      createdAt: string;
    }[];
  };
  consultations: {
    total: number;
    items: { id: string; subject: string; status: string; lastNoteAt: string | null }[];
  };
  honoraries: {
    billed: string;
    toBill: string;
    total: string;
    count: number;
    items?: { id: string; description: string; value: string | null; status: string }[];
  } | null;
  expenses: {
    reimbursed: string;
    toReimburse: string;
    total: string;
    count: number;
    items?: { id: string; description: string; value: string; date: string; status: string }[];
  } | null;
}

export const instanceLabel = (i?: string | null) => (i ? (INSTANCE_LABEL[i as Instance] ?? i) : '');

/** Contagem das listas das abas do processo, no singular ou no plural ("1 andamento", "32 andamentos"). */
export { plural } from '@/lib/format';

export const DEFAULT_FILTERS: MatterFilters = {
  status: 'ACTIVE',
  lastMovement: null,
  responsibleIds: [],
  clientIds: [],
  teamId: null,
  type: 'ALL',
  important: null,
  monitorStatus: [],
  instances: [],
  tagIds: [],
  q: null,
};

/** Pares de qualificação (dados_referencia.json) — usados para preencher automaticamente a qualificação oposta. */
export { MATTER_ROLE_PAIRS as ROLE_PAIRS } from '@orvya/shared';
