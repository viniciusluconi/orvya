import type { WorkspaceSummary } from '@orvya/shared';
import type { Activity, ActivityDetail, TaskList } from '@/features/atividades/types';
import type { Member, Team } from '@/features/comum/lookups';
import type { Analysis, Comparison, Overview, Personal, Strategic } from '@/features/paineis/types';
import { todayIso } from '@/lib/format';

/** Dados fictícios das filas da equipe, do percurso um a um e dos painéis. */

export const SUMMARY: WorkspaceSummary = {
  commitments: { today: 12, overdue: 3, next7Days: 1240 },
  matters: { newMovementsToday: 5, withoutMovements30dActive: 8, withoutMovements60dActive: 0 },
};

export const MEMBERS: Member[] = [
  ['u-carla', 'Carla Mendes', 'COORDINATOR'],
  ['u-bruno', 'Bruno Teles', 'AUTONOMOUS_LAWYER'],
  ['u-lia', 'Lia Prado', 'COLLABORATOR'],
].map(([userId, name, profile]) => ({
  userId,
  name,
  email: `${userId.slice(2)}@exemplo.com.br`,
  profile: profile as Member['profile'],
  isAdmin: userId === 'u-carla',
  status: 'ACTIVE',
}));

export const TEAMS: Team[] = [{ id: 't-triagem', name: 'Triagem', memberIds: ['u-carla', 'u-bruno'] }];

/** Tarefa em aberto para hoje, da própria pessoa. */
export const activity = (id: string, changes: Partial<Activity> = {}): Activity => ({
  id,
  type: 'TASK',
  title: `Atividade ${id}`,
  titleItemId: null,
  description: null,
  status: 'OPEN',
  priority: 0,
  startAt: null,
  endAt: null,
  allDay: false,
  dueDate: todayIso(),
  location: null,
  modality: null,
  meetingUrl: null,
  alertAmount: null,
  alertUnit: null,
  externalEmails: [],
  responsibleId: 'u-carla',
  responsibleTeamId: null,
  responsibleTeam: null,
  createdById: 'u-carla',
  participantIds: [],
  taskListId: null,
  matterId: null,
  consultationId: null,
  recurrenceRule: null,
  recurrenceUntil: null,
  recurrenceParentId: null,
  sourcePublicationId: null,
  completedAt: null,
  completedById: null,
  completionResult: null,
  descriptionUpdatedAt: null,
  descriptionUpdatedById: null,
  version: 1,
  createdAt: '2026-12-01T12:00:00.000Z',
  updatedAt: '2026-12-01T12:00:00.000Z',
  overdue: false,
  matter: null,
  consultation: null,
  ...changes,
});

export const activityDetail = (id: string, changes: Partial<ActivityDetail> = {}): ActivityDetail => ({
  ...activity(id),
  matter: null,
  attachments: [],
  documents: [],
  permissions: { canEdit: true, canDelete: true, canComplete: true },
  seriesId: null,
  ...changes,
});

export const page = <T>(items: T[], nextCursor: string | null = null, total = items.length) => ({
  items,
  nextCursor,
  total,
});

export const QUEUE: TaskList = {
  id: 'q1',
  name: 'Fila da triagem',
  isDefault: false,
  isQueue: true,
  teamId: 't-triagem',
  teamName: 'Triagem',
  openCount: 3,
  unassignedCount: 2,
  canManage: true,
};

export const TASK_LIST: TaskList = {
  ...QUEUE,
  id: 'l1',
  name: 'Lista de tarefas',
  isDefault: true,
  isQueue: false,
  teamId: null,
  teamName: null,
  unassignedCount: 0,
};

const totals = (DEADLINE: number, HEARING: number, EVENT: number, TASK: number) => ({
  DEADLINE,
  HEARING,
  EVENT,
  TASK,
  total: DEADLINE + HEARING + EVENT + TASK,
});

const NOTHING = totals(0, 0, 0, 0);

