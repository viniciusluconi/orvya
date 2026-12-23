import type { MemberCtx } from '@orvya/shared';
import { movementClock, movementKind, movementWhen, parseMovement, toStoredClock } from './movements';
import { NO_FILTERS, filterLabels, parseFilters, parseView, periodOf, settlePeriod } from './filters';
import { offsetCursor } from './queries';
import {
  canEditMatterItem,
  courtError,
  elapsedSince,
  idleDays,
  isLate,
  monitorLook,
  partyGroups,
} from './rules';
import { ApiError } from '@/lib/errors';
import { setTimeZone } from '@/lib/format';
import { party } from '../../../test/dados/processos';

afterEach(() => setTimeZone('America/Sao_Paulo'));

describe('quem pode alterar um processo da lista', () => {
  const member = (profile: MemberCtx['profile'], teamIds: string[] = []): MemberCtx => ({
    userId: 'eu',
    profile,
    isAdmin: false,
    canAccessFinancial: false,
    canAccessHonoraries: false,
    teamIds,
  });
  const other = { createdById: 'outra', responsibleId: 'outra', responsibleTeamId: null };

  test.each([
    ['coordenador, qualquer um', member('COORDINATOR'), other, true],
    ['advogado, processo de outra pessoa', member('SUPERVISED_LAWYER'), other, false],
    ['advogado responsável', member('SUPERVISED_LAWYER'), { ...other, responsibleId: 'eu' }, true],
    ['advogado que cadastrou', member('AUTONOMOUS_LAWYER'), { ...other, createdById: 'eu' }, true],
    [
      'advogado da equipe responsável',
      member('SUPERVISED_LAWYER', ['t1']),
      { ...other, responsibleId: null, responsibleTeamId: 't1' },
      true,
    ],
    [
      'colaborador da equipe responsável',
      member('COLLABORATOR', ['t1']),
      { ...other, responsibleId: 'eu', responsibleTeamId: 't1' },
      false,
    ],
    ['colaborador que cadastrou', member('COLLABORATOR'), { ...other, createdById: 'eu' }, true],
  ])('%s', (_name, who, matter, expected) => {
    expect(canEditMatterItem(who, matter)).toBe(expected);
  });

  test('sem vínculo com o escritório, ninguém', () => {
    expect(canEditMatterItem(null, { ...other, createdById: 'eu' })).toBe(false);
  });
});

test('o vínculo com o tribunal tem um desenho e um texto por situação, sem falar em plano', () => {
  const look = (isMonitored: boolean, monitorStatus: Parameters<typeof monitorLook>[0]['monitorStatus']) =>
    monitorLook({ isMonitored, monitorStatus });
  expect(look(true, 'LINKED')).toMatchObject({
    icon: 'wifi',
    label: 'Vinculado ao tribunal (busca automática)',
  });
  expect(look(true, 'FAILED').icon).toBe('wifi-2');
  expect(look(false, null)).toMatchObject({ icon: 'wifi-slash', label: 'Não vinculado ao tribunal' });
  expect(look(false, 'PENDING').icon).toBe('wifi-slash');
  expect(look(true, 'PENDING').icon).toBe('wifi');
  expect(look(true, 'SUSPENDED').label).toBe(
    'Acompanhamento pausado: limite de processos acompanhados atingido',
  );
});

describe('datas', () => {
  test('os dias parados contam pelo dia do escritório, só em processo ativo', () => {
    const matter = { status: 'ACTIVE' as const, lastMovementAt: '2026-11-21T01:30:00.000Z' };
    // 21/11 à 1h30 em UTC ainda é dia 20 em São Paulo.
    expect(idleDays(matter, '2026-12-22')).toBe(32);
    expect(idleDays({ ...matter, status: 'CLOSED' }, '2026-12-22')).toBe(0);
    expect(idleDays({ ...matter, lastMovementAt: null }, '2026-12-22')).toBe(0);
  });

  test('andamento só com data conta pelo dia dele, em qualquer fuso', () => {
    // 21/11, sem horário: o servidor grava a meia-noite de Brasília, que em Rio Branco ainda é dia 20.
    const matter = { status: 'ACTIVE' as const, lastMovementAt: '2026-11-21T03:00:00.000Z' };
    setTimeZone('America/Rio_Branco');
    expect(idleDays(matter, '2026-12-22')).toBe(31);
  });

  test.each([
    ['2026-12-01', 'há menos de 1 mês'],
    ['2026-11-22', 'há 1 mês'],
    ['2026-02-25', 'há 9 meses'],
    ['2025-12-22', 'há 1 ano'],
    ['2024-10-10', 'há 2 anos e 2 meses'],
    ['2027-01-01', null],
  ])('distribuído em %s: %s', (from, expected) => {
    expect(elapsedSince(`${from}T00:00:00.000Z`, '2026-12-22')).toBe(expected);
  });

  test('só o que tem vencimento fica atrasado', () => {
    const activity = { startAt: null, dueDate: '2026-12-21T00:00:00.000Z' } as Parameters<typeof isLate>[0];
    expect(isLate(activity, '2026-12-22')).toBe(true);
    expect(isLate(activity, '2026-12-21')).toBe(false);
    expect(isLate({ ...activity, dueDate: null, startAt: '2026-12-01T12:00:00.000Z' }, '2026-12-22')).toBe(
      false,
    );
  });
});

