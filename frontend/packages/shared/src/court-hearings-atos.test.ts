import { describe, expect, it } from 'vitest';
import { detectCourtHearing } from './court-hearings';

/** Os mesmos textos de backend/tests/Feature/F1AudienciasDetectadasTest.php. */
describe('audiências nos andamentos: horários, datas e atos', () => {
  it.each<[string, object]>([
    [
      'Audiência de conciliação designada para 18/12/2026, das 14h às 15h, por videoconferência',
      { date: '2026-12-18', time: '14:00' },
    ],
    ['Audiência designada para 18/12/2026, das 14:00 às 14:30', { time: '14:00' }],
    ['Audiência designada para 18/12/2026, no horário de 9h às 10h', { time: '09:00' }],
    ['Audiência designada para 18/12/2026, no período das 13h30 às 14h', { time: '13:30' }],
    ['Audiência designada para 18/12/2026, de 14:00 a 14:30', { time: '14:00' }],
    ['Audiência designada para 18/12/2026, entre 14h e 15h', { time: '14:00' }],
    ['Audiência designada para 18/12/2026, entre as 14 horas e as 15 horas', { time: '14:00' }],
    ['Audiência designada para 18/12/2026, das 14 às 15h', { time: '14:00' }],
    ['Audiência designada para 18/12/2026, 14 às 15h', { time: '14:00' }],
    ['Audiência designada para 18/12/2026, das 14 horas e 30 minutos às 15 horas', { time: '14:30' }],
    [
      'Audiência de conciliação designada, em 18/12/2026, das 14h às 15h',
      { date: '2026-12-18', time: '14:00' },
    ],
    ['Audiência designada para 18/12/2026, com duração de 1h, às 14h', { time: '14:00' }],
    ['Audiência designada para 18/12/2026, com início às 14h e término às 15h', { time: '14:00' }],
    ['Audiência designada para 18/12/2026 14:00 às 14:30', { time: '14:00' }],
    ['Audiência designada para 18/12/2026 às 14h30 horas', { time: '14:30' }],
    [
      'Audiência redesignada de 10/11/2026, das 10h às 11h, para 20/11/2026, das 15h às 16h',
      { date: '2026-11-20', time: '15:00', previousDate: '2026-11-10', previousTime: '10:00' },
    ],
  ])('o horário de um intervalo é o do início: %s', (text, expected) => {
    expect(detectCourtHearing(text)).toMatchObject(expected);
  });

  it.each<[string, object]>([
    [
      'Audiência de instrução designada para 1º de fevereiro de 2027 às 14h',
      { date: '2027-02-01', time: '14:00' },
    ],
    ['Audiência designada para 1º/02/2027 às 14h', { date: '2027-02-01' }],
    ['Audiência designada para 1o de fevereiro de 2027 às 14h', { date: '2027-02-01' }],
    ['Audiência designada para 1.º de fevereiro de 2027 às 14h', { date: '2027-02-01' }],
    [
      'Audiência designada para 1&ordm; de fevereiro de 2027 &agrave;s 14h',
      { date: '2027-02-01', time: '14:00' },
    ],
    ['Audiência designada para 1° de fevereiro de 2027 às 14h', { date: '2027-02-01' }],
  ])('lê a data no primeiro dia do mês: %s', (text, expected) => {
    expect(detectCourtHearing(text)).toMatchObject(expected);
  });

  it.each<[string, object]>([
    ['Ciência da audiência agendada para 18/12/2026', { date: '2026-12-18' }],
    ['Mandado de intimação da audiência marcada para o dia 18/12/2026.', { date: '2026-12-18' }],
    [
      'Intimação para audiência designada para 18/12/2026, sexta-feira, às 14h',
      { date: '2026-12-18', time: '14:00' },
    ],
  ])('a data anunciada para a audiência vale mesmo em ciência ou intimação: %s', (text, expected) => {
    expect(detectCourtHearing(text)).toMatchObject(expected);
  });

  it.each([
    'AUDIÊNCIA DESIGNADA\nData da intimação: 03/11/2026',
    'Audiência designada. Prazo transferido para 10/01/2027.',
  ])('descarta a data da própria intimação ou do prazo: %s', (text) => {
    expect(detectCourtHearing(text)?.date).toBeNull();
  });

  it.each<[string, object]>([
    [
      'Deixo de designar audiência de conciliação. Designo audiência de instrução e julgamento para o dia 10/02/2027, às 14h.',
      { event: 'SCHEDULED', title: 'Audiência de instrução e julgamento', date: '2027-02-10', time: '14:00' },
    ],
    [
      'Deixo de designar audiência de conciliação e designo audiência de instrução para o dia 10/02/2027, às 14h.',
      { event: 'SCHEDULED', title: 'Audiência de instrução e julgamento', date: '2027-02-10' },
    ],
    [
      'Deixo de designar a audiência do art. 334 do CPC. Designo audiência de instrução para 10/02/2027.',
      { event: 'SCHEDULED', date: '2027-02-10' },
    ],
    [
      'Audiência designada para 18/12/2026 às 14h. Não será redesignada.',
      { event: 'SCHEDULED', date: '2026-12-18', time: '14:00' },
    ],
    [
      'Audiência designada para 18/12/2026 às 14h. A audiência não será cancelada em caso de ausência.',
      { event: 'SCHEDULED', date: '2026-12-18', time: '14:00' },
    ],
    [
      'Audiência designada para 18/12/2026 às 14h, sob pena de cancelamento.',
      { event: 'SCHEDULED', date: '2026-12-18' },
    ],
  ])('a frase negativa não esconde a audiência designada: %s', (text, expected) => {
    expect(detectCourtHearing(text)).toMatchObject(expected);
  });

  it.each([
    'Audiência não foi cancelada.',
    'Deixo de designar audiência para 10/02/2027 às 14h.',
    'A audiência não será cancelada em caso de ausência.',
    'Não designada audiência de conciliação para 10.02.2027 às 14h.',
  ])('a negativa sozinha não vira sugestão: %s', (text) => {
    expect(detectCourtHearing(text)).toBeNull();
  });
});
