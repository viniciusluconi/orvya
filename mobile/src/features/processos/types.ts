import type { ActivityStatus, ActivityType, Instance, MatterPartyPole } from '@orvya/shared';
import type { TagRef } from '@/features/etiquetas/Tags';
import type { CursorPage } from '@/lib/lists';

// Respostas da API de processos (backend/app/Modules/Matters), só com os campos que o app usa.

export type MatterType = 'LAWSUIT' | 'CASE';
export type MatterStatus = 'ACTIVE' | 'CLOSED';
/** Situação do vínculo com o tribunal; vazia sem vínculo. */
export type MonitorStatus = 'LINKED' | 'PENDING' | 'FAILED' | 'SUSPENDED' | null;

export interface RecordPermissions {
  canEdit: boolean;
  canDelete: boolean;
}

export interface Court {
  id: string;
  code: string;
  name: string;
}

/** Item de POST /matters/search. Não traz permissões: a edição segue `canEditMatterItem`. */
export interface MatterListItem {
  id: string;
  recordNumber: string;
  title: string;
  type: MatterType;
  status: MatterStatus;
  instance: Instance | null;
  /** Vinte algarismos, sem máscara. */
  cnjNumber: string | null;
  clientNames: string[];
  subject: string | null;
  actionType: string | null;
  forum: string | null;
  lastMovementAt: string | null;
  isImportant: boolean;
  isMonitored: boolean;
  monitorStatus: MonitorStatus;
  responsibleId: string | null;
  responsibleTeamId: string | null;
  createdById: string;
  tags: TagRef[];
}

export interface MattersPage extends CursorPage<MatterListItem> {
  /** Processos que a pessoa vê, sem os filtros. */
  grandTotal: number;
}

export interface MatterParty {
  id: string;
  contactId: string;
  contactName: string;
  roleId: string | null;
  roleName: string | null;
  roleOppositeId: string | null;
  pole: MatterPartyPole | null;
  isClient: boolean;
  isMainClient: boolean;
}

/** Recurso (`APPEAL`) ou desdobramento (`INCIDENT`). */
export interface MatterInstance {
  id: string;
  kind: 'APPEAL' | 'INCIDENT';
  parentId: string | null;
  instance: Instance;
  courtId: string | null;
  court?: Court | null;
  cnjNumber: string | null;
  status: 'ACTIVE' | 'NOT_FOUND' | 'SUSPENDED';
  isMonitored: boolean;
}

export interface MatterLink {
  id: string;
  title: string;
  type: MatterType;
  status: MatterStatus;
}

export interface MatterDetail {
  id: string;
  recordNumber: string;
  type: MatterType;
  title: string;
  status: MatterStatus;
  instance: Instance | null;
  cnjNumber: string | null;
  cnjFormatted: string | null;
  court: Court | null;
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
  /** Data pura, com meia-noite em UTC. */
  distributedAt: string | null;
  responsibleId: string | null;
  /** "Equipe X" quando o responsável é uma equipe. */
  responsibleName: string | null;
  responsibleTeamId: string | null;
  responsibleTeam: { id: string; name: string } | null;
  createdById: string;
  createdByName: string | null;
  visibility: 'PUBLIC' | 'PRIVATE' | 'TEAM';
  teamId: string | null;
  team: { id: string; name: string } | null;
  judicialSecrecy: boolean;
  isImportant: boolean;
  isMonitored: boolean;
  monitorStatus: MonitorStatus;
  tagIds: string[];
  tags: TagRef[];
  parentMatter: MatterLink | null;
  attached: MatterLink[];
  instances: MatterInstance[];
  fromConsultation: { id: string; subject: string } | null;
  parties: MatterParty[];
  /** Controle de edição simultânea: volta em `If-Match`. */
  version: number;
  createdAt: string;
  permissions: RecordPermissions;
}

export interface NextActivity {
  id: string;
  type: ActivityType;
  title: string;
  dueDate: string | null;
  startAt: string | null;
  allDay: boolean;
  responsibleName: string | null;
}

/** GET /matters/{id}/overview: o detalhe e as contagens das seções num pedido só. */
export interface MatterOverview {
  matter: MatterDetail;
  movements: { total: number };
  publications: { total: number };
  instances: { items: MatterInstance[] };
  attachments: { parent: MatterLink | null; children: MatterLink[] };
  nextActivities: {
    open: number;
    done: number;
    overdue: number;
    canceled: number;
    items: NextActivity[];
  };
  documents: { total: number };
}

export type MovementSource = 'MANUAL' | 'AUTOMATIC' | 'PUBLICATION';

export interface LinkedActivity {
  id: string;
  title: string;
  status: ActivityStatus;
  startAt: string | null;
}

export interface Movement {
  id: string;
  matterId: string;
  instanceId: string | null;
  source: MovementSource;
  occurredAt: string;
  contentHtml: string;
  shareWithClient: boolean;
  responsibleId: string | null;
  responsibleName: string | null;
  createdByName: string | null;
  /** Número do evento no tribunal; vazio nas fontes sem numeração e nos registros manuais. */
  eventNumber: number | null;
  /** O tribunal permite listar e abrir os documentos deste andamento. */
  courtDocuments: boolean;
  /** Audiências criadas a partir do andamento. */
  linkedActivities?: LinkedActivity[];
  permissions: RecordPermissions;
}

export interface CourtDocument {
  id: string;
  name: string;
  /** Extensão informada pelo tribunal ("pdf"). */
  type: string | null;
}

export interface DemandRow {
  id: string;
  subject: string;
  originalValue: string;
  /** Data pura, com meia-noite em UTC. */
  baseDate: string;
  indexCode: string | null;
  interestPct: string | null;
  penaltyPct: string | null;
  risk: number | null;
  riskLabel: string | null;
  correctedValue: string | null;
  provisionPct: string | null;
  provisionValue: string;
  correctedProvisionValue: string;
  indexMissing?: boolean;
}

export interface Demands {
  matter: { id: string; canEdit: boolean };
  items: DemandRow[];
  totals: { original: string; corrected: string; provision: string; correctedProvision: string };
  lastCorrectedAt: string | null;
}
