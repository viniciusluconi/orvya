import {
  ACTIVITY_TYPE_LABEL,
  formatCnj,
  MODALITY_LABEL,
  Permissions,
  type ActivityType,
} from '@orvya/shared';
import type { IconName } from '@/components/Icon';
import type { Perms } from '@/lib/auth';
import { MONTHS, capitalize } from '@/lib/calendar';
import { addDaysIso, date, dateTime, splitDateTime } from '@/lib/format';
import type { Activity, ActivityDetail, ActivityPermissions, AlertUnit } from './types';

/** Regras e textos das atividades, iguais aos do web. Nada aqui busca dados nem lê o relógio. */

const FEMININE: ActivityType[] = ['TASK', 'HEARING'];

/** Nome do tipo no meio das frases: "Concluir prazo". */
export const nounOf = (type: ActivityType) => ACTIVITY_TYPE_LABEL[type].toLowerCase();
/** Terminação que concorda com o tipo: "Tarefa adicionada", "Prazo adicionado". */
export const endingOf = (type: ActivityType) => (FEMININE.includes(type) ? 'a' : 'o');

/** Ícone de cada tipo. Tarefa usa a prancheta para não parecer a ação de concluir. */
export const TYPE_ICON: Record<ActivityType, IconName> = {
  TASK: 'clipboard-list',
  EVENT: 'calendar-alt',
  DEADLINE: 'stopwatch',
  HEARING: 'gavel',
  RECORD: 'file-alt',
};

/**
 * O que a pessoa pode fazer na atividade. O detalhe traz a resposta do servidor; nas listas, que não a trazem, valem as
 * mesmas regras calculadas aqui. Em escritório só para consulta, nada.
 */
export function activityPermissions(
  activity: Activity | ActivityDetail,
  { member, readOnly }: Pick<Perms, 'member' | 'readOnly'>,
): ActivityPermissions {
  if (readOnly || !member) return { canEdit: false, canDelete: false, canComplete: false };
  if ('permissions' in activity) return activity.permissions;
  return {
    canEdit: Permissions.canEditActivity(member, activity),
    canDelete: Permissions.canDeleteActivity(member, activity),
    canComplete: Permissions.canCompleteActivity(member, activity),
  };
}

type Schedule = Pick<Activity, 'type' | 'allDay' | 'dueDate' | 'startAt' | 'endAt'>;

/** Evento ou audiência com hora marcada. */
export const isTimed = (activity: Pick<Schedule, 'type' | 'allDay' | 'startAt'>) =>
  (activity.type === 'EVENT' || activity.type === 'HEARING') && !!activity.startAt && !activity.allDay;

/** O servidor grava os registros no horário de Brasília (UTC-3), seja qual for o fuso da pessoa. */
const BRASILIA = 3 * 3_600_000;
export function brasiliaParts(iso: string) {
  const local = new Date(Date.parse(iso) - BRASILIA).toISOString();
  return { date: local.slice(0, 10), time: local.slice(11, 16) };
}

/** Dia em que a atividade aparece e, quando há hora marcada, o horário ("14:30 – 15:00"). */
export function scheduleOf(activity: Schedule): { day: string | null; start: string; end: string } {
  if (activity.type === 'RECORD' && activity.startAt) {
    const { date: day, time } = brasiliaParts(activity.startAt);
    return { day, start: activity.allDay ? '' : time, end: '' };
  }
  if (!isTimed(activity)) return { day: activity.dueDate, start: '', end: '' };
  const start = splitDateTime(activity.startAt);
  return { day: start.date, start: start.time, end: splitDateTime(activity.endAt).time };
}

export const timeLabel = (activity: Schedule) => {
  const { start, end } = scheduleOf(activity);
  return [start, end].filter(Boolean).join(' – ');
};

/** "22/12/2026 14:30 – 15:00"; vazio sem data. */
export const whenLabel = (activity: Schedule) =>
  [date(scheduleOf(activity).day), timeLabel(activity)].filter(Boolean).join(' ');

