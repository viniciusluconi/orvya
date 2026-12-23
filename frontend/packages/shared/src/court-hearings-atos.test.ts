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

  it.each<[string, object]>([
    [
      'Fica cancelada a audiência do dia 10/01/2027 às 9h e designada nova audiência para o dia 20/02/2027 às 14h',
      {
        event: 'RESCHEDULED',
        date: '2027-02-20',
        time: '14:00',
        previousDate: '2027-01-10',
        previousTime: '09:00',
      },
    ],
    [
      'Cancelo a audiência de 10/01/2027 às 9h. Designo nova audiência para o dia 20/02/2027 às 14h.',
      {
        event: 'RESCHEDULED',
        date: '2027-02-20',
        time: '14:00',
        previousDate: '2027-01-10',
        previousTime: '09:00',
      },
    ],
    [
      'AUDIÊNCIA CANCELADA\nNova data: 20/02/2027 às 14h',
      { event: 'RESCHEDULED', date: '2027-02-20', time: '14:00', previousDate: null },
    ],
    [
      'Audiência de conciliação cancelada em razão do acordo. Designada audiência de instrução para 15/03/2027 às 10h',
      {
        event: 'SCHEDULED',
        title: 'Audiência de instrução e julgamento',
        date: '2027-03-15',
        time: '10:00',
        previousDate: null,
      },
    ],
    [
      'Cancelo a audiência de conciliação. Designo audiência de instrução para o dia 15/03/2027',
      { event: 'SCHEDULED', title: 'Audiência de instrução e julgamento', date: '2027-03-15' },
    ],
    [
      'Audiência de conciliação cancelada. Audiência de instrução designada para 15/03/2027 às 10h, por videoconferência.',
      {
        event: 'SCHEDULED',
        title: 'Audiência de instrução e julgamento',
        date: '2027-03-15',
        modality: 'VIRTUAL',
      },
    ],
    [
      'Cancelo a audiência de conciliação do dia 10/01/2027 às 9h e designo nova para 20/02/2027 às 14h',
      {
        event: 'RESCHEDULED',
        title: 'Audiência de conciliação',
        date: '2027-02-20',
        previousDate: '2027-01-10',
      },
    ],
    [
      'Designo audiência de instrução para 15/03/2027 às 10h, cancelada a do dia 10/01/2027 às 9h.',
      {
        event: 'RESCHEDULED',
        date: '2027-03-15',
        time: '10:00',
        previousDate: '2027-01-10',
        previousTime: '09:00',
      },
    ],
    [
      'Designada audiência de instrução para 15/03/2027 às 10h. A audiência de conciliação do dia 10/01/2027 foi cancelada.',
      { event: 'SCHEDULED', title: 'Audiência de instrução e julgamento', date: '2027-03-15', time: '10:00' },
    ],
    [
      'Cancelo a audiência presencial do dia 10/01/2027 às 9h e designo audiência por videoconferência para 20/02/2027 às 14h.',
      { event: 'RESCHEDULED', date: '2027-02-20', modality: 'VIRTUAL' },
    ],
    [
      'Cancelo a audiência redesignada para 10/01/2027 às 9h e designo nova audiência para 20/02/2027 às 14h.',
      { event: 'RESCHEDULED', date: '2027-02-20', previousDate: '2027-01-10' },
    ],
    [
      'Cancelada a perícia e designada audiência de instrução para 20/02/2027 às 14h.',
      { event: 'SCHEDULED', date: '2027-02-20' },
    ],
  ])('separa a audiência nova da cancelada no mesmo andamento: %s', (text, expected) => {
    expect(detectCourtHearing(text)).toMatchObject(expected);
  });

  it.each<[string, object]>([
    [
      'Cancelo a audiência designada para 10/01/2027 às 9h.',
      { event: 'CANCELED', date: '2027-01-10', time: '09:00' },
    ],
    [
      'Fica cancelada a audiência de conciliação anteriormente designada para o dia 10/01/2027 às 9h.',
      { event: 'CANCELED', date: '2027-01-10', time: '09:00' },
    ],
    [
      'AUDIÊNCIA CANCELADA\nAudiência de conciliação designada para 10/01/2027 às 9h',
      { event: 'CANCELED', date: '2027-01-10', time: '09:00' },
    ],
    [
      'Audiência designada para 10/01/2027 às 9h. Audiência cancelada em 05/01/2027.',
      { event: 'CANCELED', date: '2027-01-10', time: '09:00' },
    ],
    [
      'Foi designada audiência para 10/01/2027 às 9h. A audiência foi cancelada.',
      { event: 'CANCELED', date: '2027-01-10', time: '09:00' },
    ],
    [
      'Cancelo a audiência de instrução do dia 10/01/2027 às 9h. Oportunamente será designada nova data para conciliação.',
      { event: 'CANCELED', title: 'Audiência de instrução e julgamento', date: '2027-01-10', time: '09:00' },
    ],
    [
      'Cancelada a audiência de conciliação redesignada para o dia 10/01/2027 às 9h.',
      { event: 'CANCELED', date: '2027-01-10', time: '09:00' },
    ],
    [
      'Cancelo a audiência de conciliação do dia 10/01/2027 às 9h, mantida a audiência de instrução designada para 20/02/2027 às 14h.',
      { event: 'CANCELED', date: '2027-01-10', time: '09:00' },
    ],
  ])('o andamento que só cancela continua um cancelamento: %s', (text, expected) => {
    expect(detectCourtHearing(text)).toMatchObject(expected);
  });

  it.each<[string, object]>([
    [
      'Audiência designada para 10/11/2026 às 10h redesignada para 20/11/2026.',
      {
        event: 'RESCHEDULED',
        date: '2026-11-20',
        time: null,
        previousDate: '2026-11-10',
        previousTime: '10:00',
      },
    ],
    [
      'Cancelada a audiência de 10/11/2026 às 10h e redesignada para 20/11/2026 às 15h.',
      {
        event: 'RESCHEDULED',
        date: '2026-11-20',
        time: '15:00',
        previousDate: '2026-11-10',
        previousTime: '10:00',
      },
    ],
  ])('a redesignação traz a data nova, não a que o texto relembra: %s', (text, expected) => {
    expect(detectCourtHearing(text)).toMatchObject(expected);
  });

  it.each<[string, object]>([
    [
      'A audiência de conciliação designada para 10/01/2027 às 9h foi cancelada por se tratar de matéria que exige instrução.',
      { event: 'CANCELED', title: 'Audiência de conciliação', date: '2027-01-10', time: '09:00' },
    ],
    [
      'A audiência de conciliação designada para 10/01/2027 às 9h foi cancelada. Aguarde-se a instrução do feito.',
      { event: 'CANCELED', title: 'Audiência de conciliação', date: '2027-01-10', time: '09:00' },
    ],
    [
      'A audiência de instrução designada para 10/01/2027 às 9h fica cancelada, ante a proposta de conciliação apresentada.',
      { event: 'CANCELED', title: 'Audiência de instrução e julgamento', date: '2027-01-10', time: '09:00' },
    ],
    [
      'A audiência designada para 10/01/2027 às 9h foi cancelada, conforme decisão do dia 05/01/2027.',
      { event: 'CANCELED', date: '2027-01-10', time: '09:00' },
    ],
    [
      'A nova audiência designada para 10/01/2027 às 9h foi cancelada.',
      { event: 'CANCELED', date: '2027-01-10', time: '09:00' },
    ],
    [
      'A audiência designada para 10/01/2027 às 9h, nos termos do art. 334 do CPC, foi cancelada.',
      { event: 'CANCELED', date: '2027-01-10', time: '09:00' },
    ],
    [
      'Cancelo a audiência designada para 10/01/2027 às 9h e a audiência designada para 20/02/2027 às 14h.',
      { event: 'CANCELED', date: '2027-01-10', time: '09:00' },
    ],
    [
      'Oportunamente será designada nova data. A audiência cancelada estava marcada para 10/01/2027 às 9h.',
      { event: 'CANCELED', date: '2027-01-10', time: '09:00' },
    ],
    [
      'Cancelada a audiência do dia 10/01/2027 às 9h, passando para o dia 20/02/2027 às 14h.',
      { event: 'CANCELED', date: '2027-01-10', time: '09:00' },
    ],
  ])('a audiência cancelada que o texto descreve não vira audiência nova: %s', (text, expected) => {
    expect(detectCourtHearing(text)).toMatchObject(expected);
  });

  it.each<[string, object]>([
    [
      'Cancelo a audiência designada para 10/01/2027 às 9h. Designo perícia médica para o dia 20/03/2027 às 10h.',
      { event: 'CANCELED', date: '2027-01-10', time: '09:00' },
    ],
    [
      'Cancelo a audiência do dia 10/01/2027 às 9h. Designo perícia médica para o dia 20/03/2027 às 10h.',
      { event: 'CANCELED', date: '2027-01-10', time: '09:00' },
    ],
    [
      'Cancelo a audiência do dia 10/01/2027 às 9h. Perícia designada para o dia 20/03/2027 às 10h.',
      { event: 'CANCELED', date: '2027-01-10', time: '09:00' },
    ],
    [
      'Cancelo a audiência do dia 10/01/2027 às 9h. Designo o dia 20/03/2027 às 10h para a perícia médica.',
      { event: 'CANCELED', date: '2027-01-10', time: '09:00' },
    ],
    [
      'Cancelo a audiência do dia 10/01/2027 às 9h. Designo leilão para o dia 20/03/2027 às 10h.',
      { event: 'CANCELED', date: '2027-01-10', time: '09:00' },
    ],
    [
      'Cancelo a audiência do dia 10/01/2027 às 9h. Designo hasta pública para o dia 20/03/2027.',
      { event: 'CANCELED', date: '2027-01-10', time: '09:00' },
    ],
    [
      'Cancelo a audiência do dia 10/01/2027 às 9h. Designo sessão de julgamento virtual para 20/03/2027.',
      { event: 'CANCELED', date: '2027-01-10', time: '09:00' },
    ],
    [
      'Cancelo a audiência do dia 10/01/2027 às 9h. Designo como perito o Dr. Fulano, com laudo para 20/03/2027.',
      { event: 'CANCELED', date: '2027-01-10', time: '09:00' },
    ],
    [
      'Cancelo a audiência do dia 10/01/2027 às 9h. Designo defensor dativo para a audiência do dia 20/03/2027 às 10h.',
      { event: 'CANCELED', date: '2027-01-10', time: '09:00' },
    ],
    [
      'AUDIÊNCIA CANCELADA. Designo perícia para o dia 20/03/2027 às 10h.',
      { event: 'CANCELED', date: null, time: null },
    ],
  ])('a data de outro ato não é a da audiência: %s', (text, expected) => {
    expect(detectCourtHearing(text)).toMatchObject(expected);
  });

  it.each<[string, object]>([
    [
      'A audiência designada para 10/01/2027 às 9h foi cancelada. Designo nova audiência para o dia 20/02/2027 às 14h.',
      {
        event: 'RESCHEDULED',
        date: '2027-02-20',
        time: '14:00',
        previousDate: '2027-01-10',
        previousTime: '09:00',
      },
    ],
    [
      'Audiência designada para o dia 10/01/2027, às 9h, fica cancelada. Nova data: 20/02/2027 às 14h.',
      {
        event: 'RESCHEDULED',
        date: '2027-02-20',
        time: '14:00',
        previousDate: '2027-01-10',
        previousTime: '09:00',
      },
    ],
    [
      'Foi designada audiência para 10/01/2027 às 9h. A audiência foi cancelada. Nova data: 20/02/2027 às 14h.',
      {
        event: 'RESCHEDULED',
        date: '2027-02-20',
        time: '14:00',
        previousDate: '2027-01-10',
        previousTime: '09:00',
      },
    ],
    [
      'Audiência de conciliação designada para 10/01/2027 às 9h foi cancelada. Audiência de instrução designada para 20/02/2027 às 14h.',
      {
        event: 'SCHEDULED',
        title: 'Audiência de instrução e julgamento',
        date: '2027-02-20',
        time: '14:00',
        previousDate: null,
      },
    ],
    [
      'Audiência de conciliação cancelada. A de instrução fica designada para 20/02/2027 às 14h.',
      { event: 'SCHEDULED', title: 'Audiência de instrução e julgamento', date: '2027-02-20' },
    ],
    [
      'Audiência designada para 20/02/2027 às 14h, cancelada a anterior.',
      { event: 'RESCHEDULED', date: '2027-02-20', previousDate: null },
    ],
    [
      'Cancelada a audiência do dia 10/01/2027 às 9h. Designada para o dia 20/02/2027 às 14h.',
      {
        event: 'RESCHEDULED',
        date: '2027-02-20',
        time: '14:00',
        previousDate: '2027-01-10',
        previousTime: '09:00',
      },
    ],
    [
      'Cancelada a audiência do dia 10/01/2027, às 9h, por motivo de saúde do juiz, e designada para o dia 20/02/2027, às 14h.',
      {
        event: 'RESCHEDULED',
        date: '2027-02-20',
        time: '14:00',
        previousDate: '2027-01-10',
        previousTime: '09:00',
      },
    ],
    [
      'Cancelada a audiência e designada para o dia 20/02/2027 às 14h.',
      { event: 'RESCHEDULED', date: '2027-02-20', time: '14:00', previousDate: null, previousTime: null },
    ],
    [
      'Cancelo a audiência do dia 10/01/2027 às 9h e a transfiro para o dia 20/02/2027 às 14h.',
      {
        event: 'RESCHEDULED',
        date: '2027-02-20',
        time: '14:00',
        previousDate: '2027-01-10',
        previousTime: '09:00',
      },
    ],
    [
      'Cancelo a audiência do dia 10/01/2027 às 9h. Redesigno para 20/02/2027 às 14h.',
      {
        event: 'RESCHEDULED',
        date: '2027-02-20',
        time: '14:00',
        previousDate: '2027-01-10',
        previousTime: '09:00',
      },
    ],
    [
      'Cancelo a audiência do dia 10/01/2027 às 9h. Designo, desde já, o dia 20/02/2027, às 14h.',
      {
        event: 'RESCHEDULED',
        date: '2027-02-20',
        time: '14:00',
        previousDate: '2027-01-10',
        previousTime: '09:00',
      },
    ],
    [
      'Cancelo a audiência do dia 10/01/2027 às 9h. Fica designado o dia 20/02/2027 às 14h para a realização da audiência.',
      {
        event: 'RESCHEDULED',
        date: '2027-02-20',
        time: '14:00',
        previousDate: '2027-01-10',
        previousTime: '09:00',
      },
    ],
    [
      'Cancelo a audiência do dia 10/01/2027 às 9h. Designo nova audiência para 20/02/2027 às 14h e perícia para 20/03/2027 às 10h.',
      {
        event: 'RESCHEDULED',
        date: '2027-02-20',
        time: '14:00',
        previousDate: '2027-01-10',
        previousTime: '09:00',
      },
    ],
  ])('acha a audiência nova depois da cancelada: %s', (text, expected) => {
    expect(detectCourtHearing(text)).toMatchObject(expected);
  });
});