export const OVERVIEW: Overview = {
  overdue: {
    totals: totals(4, 1, 0, 1),
    byResponsible: [
      { userId: 'u-carla', name: 'Carla Mendes', ...totals(3, 1, 0, 0) },
      { userId: 'team:t-triagem', name: 'Equipe Triagem', ...totals(1, 0, 0, 1) },
    ],
  },
  movement: {
    active: 1204,
    withMovement: 7,
    withoutMovement: 1197,
    weekly: ['05/10', '12/10', '19/10', '26/10'].map((label, index) => ({
      key: `s${index + 1}`,
      label,
      count: index * 2,
    })),
    monthly: ['nov/26', 'dez/26'].map((label, index) => ({ key: `m${index + 1}`, label, count: index + 9 })),
  },
  matters: {
    months: [
      { key: '2026-10', label: 'out/26', count: 93, variation: 10.7 },
      { key: '2026-11', label: 'nov/26', count: 90, variation: -3.2 },
      { key: '2026-12', label: 'dez/26', count: 90, variation: 0 },
    ],
    lawsuits: 1,
    cases: 5,
  },
};

export const EMPTY_OVERVIEW: Overview = {
  overdue: { totals: NOTHING, byResponsible: [] },
  movement: { ...OVERVIEW.movement, active: 0, withMovement: 0, withoutMovement: 0 },
  matters: { ...OVERVIEW.matters, lawsuits: 0, cases: 0 },
};

export const STRATEGIC: Strategic = {
  period: { label: 'Este mês' },
  movementByResponsible: {
    insufficient: false,
    items: [
      { userId: 'u-bruno', name: 'Bruno Teles', count: 5 },
      { userId: 'u-carla', name: 'Carla Mendes', count: 1 },
    ],
  },
  toDoByResponsible: {
    totals: totals(2, 0, 0, 8),
    items: Array.from({ length: 10 }, (_, index) => ({
      userId: `p${index + 1}`,
      name: `Pessoa ${index + 1}`,
      ...totals(index < 2 ? 1 : 0, 0, 0, index < 2 ? 0 : 1),
    })),
  },
  activeMattersByResponsible: {
    total: 40,
    items: [
      { userId: 'u-carla', name: 'Carla Mendes', count: 25, pct: 62.5 },
      { userId: 'u-bruno', name: 'Bruno Teles', count: 15, pct: 37.5 },
    ],
  },
  doneByResponsible: { totals: NOTHING, items: [] },
  mattersCreatedClosed: [
    { key: '2026-11', label: 'nov/26', created: 5, closed: 1 },
    { key: '2026-12', label: 'dez/26', created: 1, closed: 0 },
  ],
};

export const PERSONAL: Personal = {
  months: [
    { key: '2026-11', label: 'nov/26', ...totals(1, 0, 1, 0) },
    { key: '2026-12', label: 'dez/26', ...totals(6, 7, 3, 13) },
  ],
  totals: totals(7, 7, 4, 13),
};

export const ANALYSIS: Analysis = {
  period: { label: 'Esta semana' },
  toDo: {
    totals: totals(1, 0, 0, 2),
    byResponsible: [{ userId: 'u-lia', name: 'Lia Prado', ...totals(1, 0, 0, 2) }],
  },
  done: { totals: NOTHING, byResponsible: [] },
};

const pair = (current: number, previous: number) => ({ current, previous });

export const COMPARISON: Comparison = {
  period: { from: '2026-12-01', to: '2026-12-22', days: 22 },
  previous: { from: '2026-11-09', to: '2026-11-30' },
  metrics: [
    { key: 'activitiesDone', label: 'Atividades concluídas', ...pair(9, 8), variation: 12.5 },
    { key: 'deadlinesDone', label: 'Prazos cumpridos', ...pair(13, 0), variation: null },
    { key: 'activitiesCreated', label: 'Atividades criadas', ...pair(1252, 1252), variation: 0 },
    { key: 'mattersCreated', label: 'Processos cadastrados', ...pair(0, 3), variation: -100 },
    { key: 'mattersClosed', label: 'Processos encerrados', ...pair(1, 5), variation: -80 },
    { key: 'movements', label: 'Andamentos', ...pair(8, 16), variation: -50 },
    { key: 'consultationsCreated', label: 'Atendimentos abertos', ...pair(4, 4), variation: 0 },
  ],
  rows: [
    {
      key: 'u-carla',
      name: 'Carla Mendes',
      values: {
        activitiesDone: pair(12, 10),
        deadlinesDone: pair(6, 0),
        activitiesCreated: pair(0, 0),
        mattersCreated: pair(0, 1),
        mattersClosed: pair(0, 0),
        movements: pair(3, 3),
        consultationsCreated: pair(0, 0),
      },
    },
  ],
};
