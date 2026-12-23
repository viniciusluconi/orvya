import {
  axisTicks,
  labelStep,
  lastDayFrom,
  rangeOf,
  stackStarts,
  startingAt,
  typesText,
  variationOf,
  variationText,
} from '@/features/paineis/rules';

test('o eixo vai de zero ao topo em quatro passos redondos, como no web', () => {
  expect(axisTicks(0)).toEqual([0, 1, 2, 3, 4]);
  expect(axisTicks(3)).toEqual([0, 1, 2, 3, 4]);
  expect(axisTicks(8)).toEqual([0, 2, 4, 6, 8]);
  expect(axisTicks(11)).toEqual([0, 3, 6, 9, 12]);
  expect(axisTicks(29)).toEqual([0, 8, 16, 24, 32]);
  expect(axisTicks(57)).toEqual([0, 15, 30, 45, 60]);
  expect(axisTicks(410)).toEqual([0, 150, 300, 450, 600]);
  for (const max of [1, 7, 39, 41, 99, 100, 999, 12_345]) {
    const top = axisTicks(max).at(-1)!;
    expect(top).toBeGreaterThanOrEqual(max);
    expect(axisTicks(max).every(Number.isInteger)).toBe(true);
  }
});

test('nomes do eixo só aparecem onde cabem', () => {
  expect(labelStep(60, 46)).toBe(1);
  expect(labelStep(26, 46)).toBe(2);
  expect(labelStep(20, 46)).toBe(3);
  expect(labelStep(0, 46)).toBe(46);
});

test('a variação usa a conta do servidor', () => {
  expect(variationOf(12, 10)).toBe(20);
  expect(variationOf(3, 7)).toBe(-57.1);
  expect(variationOf(0, 0)).toBe(0);
  expect(variationOf(5, 0)).toBeNull();
  expect([12.5, -100, 0, 2050, null].map(variationText)).toEqual([
    '+12,5%',
    '-100%',
    '0%',
    '+2.050%',
    'sem base',
  ]);
});

test('os períodos prontos seguem o dia de hoje', () => {
  expect(rangeOf('month', '2026-12-22')).toEqual({ from: '2026-12-01', to: '2026-12-22' });
  expect(rangeOf('previous', '2026-03-31')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
  expect(rangeOf('last30', '2026-12-22')).toEqual({ from: '2026-11-23', to: '2026-12-22' });
  expect(rangeOf('year', '2026-12-22')).toEqual({ from: '2026-01-01', to: '2026-12-22' });
});

test('trocar o começo mantém o período válido: em ordem e com até 366 dias', () => {
  expect(startingAt('2026-12-10', '2026-12-22')).toEqual({ from: '2026-12-10', to: '2026-12-22' });
  expect(startingAt('2026-12-25', '2026-12-22')).toEqual({ from: '2026-12-25', to: '2026-12-25' });
  expect(startingAt('2025-01-01', '2026-12-22')).toEqual({ from: '2025-01-01', to: '2026-01-01' });
  expect(lastDayFrom('2024-01-01')).toBe('2024-12-31');
});

test('a composição de uma barra em palavras deixa de fora o que é zero', () => {
  expect(typesText({ DEADLINE: 1, HEARING: 0, EVENT: 2, TASK: 1500, total: 1503 })).toBe(
    '1 prazo, 2 eventos, 1.500 tarefas',
  );
  expect(stackStarts([3, 0, 2, 5])).toEqual([0, 3, 3, 5]);
});
