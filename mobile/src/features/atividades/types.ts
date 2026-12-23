import type { ActivityType, MODALITIES, RecurrenceRule } from '@orvya/shared';

export type { RecurrenceRule };
export type ActivityStatus = 'OPEN' | 'DONE' | 'CANCELED';
export type Modality = (typeof MODALITIES)[number];
export type AlertUnit = 'HOURS' | 'DAYS';

export interface ActivityMatter {
  id: string;
  title: string;
  type: 'LAWSUIT' | 'CASE';
  cnjNumber: string | null;
  courtDivision: string | null;
}

/** Item de GET /activities. */
export interface Activity {
  id: string;
  type: ActivityType;
  title: string;
  /** Vazio nas atividades antigas, nos registros e quando o item saiu da tabela de títulos. */
  titleItemId: string | null;
  /** Texto simples; nos registros, HTML já tratado pelo servidor. */
  description: string | null;
  /** Um registro está sempre em aberto. */
  status: ActivityStatus;
  /** 0 (sem prioridade) a 3 (alta). */
  priority: number;
  /** Instantes em UTC; vazios em tarefas e prazos. */
  startAt: string | null;
  endAt: string | null;
  allDay: boolean;
  /** Data pura ('AAAA-MM-DD'); vazia nos registros. */
  dueDate: string | null;
  location: string | null;
  modality: Modality | null;
  meetingUrl: string | null;
  alertAmount: number | null;
  alertUnit: AlertUnit | null;
  externalEmails: string[] | null;
  /** Responsável: uma pessoa ou uma equipe. */
  responsibleId: string | null;
  responsibleTeamId: string | null;
  responsibleTeam: { id: string; name: string } | null;
  createdById: string;
  participantIds: string[];
  taskListId: string | null;
  matterId: string | null;
  consultationId: string | null;
  recurrenceRule: RecurrenceRule | null;
  recurrenceUntil: string | null;
  recurrenceParentId: string | null;
  sourcePublicationId: string | null;
  /** Preenchidos também quando a atividade é cancelada. */
  completedAt: string | null;
  completedById: string | null;
  /** Resultado (concluída) ou motivo (cancelada). */
  completionResult: string | null;
  descriptionUpdatedAt: string | null;
  descriptionUpdatedById: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  overdue: boolean;
  matter: ActivityMatter | null;
  consultation: { id: string; subject: string } | null;
}

export interface ActivityPermissions {
  canEdit: boolean;
  canDelete: boolean;
  canComplete: boolean;
}

export interface ActivityAttachment {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
}

/** Documento do escritório ligado à atividade: só o vínculo, o arquivo continua em Documentos. */
export interface ActivityDocument {
  id: string;
  description: string;
  kind: 'FILE' | 'LINK' | 'STANDARD';
  fileName: string | null;
  mimeType: string | null;
  sizeBytes: number | null;
  /** Só nos links. */
  url: string | null;
}

/** GET /activities/{id} e a resposta de toda gravação, menos a exclusão. */
export interface ActivityDetail extends Omit<Activity, 'matter'> {
  matter: (ActivityMatter & { parties: { contactName: string; roleName: string | null }[] }) | null;
  attachments: ActivityAttachment[];
  documents: ActivityDocument[];
  permissions: ActivityPermissions;
  seriesId: string | null;
}

export interface TaskList {
  id: string;
  name: string;
  isDefault: boolean;
  /** Fila da equipe: as tarefas entram sem responsável até alguém pegar. */
  isQueue: boolean;
  teamId: string | null;
  teamName: string | null;
  openCount: number;
  unassignedCount: number;
  canManage: boolean;
}
