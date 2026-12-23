import { expect, it } from 'vitest';
import { validateActivityByType } from './schemas/activities';

const until = (a: Parameters<typeof validateActivityByType>[1]) =>
  validateActivityByType('EVENT', { responsibleId: 'u', recurrenceRule: 'WEEKLY', ...a })
    .filter((i) => i.path === 'recurrenceUntil')
    .map((i) => i.message);

it('a repetição não termina antes do dia do início, contado em Brasília', () => {
  const at = { startAt: '2027-01-21T01:00:00.000Z', endAt: '2027-01-21T02:00:00.000Z' }; // 20/01, 22h em Brasília
  expect(until({ ...at, recurrenceUntil: '2027-01-19' })).toEqual([
    'A repetição não pode terminar antes da data da atividade.',
  ]);
  expect(until({ ...at, recurrenceUntil: '2027-01-20' })).toEqual([]);
  expect(until({ ...at, recurrenceUntil: null })).toEqual([]);
  expect(until({ dueDate: '2027-01-20', recurrenceUntil: '2027-01-10' })).toHaveLength(1);
});
