import { activity } from '../dados/filas';
import { countLabel, taskGroups } from '@/features/atividades/filas/rules';
import { runDoneText } from '@/features/atividades/percurso/run';

test('só o último grupo pode continuar nas próximas páginas', () => {
  const items = [activity('a1'), activity('a2'), activity('a3', { status: 'DONE' })];
  const describe = (hasMore: boolean) =>
    taskGroups(items, hasMore, { isQueue: false, unassignedCount: 0 }).map(
      (group) => `${group.title} (${countLabel(group)})`,
    );
  expect(describe(true)).toEqual(['Em aberto (2)', 'Concluídas (1+)']);
  expect(describe(false)).toEqual(['Em aberto (2)', 'Concluídas (1)']);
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

test('o aviso do fim concorda com a quantidade e com a fila', () => {
  expect(runDoneText('today', 12)).toBe('Pronto: você passou pelas 12 atividades de hoje.');
  expect(runDoneText('overdue', 2)).toBe('Pronto: você passou pelas 2 atividades atrasadas.');
  expect(runDoneText('overdue', 1)).toBe('Pronto: você passou pela atividade atrasada.');
});
