import { describe, expect, it } from 'vitest';
import { courtMovementText, detectCourtHearing } from './court-hearings';

describe('audiências nos andamentos dos tribunais', () => {
  it('combina o título com data, horário e modalidade presentes somente na descrição', () => {
    expect(
      detectCourtHearing(
        '<p><strong>AUDIÊNCIA AGENDADA</strong><br>Conciliação. Data: 18/12/2026 às 14h30.<br>Modalidade: videoconferência<br>Link: https://meet.example/sala<br>Sala: 3</p>',
      ),
    ).toMatchObject({
      event: 'SCHEDULED',
      title: 'Audiência de conciliação',
      date: '2026-12-18',
      time: '14:30',
      modality: 'VIRTUAL',
      meetingUrl: 'https://meet.example/sala',
    });
  });

  it('detecta o ato na descrição mesmo com título genérico', () => {
    expect(
      detectCourtHearing(
        '<p><strong>PROFERIDO DESPACHO</strong><br>Designo audiência de instrução para 5 de novembro de 2026 às 9 horas, presencial.<br>Fórum: Central<br>Local: Rua A, 100<br>Sala 12</p>',
      ),
    ).toMatchObject({
      event: 'SCHEDULED',
      title: 'Audiência de instrução e julgamento',
      date: '2026-11-05',
      time: '09:00',
      modality: 'PRESENCIAL',
      location: 'Rua A, 100',
    });
  });

  it.each(['14h30', '14:30', '14h30min', '14 horas e 30 minutos'])('extrai o horário %s', (time) => {
    expect(detectCourtHearing(`Audiência agendada para 18/12/2026 às ${time}`)?.time).toBe('14:30');
  });

  it('distingue a data antiga da nova em redesignações', () => {
    expect(
      detectCourtHearing(
        'Audiência redesignada de 10/11/2026 às 10h para 20/11/2026 às 15h30. Modalidade híbrida.',
      ),
    ).toMatchObject({
      event: 'RESCHEDULED',
      date: '2026-11-20',
      time: '15:30',
      previousDate: '2026-11-10',
      previousTime: '10:00',
      modality: 'HIBRIDO',
    });
    expect(
      detectCourtHearing(
        'Audiência anteriormente designada para 10/11/2026 às 10h, agora redesignada para 20/11/2026 às 15:30.',
      ),
    ).toMatchObject({ date: '2026-11-20', time: '15:30' });
  });

  it('preserva o horário anterior em uma redesignação no mesmo dia', () => {
    expect(
      detectCourtHearing('Redesignação de audiência de 18/12/2026 às 14h30 para 18/12/2026 às 16h.'),
    ).toMatchObject({
      event: 'RESCHEDULED',
      date: '2026-12-18',
      time: '16:00',
      previousDate: '2026-12-18',
      previousTime: '14:30',
    });
  });

  it('detecta cancelamento sem exigir uma nova data', () => {
    expect(detectCourtHearing('<p>AUDIÊNCIA CANCELADA</p><p>Retire-se de pauta.</p>')).toMatchObject({
      event: 'CANCELED',
      date: null,
      time: null,
    });
    expect(
      detectCourtHearing('Torno sem efeito a audiência de conciliação do dia 20/11/2026 às 10h.'),
    ).toMatchObject({ event: 'CANCELED', date: '2026-11-20', time: '10:00' });
  });

  it('aceita os nomes dos atos e títulos quebrados em linhas', () => {
    expect(detectCourtHearing('CANCELAMENTO DE AUDIÊNCIA')?.event).toBe('CANCELED');
    expect(detectCourtHearing('Redesignação de audiência para 18/12/2026 às 10h.')?.event).toBe(
      'RESCHEDULED',
    );
    expect(detectCourtHearing('AGENDAR AUDIÊNCIA\nConciliação em 18/12/2026 às 10h.')?.event).toBe(
      'SCHEDULED',
    );
    expect(detectCourtHearing('AUDIÊNCIA\nAGENDADA\n18/12/2026 às 10h.')).toMatchObject({
      event: 'SCHEDULED',
      date: '2026-12-18',
      time: '10:00',
    });
  });

  it('não trata a data do rodapé ou da publicação como data de audiência', () => {
    expect(
      detectCourtHearing('AUDIÊNCIA AGENDADA\nMovimentado por: Sistema em 02/11/2026 às 10h.'),
    ).toMatchObject({ date: null, time: null });
    expect(detectCourtHearing('AUDIÊNCIA AGENDADA\nData de publicação: 02/11/2026.')).toMatchObject({
      date: null,
      time: null,
    });
  });

  it('não inventa data nem horário e rejeita valores inválidos', () => {
    expect(detectCourtHearing('Audiência agendada. Aguardando definição de horário.')).toMatchObject({
      date: null,
      time: null,
    });
    expect(detectCourtHearing('Audiência designada para 31/02/2026 às 25:99.')).toMatchObject({
      date: null,
      time: null,
    });
    expect(detectCourtHearing('Audiência agendada para 18/12/2026.')).toMatchObject({
      date: '2026-12-18',
      time: null,
    });
  });

  it.each([
    'Audiência realizada em 10/11/2026 às 14h.',
    'Requer a redesignação da audiência para 18/12/2026 às 14h.',
    'Pedido de cancelamento de audiência.',
    'Audiência não foi cancelada.',
    'Prazo cancelado. Comparecer à audiência em 18/12/2026.',
    'Conclusos para decisão.',
  ])('evita sugestões sem confirmação do ato: %s', (text) => {
    expect(detectCourtHearing(text)).toBeNull();
  });

  it('decodifica os textos HTML e mantém as linhas de título e complemento', () => {
    expect(
      courtMovementText('<p><strong>AUDI&#202;NCIA</strong><br>Local: F&oacute;rum &amp; sala &#x32;</p>'),
    ).toBe('AUDIÊNCIA\nLocal: Fórum & sala 2');
    expect(detectCourtHearing('AUDI&#202;NCIA AGENDADA<br>Data: 2026-12-18 &#224;s 10:00')).toMatchObject({
      date: '2026-12-18',
      time: '10:00',
    });
  });
  describe('datas de registro e de eventos referidos', () => {
    const projudiLink =
      'EXPEDIÇÃO DE LINK AUDIENCIA<br>Referente ao evento (seq. 50) AUDIÊNCIA DE CONCILIAÇÃO DESIGNADA(03/11/2026 14:19:24). Identificador do Cumprimento: 0008';

    it('não sugere audiência a partir do carimbo do evento referido', () => {
      expect(detectCourtHearing(projudiLink)).toBeNull();
    });

    it.each([
      'LEITURA DE INTIMAÇÃO REALIZADA<br>Referente ao evento (seq. 50) AUDIÊNCIA DE CONCILIAÇÃO DESIGNADA (03/11/2026 14:19:24)',
      'CONFIRMADA A INTIMAÇÃO ELETRÔNICA<br>Referente à Mov. AUDIÊNCIA DE INSTRUÇÃO E JULGAMENTO DESIGNADA (03/11/2026 14:19)',
      'DECORRIDO PRAZO<br>Referente ao evento (seq. 51) AUDIÊNCIA DE CONCILIAÇÃO REDESIGNADA(04/11/2026 09:02:11)',
      'EXPEDIÇÃO DE INTIMAÇÃO<br>Referente ao evento seq. 12 AUDIÊNCIA CANCELADA(05/11/2026 08:00:00)',
    ])('ignora atos que só repetem outro andamento: %s', (html) => {
      expect(detectCourtHearing(html)).toBeNull();
    });

    it('aceita o evento referido quando ele traz explicitamente a data agendada', () => {
      expect(
        detectCourtHearing(
          'LEITURA DE INTIMAÇÃO REALIZADA<br>Referente ao evento (seq. 50) AUDIÊNCIA DE CONCILIAÇÃO DESIGNADA (Agendada para: 10 de dezembro de 2026 às 14:00, Modalidade: Videoconferência)(03/11/2026 14:19:24)',
        ),
      ).toMatchObject({
        event: 'SCHEDULED',
        date: '2026-12-10',
        time: '14:00',
        modality: 'VIRTUAL',
        rule: 'SCHEDULED/REFERENCIA',
      });
    });

    it('não usa o carimbo com segundos como data nem horário da audiência do próprio andamento', () => {
      expect(detectCourtHearing('AUDIÊNCIA DE CONCILIAÇÃO DESIGNADA(03/11/2026 14:19:24)')).toMatchObject({
        event: 'SCHEDULED',
        date: null,
        time: null,
        rule: 'SCHEDULED/SEM_DATA',
      });
    });

    it('mantém data com segundos quando o texto diz que é a data agendada', () => {
      expect(detectCourtHearing('Audiência de conciliação designada para 18/12/2026 14:00:00')).toMatchObject(
        { date: '2026-12-18', time: '14:00' },
      );
    });
  });

  describe('data agendada indicada pelo texto', () => {
    const projudi =
      'AUDIÊNCIA DE INSTRUÇÃO E JULGAMENTO DESIGNADA<br>(Agendada para: 03 de junho de 2025 às 16:30, em 4ª Vara Criminal de Cascavel, Modalidade: Presencial)';

    it('extrai data, horário e modalidade de "Agendada para"', () => {
      expect(detectCourtHearing(projudi)).toMatchObject({
        event: 'SCHEDULED',
        title: 'Audiência de instrução e julgamento',
        date: '2025-06-03',
        time: '16:30',
        modality: 'PRESENCIAL',
        rule: 'SCHEDULED/AGENDADA_PARA',
      });
      expect(detectCourtHearing(projudi)!.confidence).toBeGreaterThanOrEqual(0.85);
    });

    it.each([
      [
        'AUDIÊNCIA DE CONCILIAÇÃO DESIGNADA (Agendada para: 10/12/2026 às 09:00, Modalidade: Videoconferência)',
        '2026-12-10',
        '09:00',
      ],
      ['Audiência de conciliação designada para o dia 10/12/2026, às 9h.', '2026-12-10', '09:00'],
      [
        'Fica designada audiência de instrução para o dia 10 de dezembro de 2026, às 14h30.',
        '2026-12-10',
        '14:30',
      ],
      ['AUDIÊNCIA REDESIGNADA (Agendada para: 11/12/2026 às 15:00)', '2026-12-11', '15:00'],
      ['Audiência agendada.\nData: 12/12/2026\nHorário: 10:15', '2026-12-12', '10:15'],
    ])('%s', (html, date, time) => {
      expect(detectCourtHearing(html)).toMatchObject({ date, time });
    });

    it.each([
      'Audiência designada. Manifestem-se as partes até 10/11/2026.',
      'Audiência designada. Certidão expedida em 03/11/2026 às 14:00.',
      'AUDIÊNCIA DESIGNADA\nData da intimação: 03/11/2026',
      'Audiência designada. Prazo final: 10/11/2026 23:59:59',
      'Audiência de conciliação designada. Juntada em 03/11/2026.',
    ])('descarta datas de atos do processo: %s', (html) => {
      expect(detectCourtHearing(html)).toMatchObject({ date: null, time: null });
    });

    it('não lê horário solto quando não há data agendada', () => {
      expect(
        detectCourtHearing('Audiência designada. Processo 0001234-56.2026 juntado às 14:19:24.'),
      ).toMatchObject({ date: null, time: null });
    });
  });
});
