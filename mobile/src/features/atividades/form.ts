import { activityCreateSchema, type ActivityTitleType } from '@orvya/shared';
import type { LookupItem } from '@/components/Select';
import type { RecordContext } from '@/features/comum/context';
import { combineDateTime, splitDateTime } from '@/lib/format';
import type { FormDraft } from './openActivityForm';
import type { Responsible } from './ResponsibleSheet';
import { isOnline } from './rules';
import type { ActivityDetail, AlertUnit, Modality, RecurrenceRule } from './types';

/** Valores, conferência e envio do formulário de atividade, com as regras do web. Nada aqui busca dados. */

/** Processo ou atendimento: um campo só na tela, dois na API. */
export interface RecordLink extends LookupItem {
  kind: 'MATTER' | 'CONSULTATION';
}

export interface ActivityValues {
  titleItemId: string | null;
  title: string;
  dueDate: string | null;
  startDate: string | null;
  startTime: string | null;
  allDay: boolean;
  /** Só algarismos; vazio é "sem aviso". */
  alertAmount: string;
  alertUnit: AlertUnit;
  recurrenceRule: RecurrenceRule | null;
  recurrenceUntil: string | null;
  modality: Modality | null;
  location: string;
  meetingUrl: string;
  record: RecordLink | null;
  responsible: Responsible | null;
  participantIds: string[];
  taskListId: string | null;
  priority: number;
  description: string;
}

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** A próxima meia hora, no fuso da pessoa: onde começam o evento e a audiência novos. */
export function nextHalfHour(now: Date) {
  const half = 30 * MINUTE;
  return splitDateTime(new Date(Math.floor(now.getTime() / half) * half + half).toISOString());
}

/** Valores de uma atividade que já existe. */
export function storedValues(type: ActivityTitleType, existing: ActivityDetail): ActivityValues {
  const { matter, consultation, responsibleTeam: team, responsibleId } = existing;
  // No dia inteiro o instante é a meia-noite de Brasília: a data pura não depende do fuso da pessoa.
  const start = existing.allDay ? { date: existing.dueDate, time: null } : splitDateTime(existing.startAt);
  return {
    titleItemId: existing.titleItemId,
    title: existing.title,
    dueDate: existing.startAt ? null : existing.dueDate,
    startDate: start.date || null,
    startTime: start.time || null,
    allDay: existing.allDay,
    alertAmount: existing.alertAmount ? String(existing.alertAmount) : '',
    alertUnit: existing.alertUnit ?? (type === 'DEADLINE' ? 'DAYS' : 'HOURS'),
    recurrenceRule: existing.recurrenceRule,
    recurrenceUntil: existing.recurrenceUntil,
    modality: existing.modality,
    location: existing.location ?? '',
    meetingUrl: existing.meetingUrl ?? '',
    record: matter
      ? { id: matter.id, label: matter.title, kind: 'MATTER' }
      : consultation && { id: consultation.id, label: consultation.subject, kind: 'CONSULTATION' },
    responsible: team
      ? { id: team.id, name: team.name, kind: 'TEAM' }
      : responsibleId
        ? { id: responsibleId, name: '', kind: 'USER' }
        : null,
    participantIds: existing.participantIds,
    taskListId: existing.taskListId,
    priority: existing.priority,
    description: existing.description ?? '',
  };
}

/** Valores de uma atividade nova: o que a origem informou e, no resto, o ponto de partida do web. */
export function blankValues({
  type,
  draft,
  context,
  me,
  now,
}: {
  type: ActivityTitleType;
  draft: FormDraft;
  context: RecordContext;
  me: { id: string; name: string };
  now: Date;
}): ActivityValues {
  const timed = type === 'EVENT' || type === 'HEARING';
  const next = nextHalfHour(now);
  const { matter, consultation } = context;
  return {
    titleItemId: null,
    title: '',
    dueDate: timed ? null : draft.date,
    startDate: timed ? (draft.date ?? next.date) : null,
    startTime: timed ? (draft.time ?? next.time) : null,
    allDay: false,
    alertAmount: '',
    alertUnit: type === 'DEADLINE' ? 'DAYS' : 'HOURS',
    recurrenceRule: null,
    recurrenceUntil: null,
    modality: null,
    location: '',
    meetingUrl: '',
    record: matter
      ? { id: matter.id, label: matter.label || 'Processo', kind: 'MATTER' }
      : consultation
        ? { id: consultation.id, label: consultation.label || 'Atendimento', kind: 'CONSULTATION' }
        : null,
    responsible: draft.responsible ?? { id: me.id, name: me.name, kind: 'USER' },
    participantIds: [],
    taskListId: null,
    priority: 0,
    description: draft.description,
  };
}