/** "Hoje, 22 Dez 2026", "Amanhã, 23 Dez 2026", "24/12/2026" ou "Sem data". */
export function dayLabel(day: string | null, today: string): string {
  if (!day) return 'Sem data';
  const near = day === today ? 'Hoje' : day === addDaysIso(today, 1) ? 'Amanhã' : null;
  if (!near) return date(day);
  const [year, month, number] = day.split('-').map(Number);
  return `${near}, ${number} ${capitalize(MONTHS[month - 1].slice(0, 3))} ${year}`;
}

/** Número do processo e juízo, na linha de apoio das listas. */
export const matterLine = (matter: Activity['matter']) =>
  [matter?.cnjNumber && formatCnj(matter.cnjNumber), matter?.courtDivision].filter(Boolean).join(' - ');

export const responsibleName = (
  activity: Pick<Activity, 'responsibleId' | 'responsibleTeam'>,
  nameOf: (id?: string | null) => string,
) => activity.responsibleTeam?.name ?? nameOf(activity.responsibleId);

/** "(Nome às 22/12/2026 14:30)": quem escreveu e quando, sem o que não se sabe. */
export function signature(
  userId: string | null,
  at: string | null,
  nameOf: (id?: string | null) => string,
): string {
  const who = nameOf(userId);
  const parts = [who !== '—' && who, at && dateTime(at).replace(', ', ' ')].filter(Boolean);
  return parts.length ? `(${parts.join(' às ')})` : '';
}

/** Resultado ou motivo de uma atividade encerrada; sem texto, só a situação. `null` enquanto ela está em aberto. */
export function resultOf(
  activity: Pick<Activity, 'status' | 'completionResult' | 'completedAt' | 'completedById'>,
  nameOf: (id?: string | null) => string,
) {
  if (activity.status === 'OPEN') return null;
  const canceled = activity.status === 'CANCELED';
  const text = activity.completionResult?.trim() ?? '';
  const by = signature(activity.completedById, activity.completedAt, nameOf);
  if (!text && !by) return null;
  const label = text
    ? canceled
      ? 'Motivo do cancelamento'
      : 'Resultado'
    : canceled
      ? 'Cancelada'
      : 'Concluída';
  return { label, text, by };
}

/** Nome da ação do círculo de concluir. */
export function completionLabel({ type, status }: Pick<Activity, 'type' | 'status'>): string {
  if (status === 'OPEN') return `Concluir ${nounOf(type)}`;
  return type === 'TASK' && status === 'DONE' ? 'Marcar como não concluída' : `Reabrir ${nounOf(type)}`;
}

/** "2 horas antes", "1 dia antes" ou "Sem aviso". */
export function alertLabel(amount: number | null, unit: AlertUnit | null): string {
  if (!amount) return 'Sem aviso';
  return `${amount} ${alertUnitLabel(unit ?? 'DAYS', amount)}`;
}
export const alertUnitLabel = (unit: AlertUnit, amount: number) =>
  `${unit === 'HOURS' ? (amount === 1 ? 'hora' : 'horas') : amount === 1 ? 'dia' : 'dias'} antes`;

export const placeLabel = ({ location, modality }: Pick<Activity, 'location' | 'modality'>) =>
  [location, modality && MODALITY_LABEL[modality]].filter(Boolean).join(' · ') || 'Não informado';

/** Virtual e Semipresencial usam o link da sala no lugar do endereço. */
export const isOnline = (modality: Activity['modality'] | '') =>
  modality === 'VIRTUAL' || modality === 'HIBRIDO';

/** Faz parte de um evento que se repete. */
export const inSeries = (activity: Pick<Activity, 'recurrenceRule' | 'recurrenceParentId'>) =>
  !!(activity.recurrenceParentId || activity.recurrenceRule);