test('as partes saem por qualificação: polo ativo, passivo e os demais', () => {
  const groups = partyGroups([
    party({ id: '1', roleName: 'Perito', pole: 'THIRD' }),
    party({ id: '2', roleName: 'Réu', pole: 'PASSIVE' }),
    // Registro antigo, sem o polo gravado: vale a qualificação.
    party({ id: '3', roleName: 'Autora', pole: null }),
    party({ id: '4', roleName: 'Réu', pole: 'PASSIVE' }),
    party({ id: '5', roleName: null, pole: null }),
  ]);
  expect(groups.map(({ role, parties }) => [role, parties.map(({ id }) => id)])).toEqual([
    ['Autora', ['3']],
    ['Réu', ['2', '4']],
    ['Perito', ['1']],
    ['Sem qualificação', ['5']],
  ]);
});

describe('andamento do tribunal', () => {
  test('separa o nome, o complemento e quem movimentou', () => {
    expect(
      parseMovement(
        '<p><strong>EXPEDIÇÃO DE INTIMAÇÃO</strong><br>Para advogados de Marina<br>Prazo: 15 dias<br>Movimentado por: JOANA DIAS</p>',
      ),
    ).toEqual({
      title: 'EXPEDIÇÃO DE INTIMAÇÃO',
      body: 'Para advogados de Marina\nPrazo: 15 dias',
      by: 'JOANA DIAS',
    });
  });

  test('negrito no meio do texto não vira nome', () => {
    expect(parseMovement('<p>Falei com <strong>o cartório</strong>.</p>')).toEqual({
      title: '',
      body: 'Falei com o cartório.',
      by: null,
    });
  });

  test.each([
    ['AUDIÊNCIA DE CONCILIAÇÃO DESIGNADA', 'Audiência'],
    ['Expedição de citação', 'Intimação'],
    ['DECORRIDO PRAZO DE BANCO AURORA', 'Prazo'],
    ['Sentença de procedência', 'Decisão'],
    ['Conclusos para despacho', undefined],
    ['Juntada de petição', undefined],
    ['', undefined],
  ])('%s: %s', (title, kind) => {
    expect(movementKind(title)?.label).toBe(kind);
  });

  test('data sem horário mostra só o dia, em qualquer fuso', () => {
    expect(movementWhen('2026-12-17T03:00:00.000Z')).toBe('17/12/2026');
    expect(movementWhen('2026-12-10T17:30:00.000Z')).toBe('10/12/2026 · 14:30');
    setTimeZone('America/Rio_Branco');
    expect(movementWhen('2026-12-17T03:00:00.000Z')).toBe('17/12/2026');
    expect(movementWhen('2026-12-10T17:30:00.000Z')).toBe('10/12/2026 · 12:30');
  });

  test('o formulário mostra o fuso da pessoa e devolve o mesmo momento no relógio do servidor', () => {
    setTimeZone('America/Rio_Branco');
    const opened = movementClock('2026-12-11T04:30:00.000Z');
    expect(opened).toEqual({ date: '2026-12-10', time: '23:30' });
    expect(toStoredClock(opened)).toEqual({ date: '2026-12-11', time: '01:30' });
    // Só com data, o dia não muda na ida nem na volta.
    const dateOnly = movementClock('2026-12-17T03:00:00.000Z');
    expect(dateOnly).toEqual({ date: '2026-12-17', time: null });
    expect(toStoredClock(dateOnly)).toEqual(dateOnly);
  });
});