/**
 * Dados lidos de um andamento do tribunal, por cima dos que havia. A data e o horário que ele não informa ficam vazios:
 * a pessoa preenche, e nada é inventado.
 */
export const withHearing = (values: ActivityValues, draft: FormDraft): ActivityValues =>
  draft.suggestion
    ? {
        ...values,
        startDate: draft.date,
        startTime: draft.time,
        allDay: false,
        modality: draft.modality ?? values.modality,
        location: draft.location ?? values.location,
        meetingUrl: draft.meetingUrl ?? values.meetingUrl,
      }
    : values;

const plus = (iso: string, milliseconds: number) => new Date(Date.parse(iso) + milliseconds).toISOString();

/**
 * Início e término. O formulário não pergunta o término, como no web: ele acompanha o início com a duração que a atividade
 * já tinha; o evento novo dura 30 minutos (ou o próprio dia) e a audiência nova fica sem término.
 */
function scheduleFields(type: ActivityTitleType, values: ActivityValues, existing: ActivityDetail | null) {
  if ((type !== 'EVENT' && type !== 'HEARING') || !values.startDate) return { startAt: null, endAt: null };
  const span =
    existing?.startAt && existing.endAt ? Date.parse(existing.endAt) - Date.parse(existing.startAt) : 0;
  // A meia-noite de Brasília, como o servidor guarda: a do fuso da pessoa poderia cair no dia anterior.
  if (values.allDay) {
    const startAt = `${values.startDate}T03:00:00.000Z`;
    return { startAt, endAt: plus(startAt, Math.max(0, Math.round(span / DAY)) * DAY) };
  }
  const startAt = combineDateTime(values.startDate, values.startTime ?? '00:00');
  if (span > 0) return { startAt, endAt: plus(startAt, span) };
  return { startAt, endAt: type === 'EVENT' ? plus(startAt, 30 * MINUTE) : null };
}

/** Corpo do POST: todos os campos. */
export function payloadOf(type: ActivityTitleType, values: ActivityValues, existing: ActivityDetail | null) {
  const timed = type === 'EVENT' || type === 'HEARING';
  const online = isOnline(values.modality);
  const { record, responsible } = values;
  const alert = type !== 'TASK' && values.alertAmount ? Number(values.alertAmount) : null;
  return {
    type,
    title: values.title,
    titleItemId: values.titleItemId,
    description: values.description.trim() || null,
    priority: values.priority,
    dueDate: timed ? null : values.dueDate,
    ...scheduleFields(type, values, existing),
    allDay: type === 'EVENT' && values.allDay,
    taskListId: type === 'TASK' ? values.taskListId : (existing?.taskListId ?? null),
    matterId: record?.kind === 'MATTER' ? record.id : null,
    consultationId: record?.kind === 'CONSULTATION' ? record.id : null,
    responsibleId: responsible?.kind === 'USER' ? responsible.id : null,
    responsibleTeamId: responsible?.kind === 'TEAM' ? responsible.id : null,
    participantIds: values.participantIds,
    location: timed && !online ? values.location.trim() || null : null,
    modality: timed ? values.modality : null,
    meetingUrl: timed && online ? values.meetingUrl.trim() || null : null,
    alertAmount: alert,
    alertUnit: alert ? values.alertUnit : null,
    recurrenceRule: values.recurrenceRule,
    recurrenceUntil: values.recurrenceRule ? values.recurrenceUntil : null,
  };
}
export type ActivityPayload = ReturnType<typeof payloadOf>;

