import type { Activity, ActivityDetail, TaskList } from '@/features/atividades/types';

/** Dados fictícios das atividades. Hoje, nos testes, é terça-feira, 22/12/2026, 12h em Brasília. */
export const NOW = new Date('2026-12-22T15:00:00.000Z');

/** Fixa a data de hoje sem parar os temporizadores: as telas continuam carregando e animando de verdade. */
export const freezeToday = (now = NOW) =>
  jest.useFakeTimers({
    now,
    doNotFake: [
      'setTimeout',
      'clearTimeout',
      'setInterval',
      'clearInterval',
      'setImmediate',
      'clearImmediate',
      'queueMicrotask',
      'nextTick',
      'performance',
      'hrtime',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'requestIdleCallback',
      'cancelIdleCallback',
    ],
  });

const member = (userId: string, name: string, status = 'ACTIVE') => ({
  userId,
  name,
  email: `${userId.slice(2)}@exemplo.com.br`,
  profile: 'AUTONOMOUS_LAWYER',
  isAdmin: false,
  status,
});
export const MEMBERS = [
  member('u-carla', 'Carla Mendes'),
  member('u-rafael', 'Rafael Costa'),
  member('u-juliana', 'Juliana Prado'),
  member('u-saiu', 'André Castro', 'INACTIVE'),
];
export const TEAMS = [
  { id: 'eq-trab', name: 'Equipe Trabalhista', memberIds: ['u-carla', 'u-juliana'] },
  { id: 'eq-nova', name: 'Equipe Nova', memberIds: [] },
];
export const LISTS: TaskList[] = [
  {
    id: 'l-1',
    name: 'Lista de tarefas',
    isDefault: true,
    isQueue: false,
    teamId: null,
    teamName: null,
    openCount: 3,
    unassignedCount: 0,
    canManage: true,
  },
  {
    id: 'l-fila',
    name: 'Triagem',
    isDefault: false,
    isQueue: true,
    teamId: 'eq-trab',
    teamName: 'Equipe Trabalhista',
    openCount: 1,
    unassignedCount: 1,
    canManage: true,
  },
];
export const TITLES = {
  DEADLINE: [
    { id: 't-cont', type: 'DEADLINE', name: 'Contestação', defaultDescription: null },
    {
      id: 't-rec',
      type: 'DEADLINE',
      name: 'Recurso ordinário',
      defaultDescription: 'Conferir o preparo e as custas.',
    },
  ],
  TASK: [{ id: 't-lig', type: 'TASK', name: 'Ligar para o cliente', defaultDescription: null }],
  EVENT: [{ id: 't-reu', type: 'EVENT', name: 'Reunião com cliente', defaultDescription: null }],
  HEARING: [{ id: 't-conc', type: 'HEARING', name: 'Audiência de Conciliação', defaultDescription: null }],
};

export const MATTER = {
  id: 'm1',
  title: 'Marina Prates x Banco Lagoa Clara',
  type: 'LAWSUIT' as const,
  cnjNumber: '10000014720268260100',
  courtDivision: '2ª Vara Cível de Vila Nova',
};

/** Prazo de hoje, em aberto, de outra pessoa. */
export const activity = (changes: Partial<Activity> = {}): Activity => ({
  id: 'a1',
  type: 'DEADLINE',
  title: 'Contestação',
  titleItemId: 't-cont',
  description: null,
  status: 'OPEN',
  priority: 0,
  startAt: null,
  endAt: null,
  allDay: false,
  dueDate: '2026-12-22',
  location: null,
  modality: null,
  meetingUrl: null,
  alertAmount: 2,
  alertUnit: 'DAYS',
  externalEmails: [],
  responsibleId: 'u-rafael',
  responsibleTeamId: null,
  responsibleTeam: null,
  createdById: 'u-rafael',
  participantIds: [],
  taskListId: null,
  matterId: MATTER.id,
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
  version: 3,
  createdAt: '2026-12-01T12:00:00.000Z',
  updatedAt: '2026-12-01T12:00:00.000Z',
  overdue: false,
  matter: MATTER,
  consultation: null,
  ...changes,
});

/** Evento de hoje, das 14:30 às 15:30, só da Carla. */
export const event = (changes: Partial<Activity> = {}): Activity =>
  activity({
    id: 'e1',
    type: 'EVENT',
    title: 'Reunião com cliente',
    titleItemId: 't-reu',
    startAt: '2026-12-22T17:30:00.000Z',
    endAt: '2026-12-22T18:30:00.000Z',
    alertAmount: null,
    alertUnit: null,
    responsibleId: 'u-carla',
    createdById: 'u-carla',
    matterId: null,
    matter: null,
    ...changes,
  });

/** Registro feito num processo, às 15:20 de 21/12 em Brasília. */
export const record = (changes: Partial<Activity> = {}): Activity =>
  activity({
    id: 'r1',
    type: 'RECORD',
    title: 'Cliente confirmou os documentos',
    titleItemId: null,
    description: '<p>Cliente <strong>confirmou</strong> os documentos.</p>',
    startAt: '2026-12-21T18:20:00.000Z',
    dueDate: null,
    alertAmount: null,
    alertUnit: null,
    responsibleId: 'u-carla',
    createdById: 'u-carla',
    ...changes,
  });

export const detail = (
  source: Activity = activity(),
  changes: Partial<ActivityDetail> = {},
): ActivityDetail => ({
  ...source,
  matter: source.matter && {
    ...source.matter,
    parties: [
      { contactName: 'Marina Prates', roleName: 'Autor' },
      { contactName: 'Banco Lagoa Clara', roleName: 'Réu' },
    ],
  },
  attachments: [],
  documents: [],
  permissions: { canEdit: true, canDelete: true, canComplete: source.type !== 'RECORD' },
  seriesId: null,
  ...changes,
});

export const page = (items: Activity[], changes: Record<string, unknown> = {}) => ({
  items,
  nextCursor: null,
  total: items.length,
  truncated: false,
  ...changes,
});

/** Respostas de apoio das telas de atividade. */
export const LOOKUPS = {
  'GET /lookups/members': MEMBERS,
  'GET /lookups/teams': TEAMS,
  'GET /task-lists': LISTS,
  'GET /activity-title-items/:type': (_request: unknown, [type]: string[]) =>
    TITLES[type as keyof typeof TITLES],
};
