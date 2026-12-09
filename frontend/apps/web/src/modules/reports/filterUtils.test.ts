import { expect, it } from 'vitest';
import { customFilterCount, filtersEqual, presetRange } from './filterUtils';

it('considera seleções removidas e reordenação como o mesmo filtro', () => {
  expect(
    filtersEqual({ status: 'OPEN', types: [], q: undefined, includeOverdue: false }, { status: 'OPEN' }),
  ).toBe(true);
  expect(
    filtersEqual(
      { types: ['TASK', 'EVENT'], lastMovement: { kind: 'CREATED', from: '2026-11-01' } },
      { lastMovement: { from: '2026-11-01', kind: 'CREATED' }, types: ['EVENT', 'TASK'] },
    ),
  ).toBe(true);
  expect(
    customFilterCount('activities', {
      status: 'OPEN',
      sort: 'dueDate:asc',
      types: [],
      includeOverdue: false,
    }),
  ).toBe(0);
  expect(customFilterCount('matters', { important: false }, ['important'])).toBe(1);
});

it('calcula intervalos inclusivos nas viradas de mês e ano', () => {
  expect(presetRange('last30', '2026-01-01')).toEqual({ from: '2025-12-03', to: '2026-01-01' });
  expect(presetRange('week', '2026-11-01')).toEqual({ from: '2026-10-26', to: '2026-11-01' });
  expect(presetRange('month', '2024-02-29')).toEqual({ from: '2024-02-01', to: '2024-02-29' });
  expect(presetRange('today', '2026-11-03')).toEqual({ from: '2026-11-03', to: '2026-11-03' });
});
