import {
  addBusinessDaysIso,
  addMonths,
  addMonthsIso,
  clamp,
  compareDates,
  dayMonthLabel,
  endOfMonth,
  endOfWeek,
  holidayName,
  isCivilMonth,
  isWithin,
  longDateLabel,
  monthLabel,
  monthMatrix,
  monthWeeksRange,
  nextWeekday,
  rangeLabel,
  startOfWeek,
  weekDays,
  weekdayDateLabel,
} from './calendar';

describe('grade do mês', () => {
  it('tem seis semanas de domingo a sábado, com os dias vizinhos', () => {
    const weeks = monthMatrix('2026-12');
    expect(weeks).toHaveLength(6);
    expect(weeks.every((week) => week.length === 7)).toBe(true);
    expect(weeks[0]).toEqual([
      '2026-11-29',
      '2026-11-30',
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
      '2026-12-05',
    ]);
    expect(weeks[5][6]).toBe('2027-01-09');
  });

  it('começa no dia 1º quando ele é domingo e não repete nem pula dias', () => {
    const days = monthMatrix('2026-11').flat();
    expect(days[0]).toBe('2026-11-01');
    expect(new Set(days).size).toBe(42);
    expect(days).toEqual([...days].sort(compareDates));
  });

  it.each([
    ['2028-02', '2028-02-29'],
    ['2026-02', '2026-02-28'],
    ['2100-02', '2100-02-28'],
    ['2000-02', '2000-02-29'],
  ])('termina %s em %s', (month, last) => {
    expect(endOfMonth(month)).toBe(last);
    expect(monthMatrix(month).flat()).toContain(last);
  });

  it('consulta só as semanas que têm dias do mês', () => {
    expect(monthWeeksRange('2026-12')).toEqual({ from: '2026-11-29', to: '2027-01-02' });
    expect(monthWeeksRange('2026-02')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
  });
});

describe('contas', () => {
  it('vira o ano nos dois sentidos', () => {
    expect(addMonths('2026-12', 1)).toBe('2027-01');
    expect(addMonths('2026-01', -1)).toBe('2025-12');
    expect(addMonths('2026-05', -29)).toBe('2023-12');
    expect(addMonths('2026-05', 0)).toBe('2026-05');
  });

  it('fica no último dia quando o mês é mais curto', () => {
    expect(addMonthsIso('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonthsIso('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonthsIso('2026-12-22', 1)).toBe('2027-01-22');
  });

  it('acha a semana através da virada do ano', () => {
    expect(startOfWeek('2027-01-01')).toBe('2026-12-27');
    expect(endOfWeek('2026-12-29')).toBe('2027-01-02');
    expect(weekDays('2026-12-22')).toEqual([
      '2026-12-20',
      '2026-12-21',
      '2026-12-22',
      '2026-12-23',
      '2026-12-24',
      '2026-12-25',
      '2026-12-26',
    ]);
  });

  it('acha a próxima segunda, nunca o próprio dia', () => {
    expect(nextWeekday('2026-12-22', 1)).toBe('2026-12-28');
    expect(nextWeekday('2026-12-28', 1)).toBe('2027-01-04');
    expect(nextWeekday('2026-12-27', 1)).toBe('2026-12-28');
  });

  it('pula fins de semana e feriados nacionais', () => {
    expect(addBusinessDaysIso('2026-12-24', 1)).toBe('2026-12-28');
    expect(addBusinessDaysIso('2026-12-31', 1)).toBe('2027-01-04');
    expect(addBusinessDaysIso('2027-01-04', -1)).toBe('2026-12-31');
    expect(holidayName('2026-12-25')).toBe('Natal');
    expect(holidayName('2026-12-22')).toBeNull();
  });

  it('respeita os limites, inclusive', () => {
    expect(isWithin('2026-12-22', '2026-12-22', '2026-12-22')).toBe(true);
    expect(isWithin('2026-12-21', '2026-12-22')).toBe(false);
    expect(isWithin('2026-12-23', null, '2026-12-22')).toBe(false);
    expect(clamp('2026-12', '2027-02')).toBe('2027-02');
    expect(clamp('2026-12', undefined, '2026-10')).toBe('2026-10');
  });

  it('reconhece um mês válido', () => {
    expect(isCivilMonth('2026-12')).toBe(true);
    expect(isCivilMonth('2026-13')).toBe(false);
    expect(isCivilMonth('2026-12-01')).toBe(false);
    expect(isCivilMonth('')).toBe(false);
  });
});

it('escreve as datas em português', () => {
  expect(monthLabel('2026-10')).toBe('Outubro de 2026');
  expect(dayMonthLabel('2026-12-22')).toBe('22 de dezembro');
  expect(longDateLabel('2026-03-01')).toBe('1 de março de 2026');
  expect(weekdayDateLabel('2026-12-22')).toBe('terça-feira, 22/12');
  expect(rangeLabel('2026-12-20', '2026-12-26')).toBe('20/12 – 26/12/2026');
});