/** Campos que o servidor lê em conjunto: mudou um, vão todos. */
const TOGETHER: (keyof ActivityPayload)[][] = [
  ['titleItemId', 'title'],
  ['startAt', 'endAt', 'allDay'],
  ['matterId', 'consultationId'],
  ['responsibleId', 'responsibleTeamId'],
  ['modality', 'location', 'meetingUrl'],
  ['alertAmount', 'alertUnit'],
  ['recurrenceRule', 'recurrenceUntil'],
];

/**
 * Só o que mudou desde a abertura. O que outra pessoa alterou nesse meio-tempo não é desfeito e, em "Esta e as próximas",
 * as datas seguintes mantêm o que tinham de próprio.
 */
export function changedFields(before: ActivityPayload, after: ActivityPayload): Partial<ActivityPayload> {
  const differs = (key: keyof ActivityPayload) => JSON.stringify(before[key]) !== JSON.stringify(after[key]);
  const keys = (Object.keys(after) as (keyof ActivityPayload)[]).filter((key) =>
    (TOGETHER.find((group) => group.includes(key)) ?? [key]).some(differs),
  );
  return Object.fromEntries(keys.map((key) => [key, after[key]]));
}

/** Campo da tela que mostra o erro de cada campo da API. */
const FIELD_OF: Record<string, keyof ActivityValues> = {
  title: 'titleItemId',
  startAt: 'startDate',
  endAt: 'startDate',
  matterId: 'record',
  consultationId: 'record',
  responsibleId: 'responsible',
  responsibleTeamId: 'responsible',
  alertUnit: 'alertAmount',
  recurrenceUntil: 'recurrenceRule',
};
export const fieldOf = (path: string) => {
  const root = path.split('.')[0];
  return FIELD_OF[root] ?? root;
};

const FIELD_LABEL: Partial<Record<string, string>> = {
  startDate: 'Data',
  startTime: 'Hora',
  alertAmount: 'Avisar com antecedência',
  recurrenceRule: 'Repetição',
  modality: 'Modalidade',
  location: 'Endereço ou local',
  meetingUrl: 'Link',
  responsible: 'Responsável',
  participantIds: 'Envolver mais pessoas',
  taskListId: 'Lista de tarefas',
  priority: 'Prioridade',
  description: 'Observações',
};
const TITLE_LABEL: Record<ActivityTitleType, string> = {
  TASK: 'Título da tarefa',
  EVENT: 'Título do evento',
  DEADLINE: 'Título do prazo',
  HEARING: 'Título da audiência',
};

/** Nome de cada campo na tela, também usado no aviso do que falta revisar. */
export function labelOf(type: ActivityTitleType, field: string): string {
  if (field === 'titleItemId') return TITLE_LABEL[type];
  if (field === 'dueDate') return type === 'DEADLINE' ? 'Data limite' : 'Data';
  if (field === 'record') return type === 'TASK' || type === 'EVENT' ? 'Processo ou atendimento' : 'Processo';
  return FIELD_LABEL[field] ?? field;
}

/** Erros por campo, com a mesma conferência do servidor, mais o título cadastrado e o horário da audiência. */
export function problemsOf(
  type: ActivityTitleType,
  values: ActivityValues,
  existing: ActivityDetail | null,
): Record<string, string> {
  const problems: Record<string, string> = {};
  let payload: ActivityPayload;
  try {
    payload = payloadOf(type, values, existing);
  } catch {
    return { startDate: 'Revise as datas e os horários indicados.' };
  }
  const parsed = activityCreateSchema.safeParse(payload);
  if (!parsed.success)
    for (const issue of parsed.error.issues) {
      const field = fieldOf(String(issue.path[0] ?? 'title'));
      problems[field] ??= issue.message;
    }
  // Atividades antigas, sem título da tabela, podem ficar com o que já têm.
  const keepsTitle = !!existing && !existing.titleItemId && values.title === existing.title;
  if (!values.titleItemId && !keepsTitle) problems.titleItemId = 'Selecione um título cadastrado.';
  if (type === 'HEARING' && values.startDate && !values.startTime)
    problems.startTime = 'Informe o horário da audiência.';
  return problems;
}
