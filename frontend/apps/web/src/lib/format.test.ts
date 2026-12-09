import { afterEach, describe, expect, it } from 'vitest';
import {
  bytes,
  combineDateTime,
  date,
  hhmmToMinutes,
  isCivilDate,
  setTimeZone,
  splitDateTime,
} from './format';
afterEach(() => setTimeZone(null));
describe('datas civis, instantes e duração', () => {
  it.each(['America/Sao_Paulo', 'America/Manaus', 'Europe/Lisbon'])(
    'preserva o horário civil no roundtrip em %s',
    (zone) => {
      setTimeZone(zone);
      expect(splitDateTime(combineDateTime('2026-10-28', '23:30'))).toEqual({
        date: '2026-10-28',
        time: '23:30',
      });
      expect(date('2026-10-28T00:00:00.000Z')).toBe('28/10/2026');
    },
  );
  it('mostra o dia de um instante no fuso do usuário e o dia civil de uma data pura', () => {
    setTimeZone('America/Sao_Paulo');
    expect(date('2026-11-07T01:30:00.000Z')).toBe('06/11/2026');
    expect(date(new Date('2026-11-07T01:30:00.000Z'))).toBe('06/11/2026');
    expect(date('2026-11-07T15:00:00.000Z')).toBe('07/11/2026');
    expect(date('2026-11-07')).toBe('07/11/2026');
    expect(date(new Date('2026-11-07'))).toBe('07/11/2026');
    expect(date('inválida')).toBe('');
  });
  it('altera o horário do mesmo instante sem alterar data pura', () => {
    setTimeZone('America/Sao_Paulo');
    expect(splitDateTime('2026-10-29T02:30:00Z').time).toBe('23:30');
    setTimeZone('America/Manaus');
    expect(splitDateTime('2026-10-29T02:30:00Z').time).toBe('22:30');
  });
  it('rejeita datas impossíveis e minutos fora de faixa', () => {
    expect(isCivilDate('2026-02-31')).toBe(false);
    expect(isCivilDate('2024-02-29')).toBe(true);
    expect(hhmmToMinutes('00:99')).toBeNaN();
    expect(hhmmToMinutes('01:39')).toBe(99);
    expect(() => combineDateTime('31/02/2026', '09:00')).toThrow();
  });
});

describe('tamanho de arquivo', () => {
  it('usa vírgula decimal e não mostra ",0"', () => {
    expect(bytes(25 * 1024 ** 2)).toBe('25 MB');
    expect(bytes(2.5 * 1024 ** 2)).toBe('2,5 MB');
    expect(bytes(1.25 * 1024 ** 3)).toBe('1,3 GB');
    expect(bytes(1536)).toBe('2 KB');
  });
});
