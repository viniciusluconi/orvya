import { describe, expect, it } from 'vitest';
import {
  convertDays,
  days360,
  formatDayCount,
  formatDuration,
  interval,
  parseDateBR,
  parseTimeExpression,
  prescription,
  specialFactor,
} from './time';

// Casos conferidos nas calculadoras de RGPS Utilidades da Fábrica de Cálculos em 24/11/2026.
describe('days360', () => {
  it('segue o DIAS360 do Excel na soma de tempo', () => {
    expect(days360('1990-03-01', '1990-04-01', 'EXCEL')).toBe(30);
    expect(days360('2000-01-01', '2000-12-31', 'EXCEL')).toBe(360);
    expect(days360('2001-02-28', '2001-03-31', 'EXCEL')).toBe(30);
    expect(days360('2001-02-01', '2001-02-28', 'EXCEL')).toBe(27);
    expect(days360('2001-02-28', '2002-02-28', 'EXCEL')).toBe(358);
  });

  it('distingue US/NASD, europeu e dias corridos', () => {
    expect(days360('2001-02-28', '2002-02-28', 'US')).toBe(360);
    expect(days360('2001-02-28', '2002-02-28', 'EUROPEAN')).toBe(360);
    expect(days360('2001-02-28', '2002-02-28', 'ACTUAL')).toBe(365);
    expect(days360('2001-02-28', '2001-03-31', 'EUROPEAN')).toBe(32);
    expect(interval('2001-02-28', '2002-02-28', 'ACTUAL').text).toBe('1a 0m 5d');
    expect(interval('2001-02-28', '2002-02-28', 'EXCEL').text).toBe('0a 11m 28d');
  });
});

describe('soma de tempo', () => {
  it('soma, subtrai e normaliza como a calculadora', () => {
    const sum = parseTimeExpression('3a 5m 3d + 10a 0m 4d');
    expect(sum.ok && sum.days).toBe(4837);
    expect(formatDuration(4837)).toBe('13a 5m 7d');
    expect(formatDayCount(4837)).toBe('4.837 dias');

    const minus = parseTimeExpression('1a - 1d');
    expect(minus.ok && formatDuration(minus.days)).toBe('11m 29d');
    const negative = parseTimeExpression('2m − 1a');
    expect(negative.ok && negative.days).toBe(-300);
    expect(formatDuration(-300)).toBe('-10m 0d');
    expect(formatDayCount(-1)).toBe('-1 dia');

    const normalized = parseTimeExpression('45d + 13m');
    expect(normalized.ok && normalized.terms.map((t) => t.text)).toEqual(['1m 15d', '1a 1m 0d']);
    expect(normalized.ok && formatDuration(normalized.days)).toBe('1a 2m 15d');
  });

  it('aceita intervalos entre datas e recusa o que não entende', () => {
    const r = parseTimeExpression('01/03/1990 a 01/04/1990 + 01/01/2000 a 31/12/2000');
    expect(r.ok && r.days).toBe(390);
    expect(parseTimeExpression('3x').ok).toBe(false);
    expect(parseTimeExpression('1a +').ok).toBe(false);
    expect(parseTimeExpression('31/02/2000 a 01/03/2000').ok).toBe(false);
    expect(parseDateBR('29/02/2024')).toBe('2024-02-29');
  });
});

describe('conversor especial', () => {
  it('usa o fator com duas casas e trunca os dias', () => {
    expect(specialFactor('COMUM', 'ESPECIAL_25', 'M')).toBe(0.71);
    expect(specialFactor('ESPECIAL_25', 'COMUM', 'M')).toBe(1.4);
    expect(specialFactor('ESPECIAL_25', 'COMUM', 'F')).toBe(1.2);
    expect(specialFactor('ESPECIAL_15', 'COMUM', 'M')).toBe(2.33);
    expect(specialFactor('ESPECIAL_15', 'ESPECIAL_25', 'F')).toBe(1.67);
    expect(convertDays(360, 0.71)).toBe(255);
    expect(convertDays(11, 0.71)).toBe(7);
    expect(convertDays(10, 0.71)).toBe(7);
    expect(convertDays(15, 1.2)).toBe(18);
    expect(convertDays(3, 1.4)).toBe(4);
  });
});

describe('prescrição de parcelas sucessivas', () => {
  const base = { months: 60, firstDue: '2015-01-10', lastDue: '2023-05-10', filing: '2023-06-15' };

  it('corta cinco anos antes do ajuizamento', () => {
    const r = prescription(base);
    expect(r).toMatchObject({
      ok: true,
      status: 'PARTIAL',
      cutoff: '2018-06-15',
      prescribed: { start: '2015-01-10', end: '2018-06-14' },
      notPrescribed: { start: '2018-06-15', end: '2023-05-10' },
    });
    expect(r.ok && r.memory).toEqual([
      'Prazo prescricional: 60 meses. Ajuizamento: 15/06/2023.',
      'Período prescrito: 10/01/2015 a 14/06/2018.',
      'Período não prescrito: 15/06/2018 a 10/05/2023.',
      'Data de corte na dívida: 15/06/2018.',
    ]);
  });

  it('preserva as parcelas no marco interruptivo enquanto o prazo reiniciado não termina', () => {
    expect(prescription({ ...base, interruption: { date: '2020-01-10', effect: 'FULL' } })).toMatchObject({
      ok: true,
      status: 'NONE',
      cutoff: '2015-01-10',
    });
    // Pela metade (30 meses): terminou em 10/07/2022, antes do ajuizamento; vale o corte normal.
    expect(prescription({ ...base, interruption: { date: '2020-01-10', effect: 'HALF' } })).toMatchObject({
      ok: true,
      status: 'PARTIAL',
      cutoff: '2018-06-15',
    });
  });

  it('desconta a suspensão antes de aplicar o prazo', () => {
    const r = prescription({ ...base, suspension: { start: '2021-01-01' } });
    expect(r).toMatchObject({ ok: true, cutoff: '2016-01-01' });
    expect(r.ok && r.memory.at(-1)).toBe(
      'Suspensão: 01/01/2021 até o ajuizamento (15/06/2023), 895 dias, com efeito sobre a dívida.',
    );
  });

  it('valida as datas', () => {
    expect(prescription({ ...base, lastDue: '2024-12-10' })).toEqual({
      ok: false,
      error: 'A última parcela não pode ser posterior ao ajuizamento.',
    });
    expect(prescription({ ...base, filing: '2030-06-15', lastDue: '2016-01-10' })).toMatchObject({
      ok: true,
      status: 'TOTAL',
    });
  });
});