test('falha no tribunal vira texto do app, sem o nome do sistema nem da conta', () => {
  const failure = (code: string) =>
    courtError(new ApiError(503, code, 'O Projudi recusou o CPF e a senha da conta.'));
  expect(failure('COURT_NOT_FOUND')).toBe('O tribunal não encontrou este documento.');
  expect(failure('COURT_NOT_SUPPORTED')).toBe(
    'Os documentos deste andamento não podem ser abertos pelo app.',
  );
  expect(failure('COURT_BUSY')).toBe(
    'O tribunal está limitando as consultas agora. Tente novamente em alguns minutos.',
  );
  expect(failure('COURT_CAPTCHA_REQUIRED')).toBe(
    'O tribunal não respondeu agora. Tente novamente em instantes.',
  );
  expect(failure('ENGINE_UNAVAILABLE')).toBe('O tribunal não respondeu agora. Tente novamente em instantes.');
  const unsupported = new ApiError(422, 'COURT_DOCUMENTS_UNSUPPORTED', 'Este andamento não tem documentos.');
  expect(courtError(unsupported)).toBe(unsupported);
});

describe('filtros no formato do web', () => {
  test('lê o JSON do endereço e completa o que faltar', () => {
    expect(
      parseFilters('{"status":"ALL","lastMovement":{"kind":"NO_MOVEMENT","from":"2026-11-22","to":null}}'),
    ).toEqual({
      ...NO_FILTERS,
      status: 'ALL',
      lastMovement: { kind: 'NO_MOVEMENT', from: '2026-11-22', to: null },
    });
  });

  test.each(['{"status":', '[]x', '{"status":"QUALQUER"}', '"texto"'])('%s abre sem filtros', (json) => {
    expect(parseFilters(json)).toEqual(NO_FILTERS);
  });

  test('uma visão traz também a pesquisa, o cliente e a ordem', () => {
    const view = parseView({ filters: '{"type":"CASE"}', q: ' aurora ', clientId: 'c9', sort: 'title:asc' });
    expect(view.filters).toEqual({ ...NO_FILTERS, type: 'CASE', q: 'aurora', clientIds: ['c9'] });
    expect(view.sort).toBe('title:asc');
    // "updatedAt" existe no web e o servidor ignora.
    expect(parseView({ sort: 'updatedAt:desc' }).sort).toBe('lastMovementAt:desc');
  });

  test('os atalhos de período contam até hoje, e um período sem datas só vale para "Sem movimento"', () => {
    expect(periodOf(30, '2026-12-22')).toEqual({ from: '2026-11-22', to: '2026-12-22' });
    const empty = { from: null, to: null };
    expect(
      settlePeriod({ ...NO_FILTERS, lastMovement: { kind: 'CREATED', ...empty } }).lastMovement,
    ).toBeNull();
    const never = { ...NO_FILTERS, lastMovement: { kind: 'NO_MOVEMENT' as const, ...empty } };
    expect(settlePeriod(never)).toBe(never);
  });

  test('cada filtro aplicado tem o texto do web e sabe se desfazer', () => {
    const names = {
      person: () => 'Carla Mendes',
      contact: () => 'Marina Prates',
      team: () => 'Cível',
      tag: () => 'Urgente',
    };
    const labels = filterLabels(
      {
        ...NO_FILTERS,
        status: 'CLOSED',
        lastMovement: { kind: 'LAST_MOVEMENT', from: '2026-12-01', to: null },
        responsibleIds: ['u1'],
        unassigned: true,
        clientIds: ['c1'],
        teamId: 't1',
        type: 'CASE',
        important: true,
        monitorStatus: ['FAILED'],
        instances: ['SECOND'],
        tagIds: ['e1', 'e2'],
      },
      names,
    );
    expect(labels.map(({ label }) => label)).toEqual([
      'Último andamento 01/12/2026 a …',
      'Sem responsável',
      'Responsável Carla Mendes',
      'Contato Marina Prates',
      'Equipe Cível',
      'Extrajudicial',
      'Importantes',
      'Com falha na atualização',
      'Etiqueta Urgente',
      'Etiqueta Urgente',
      'Grau 2º Grau',
    ]);
    expect(labels.find(({ key }) => key === 'tag-e1')?.without).toEqual({ tagIds: ['e2'] });
  });
});

test('a posição na lista usa o mesmo formato do cursor do servidor', () => {
  for (const offset of [0, 2, 30, 95, 1204])
    expect(offsetCursor(offset)).toBe(Buffer.from(JSON.stringify({ o: offset })).toString('base64url'));
});
