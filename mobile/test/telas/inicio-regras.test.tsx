import { activity } from '../dados/inicio';
import {
  activityFilters,
  countCompleted,
  countLabel,
  firstNameOf,
  greetingAt,
  homeGroups,
  mattersStoppedFor,
  runDoneText,
  taskGroups,
} from '@/features/inicio/rules';

test('a saudação segue a hora do aparelho', () => {
  expect([0, 4, 5, 11, 12, 17, 18, 23].map(greetingAt)).toEqual([
    'Boa noite',
    'Boa noite',
    'Bom dia',
    'Bom dia',
    'Boa tarde',
    'Boa tarde',
    'Boa noite',
    'Boa noite',
  ]);
  expect(firstNameOf({ name: 'Carla Mendes', nickname: null })).toBe('Carla');
  expect(firstNameOf({ name: 'Carla Mendes', nickname: 'Dra. Carla' })).toBe('Dra.');
});

test('as visões viram os filtros do web: o dia e as atrasadas ou, numa lista, só as tarefas dela', () => {
  expect(activityFilters({}, '2026-12-22')).toEqual({
    from: '2026-12-22',
    to: '2026-12-22',
    includeOverdue: true,
  });
  expect(activityFilters({ mine: 'true', cols: 'x' }, '2026-12-22')).toMatchObject({ mine: true });
  expect(activityFilters({ list: 'l1', unassigned: 'true' }, '2026-12-22')).toEqual({
    types: 'TASK',
    taskListId: 'l1',
    unassigned: true,
  });
});

test('só o último grupo pode continuar nas próximas páginas', () => {
  const items = [activity('a1'), activity('a2'), activity('a3', { status: 'DONE' })];
  const describe = (hasMore: boolean) =>
    homeGroups(items, hasMore, 'Atividades de hoje').map((group) => `${group.title} (${countLabel(group)})`);
  expect(describe(true)).toEqual(['Atividades de hoje (2)', 'Concluídas (1+)']);
  expect(describe(false)).toEqual(['Atividades de hoje (2)', 'Concluídas (1)']);
});

test('o grupo do dia aparece mesmo quando só há encerradas', () => {
  const groups = homeGroups([activity('a1', { status: 'CANCELED' })], false, 'Atividades de hoje');
  expect(groups.map(({ title, items, collapsed }) => [title, items.length, collapsed])).toEqual([
    ['Atividades de hoje', 0, false],
    ['Canceladas', 1, true],
  ]);
  expect(homeGroups([], false, 'Atividades de hoje')).toEqual([]);
});

test('na fila, o que espera responsável fica só no próprio grupo', () => {
  const items = [
    activity('a1', { responsibleId: null }),
    activity('a2'),
    activity('a3', { status: 'CANCELED', responsibleId: null }),
  ];
  const ids = (isQueue: boolean) =>
    taskGroups(items, false, { isQueue, unassignedCount: 1 }).map((group) => [
      group.title,
      group.items.map(({ id }) => id).join(),
    ]);
  expect(ids(true)).toEqual([
    ['Sem responsável', 'a1'],
    ['Com responsável', 'a2'],
    ['Canceladas', 'a3'],
  ]);
  expect(ids(false)).toEqual([
    ['Em aberto', 'a1,a2'],
    ['Canceladas', 'a3'],
  ]);
});

test('envelopes concluídos contam pelo dia no fuso do escritório, na semana de domingo a sábado', () => {
  const envelopes = [
    '2026-12-23T02:30:00.000Z', // 22/12 às 23:30 em Brasília: hoje.
    '2026-12-20T03:00:00.000Z', // Domingo, 00:00.
    '2026-12-20T02:59:00.000Z', // Sábado anterior.
    null,
  ].map((completedAt) => ({ completedAt }));
  expect(countCompleted(envelopes, '2026-12-22')).toEqual({ today: 1, week: 2 });
});

test('o link dos processos parados leva os mesmos filtros do web', () => {
  expect(mattersStoppedFor(30, '2026-12-22')).toEqual({
    pathname: '/processos',
    params: {
      filtros: JSON.stringify({
        status: 'ACTIVE',
        lastMovement: { kind: 'NO_MOVEMENT', from: '2026-11-22', to: '2026-12-22' },
      }),
    },
  });
});

test('o aviso do fim concorda com a quantidade e com a fila', () => {
  expect(runDoneText('today', 12)).toBe('Pronto: você passou pelas 12 atividades de hoje.');
  expect(runDoneText('overdue', 2)).toBe('Pronto: você passou pelas 2 atividades atrasadas.');
  expect(runDoneText('overdue', 1)).toBe('Pronto: você passou pela atividade atrasada.');
});
