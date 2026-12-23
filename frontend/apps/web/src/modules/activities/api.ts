import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { OrvyaDocumentRef } from '@/components/OrvyaDocumentPicker';
import type { ActivityStatus, ActivityType } from '@orvya/shared';
import { api } from '@/lib/api';
import { combineDateTime, date, splitDateTime, time } from '@/lib/format';

// Tipos e utilitários compartilhados pelos módulos de atividades (Área de trabalho, agenda, overlay).
export interface Activity {
  id: string;
  type: ActivityType;
  title: string;
  titleItemId: string | null;
  description: string | null;
  status: ActivityStatus;
  priority: number;
  startAt: string | null;
  endAt: string | null;
  allDay: boolean;
  dueDate: string | null;
  location: string | null;
  modality: string | null;
  meetingUrl: string | null;
  alertAmount: number | null;
  alertUnit: 'HOURS' | 'DAYS' | null;
  externalEmails: string[];
  /** Responsável: um usuário OU uma equipe. */
  responsibleId: string | null;
  responsibleTeamId: string | null;
  responsibleTeam: { id: string; name: string } | null;
  createdById: string;
  participantIds: string[];
  taskListId: string | null;
  matterId: string | null;
  consultationId: string | null;
  recurrenceRule: string | null;
  recurrenceUntil: string | null;
  recurrenceParentId: string | null;
  completedAt: string | null;
  completedById?: string | null;
  completionResult?: string | null;
  /** Quem alterou as observações por último, e quando. */
  descriptionUpdatedAt?: string | null;
  descriptionUpdatedById?: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  overdue: boolean;
  matter: {
    id: string;
    title: string;
    type: 'LAWSUIT' | 'CASE';
    cnjNumber: string | null;
    /** Juízo (vara, órgão julgador). */
    courtDivision?: string | null;
  } | null;
  consultation: { id: string; subject: string } | null;
  permissions?: Perms;
}

/** Nome do responsável: o nome da equipe (sem o prefixo "Equipe") ou o do usuário. */
export const responsibleName = (
  a: Pick<Activity, 'responsibleId' | 'responsibleTeam'>,
  memberName: (id?: string | null) => string,
) => (a.responsibleTeam ? a.responsibleTeam.name : memberName(a.responsibleId));

export interface Perms {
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

export interface ActivityDetail extends Activity {
  matter:
    | (NonNullable<Activity['matter']> & {
        parties: {
          contactName: string;
          roleName: string | null;
          /** Polo gravado na parte; ausente, vale o da qualificação. */
          pole?: 'ACTIVE' | 'PASSIVE' | 'THIRD' | null;
        }[];
      })
    | null;
  attachments: ActivityAttachment[];
  /** Documentos do Orvya anexados sem novo envio (só os que quem pede vê). */
  documents?: OrvyaDocumentRef[];
  breadcrumbs: { id: string; title: string; type: string }[];
  permissions: Perms;
  seriesId: string | null;
  /** De quem é a lista da tarefa (a de outra pessoa não vem em `/task-lists`); `queueName` só na fila da equipe. */
  taskList?: { id: string; ownerId: string; queueName: string | null } | null;
  /** Só na resposta de "Esta e as próximas"; `kept` são as que ficaram como estavam. */
  following?: { changed: number; removed: number; created: number; kept: number };
}

export interface TaskList {
  id: string;
  name: string;
  isDefault: boolean;
  sortOrder: number;
  openCount: number;
  /** Fila da equipe: compartilhada com os membros da equipe; as tarefas ficam sem responsável até alguém pegar. */
  teamId?: string | null;
  isQueue?: boolean;
  teamName?: string | null;
  unassignedCount?: number;
  /** Quem gerencia a fila (distribui e renomeia): administrador, coordenador ou quem a criou. */
  canManage?: boolean;
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
  total?: number;
}

export { TYPE_COLOR } from '@/lib/activityAppearance';

/** Artigo + nome em minúsculas: "a tarefa", "o evento"... (diálogos). */
export const TYPE_NOUN: Record<
  ActivityType,
  { art: string; noun: string; addTitle: string; editTitle: string }
> = {
  TASK: { art: 'a', noun: 'tarefa', addTitle: 'Adicionar tarefa', editTitle: 'Editar tarefa' },
  EVENT: { art: 'o', noun: 'evento', addTitle: 'Adicionar evento', editTitle: 'Editar evento' },
  DEADLINE: { art: 'o', noun: 'prazo', addTitle: 'Adicionar prazo', editTitle: 'Editar prazo' },
  HEARING: { art: 'a', noun: 'audiência', addTitle: 'Adicionar audiência', editTitle: 'Editar audiência' },
  RECORD: { art: 'o', noun: 'registro', addTitle: 'Adicionar registro', editTitle: 'Editar registro' },
};

/** Diálogo simples de confirmação antes de reabrir uma atividade concluída (lista, detalhe e subtarefas). */
export function reopenConfirm(a: Pick<Activity, 'type' | 'title'>) {
  const noun = TYPE_NOUN[a.type];
  return {
    title: `Deseja reabrir ${noun.art === 'a' ? 'esta' : 'este'} ${noun.noun}?`,
    message: `"${a.title}" voltará para as atividades em aberto.`,
    confirmLabel: 'Reabrir',
  };
}

/** Invalida tudo que depende de atividades (listas, agenda, widgets, detalhe). */
export function invalidateActivities(qc: QueryClient) {
  for (const k of [
    ['activities'],
    ['activity'],
    ['alerts'],
    ['workspace'],
    ['matters'],
    ['dashboards', 'my-activities'],
    ['task-lists'],
    ['comments-recent'],
  ])
    qc.invalidateQueries({ queryKey: k });
}

export function useInvalidateActivities() {
  const qc = useQueryClient();
  return () => invalidateActivities(qc);
}

export function useTaskLists() {
  return useQuery({
    queryKey: ['task-lists'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<TaskList[]>('/task-lists', undefined, { signal }),
    staleTime: 60_000,
  });
}

export function hasScheduledTime(a: Pick<Activity, 'type' | 'allDay'>) {
  return (a.type === 'EVENT' || a.type === 'HEARING') && !a.allDay;
}

export function activitySchedule(a: Pick<Activity, 'type' | 'allDay' | 'dueDate' | 'startAt'>): {
  day: string | null;
  startTime?: string;
} {
  const start = splitDateTime(a.startAt);
  if (hasScheduledTime(a)) return { day: start.date || a.dueDate, startTime: start.time };
  return { day: a.dueDate ?? (start.date || null) };
}

export function rescheduleActivity(id: string, day: string, startTime?: string) {
  if (startTime !== undefined) {
    return api.patch<ActivityDetail>(`/activities/${id}/quick`, { startAt: combineDateTime(day, startTime) });
  }
  return api.post<ActivityDetail>(`/activities/${id}/reschedule`, { preset: 'DATE', date: day });
}

/** Data/hora de exibição de uma atividade (dd/mm/aaaa [HH:mm]). */
export function whenLabel(a: Pick<Activity, 'type' | 'startAt' | 'endAt' | 'dueDate' | 'allDay'>): string {
  // Registro: data (e hora, se informada) do fato registrado, guardada em `startAt`.
  if (a.type === 'RECORD' && a.startAt) {
    const day = date(splitDateTime(a.startAt).date);
    return a.allDay ? day : `${day} ${time(a.startAt)}`;
  }
  const { day, startTime } = activitySchedule(a);
  return startTime ? `${date(day)} ${startTime}${a.endAt ? ` – ${time(a.endAt)}` : ''}` : date(day);
}
