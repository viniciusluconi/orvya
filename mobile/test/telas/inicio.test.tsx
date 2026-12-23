import { Stack } from 'expo-router';
import type { ComponentType } from 'react';
import { ActionSheetIOS } from 'react-native';
import { activity, MEMBERS, page, QUEUE, SUMMARY, TASK_LIST, TEAMS } from '../dados/inicio';
import { act, fireEvent, openScreen, person, Refusal, screen, server, testRouter, waitFor } from '../telas';
import { HomeScreen } from '@/features/inicio/HomeScreen';
import { addDaysIso, todayIso } from '@/lib/format';

const today = todayIso();
const month = today.slice(0, 7);

/** Sem financeiro nem assinatura: os blocos de outras áreas têm os próprios testes. */
const SIMPLE = person({ membership: { canAccessFinancial: false }, features: { odsign: false } });

const open = (
  answers: Record<string, unknown> = {},
  me = SIMPLE,
  layout: Record<string, ComponentType> = {},
) =>
  openScreen(
    '/inicio',
    { ...layout, inicio: HomeScreen },
    {
      'GET /workspace/summary': SUMMARY,
      'GET /workspace/calendar': { days: { [`${month}-10`]: 3 } },
      'GET /activities': page([activity('a1'), activity('a2', { status: 'DONE' })]),
      'GET /task-lists': [TASK_LIST],
      'GET /saved-views': [],
      'GET /lookups/members': MEMBERS,
      'GET /lookups/teams': TEAMS,
      ...answers,
    },
    {
      me,
      others: [
        'agenda',
        'processos/index',
        'assinaturas/index',
        'filas/[id]',
        'atividades/[id]/index',
        'atividades/nova',
        'busca',
        'notificacoes/index',
        'suporte',
        'prazos',
      ],
    },
  );

/** Títulos do próximo menu aberto; escolhe `label`, se houver. */
function menuItems(label?: string) {
  const shown: string[][] = [];
  jest.spyOn(ActionSheetIOS, 'showActionSheetWithOptions').mockImplementation((options, callback) => {
    shown.push(options.options);
    if (label) callback(options.options.indexOf(label));
  });
  return shown;
}

const requests = () => server.sent('GET /activities').map(({ query }) => Object.fromEntries(query));

afterEach(() => jest.restoreAllMocks());

test('mostra os números do dia, e cada um abre a lista que ele conta', async () => {
  await open();
  await fireEvent.press(await screen.findByLabelText('Hoje: 12'));
  expect(screen).toHavePathnameWithParams(`/agenda?visao=lista&de=${today}&ate=${today}`);
  expect(server.missing).toEqual([]);
});

test.each([
  ['Atrasados: 3', '/agenda?situacao=atrasadas'],
  ['Próximos 7 dias: 1.240', `/agenda?visao=lista&de=${addDaysIso(today, 1)}&ate=${addDaysIso(today, 7)}`],
])('%s abre a agenda filtrada', async (label, url) => {
  await open();
  await fireEvent.press(await screen.findByLabelText(label));
  expect(screen).toHavePathnameWithParams(url);
});

test.each([
  ['Andamentos hoje: 5', { status: 'ALL', lastMovement: { kind: 'LAST_MOVEMENT', from: today, to: today } }],
  [
    'Parados há 60 dias: 0',
    { status: 'ACTIVE', lastMovement: { kind: 'NO_MOVEMENT', from: addDaysIso(today, -60), to: today } },
  ],
])('%s abre os processos filtrados', async (label, filters) => {
  await open();
  await fireEvent.press(await screen.findByLabelText(label));
  expect(screen).toHavePathname('/processos');
  expect(screen).toHaveSearchParams({ filtros: JSON.stringify(filters) });
});

test('agrupa as atividades por situação, com as encerradas recolhidas', async () => {
  await open();
  expect(await screen.findByText('Atividades de hoje (1)')).toBeTruthy();
  expect(screen.getByText('Atividade a1')).toBeTruthy();
  expect(screen.queryByText('Atividade a2')).toBeNull();
  await fireEvent.press(screen.getByLabelText('Concluídas (1)'));
  expect(screen.getByText('Atividade a2')).toBeTruthy();
  expect(screen.queryByText(/Canceladas/)).toBeNull();
  await fireEvent.press(screen.getByLabelText('Atividades de hoje (1)'));
  expect(screen.queryByText('Atividade a1')).toBeNull();
  expect(requests()[0]).toEqual({ from: today, to: today, includeOverdue: 'true', limit: '50' });
});

test('continua a lista ao rolar, e a quantidade só fica exata no fim', async () => {
  await open({
    'GET /activities': ({ query }: { query: URLSearchParams }) =>
      query.get('cursor') ? page([activity('a3')], null, 3) : page([activity('a1'), activity('a2')], 'c2', 3),
  });
  expect(await screen.findByText('Atividades de hoje (2+)')).toBeTruthy();
  await act(() => screen.getByTestId('inicio').props.onEndReached());
  expect(await screen.findByText('Atividades de hoje (3)')).toBeTruthy();
  expect(requests()[1]).toMatchObject({ cursor: 'c2' });
});

test('as abas trocam o filtro da lista', async () => {
  await open({
    'GET /activities': ({ query }: { query: URLSearchParams }) =>
      query.get('unassigned') ? page([]) : page([activity('a1')]),
  });
  await screen.findByText('Atividade a1');
  await fireEvent.press(screen.getByLabelText('Meus'));
  await waitFor(() => expect(requests()[1]).toMatchObject({ mine: 'true', from: today }));
  await fireEvent.press(screen.getByLabelText('Sem responsável'));
  expect(await screen.findByText('Nenhuma atividade para hoje nem atrasada.')).toBeTruthy();
  expect(requests()[2]).toMatchObject({ unassigned: 'true' });
  await fireEvent.press(screen.getByText('Ver a agenda da semana'));
  expect(screen).toHavePathnameWithParams('/agenda?visao=semana');
});

test('uma visão salva de uma lista mostra só as tarefas dela', async () => {
  await open({
    'GET /saved-views': [
      {
        id: 'v1',
        name: 'Triagem',
        visibility: 'PERSONAL',
        teamName: null,
        config: { params: { list: 'q1', cols: 'x' } },
      },
    ],
    'GET /task-lists': [TASK_LIST, QUEUE],
    'GET /activities': ({ query }: { query: URLSearchParams }) =>
      page(query.get('taskListId') ? [activity('t1')] : []),
  });
  await fireEvent.press(await screen.findByLabelText(/^Triagem/));
  expect(await screen.findByText('Fila da triagem (1)')).toBeTruthy();
  expect(requests().at(-1)).toEqual({ types: 'TASK', taskListId: 'q1', limit: '50' });
});

test('o atalho da fila mostra o que está sem responsável e abre a fila', async () => {
  await open({
    'GET /task-lists': [
      TASK_LIST,
      QUEUE,
      { ...QUEUE, id: 'q2', name: 'Fila do cível', unassignedCount: 0, openCount: 4 },
    ],
  });
  expect(await screen.findByLabelText('Fila Fila do cível, 4 em aberto')).toBeTruthy();
  expect(screen.queryByText('Lista de tarefas')).toBeNull();
  await fireEvent.press(screen.getByLabelText('Fila Fila da triagem, 2 sem responsável'));
  expect(screen).toHavePathname('/filas/q1');
});

test('o calendário mostra os compromissos do dia e abre a semana dele', async () => {
  await open();
  const day = /, 10 de .+, 3 compromissos/;
  await screen.findByLabelText(day);
  await fireEvent.press(screen.getByLabelText('Próximo mês'));
  await waitFor(() => expect(server.sent('GET /workspace/calendar')).toHaveLength(2));
  await fireEvent.press(screen.getByLabelText('Mês anterior'));
  await fireEvent.press(screen.getByLabelText(day));
  expect(screen).toHavePathnameWithParams(`/agenda?visao=semana&dia=${month}-10`);
});

test('"Mostrar agenda completa" pede a semana, sem ficar no último atalho aberto', async () => {
  await open();
  await fireEvent.press(await screen.findByText('Mostrar agenda completa'));
  expect(screen).toHavePathnameWithParams('/agenda?visao=semana');
});

test('escritório sem nenhuma atividade convida a adicionar a primeira', async () => {
  const shown = menuItems('Prazo');
  await open({ 'GET /activities': page([]) });
  await fireEvent.press(await screen.findByText('Adicionar atividade'));
  expect(shown[0]).toEqual(['Tarefa', 'Evento', 'Prazo', 'Audiência', 'Cancelar']);
  expect(screen).toHavePathnameWithParams('/atividades/nova?tipo=DEADLINE');
});

test('um dia sem atividades não é o primeiro uso', async () => {
  await open({
    'GET /activities': ({ query }: { query: URLSearchParams }) =>
      query.get('from') ? page([]) : page([activity('antiga')], 'c', 40),
  });
  expect(await screen.findByText('Nenhuma atividade para hoje nem atrasada.')).toBeTruthy();
  expect(screen.queryByText('Comece adicionando suas atividades')).toBeNull();
});

test('o cabeçalho leva à busca e às notificações e oferece só o que o perfil pode adicionar', async () => {
  const shown = menuItems();
  await open(
    { 'GET /alerts/counts': { unread: 120 } },
    person({
      membership: { profile: 'COLLABORATOR', isAdmin: false, canAccessFinancial: false },
      features: { odsign: false },
      user: { nickname: 'Lia Prado' },
    }),
  );
  expect(await screen.findByText(/^(Bom dia|Boa tarde|Boa noite), Lia$/)).toBeTruthy();
  expect(await screen.findByLabelText('Notificações, 120 não lidas')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Adicionar'));
  expect(shown[0]).toEqual(['Processo', 'Atendimento', 'Tarefa', 'Evento', 'Contato', 'Cancelar']);
  await fireEvent.press(screen.getByLabelText('Pesquisar no escritório'));
  expect(screen).toHavePathname('/busca');
});

test('em escritório só para consulta avisa e não oferece adicionar', async () => {
  await open(
    { 'GET /activities': page([]) },
    person({
      tenant: { readOnly: true },
      membership: { canAccessFinancial: false },
      features: { odsign: false },
    }),
  );
  expect(await screen.findByText('Escritório em modo somente leitura')).toBeTruthy();
  expect(await screen.findByText('Comece adicionando suas atividades')).toBeTruthy();
  expect(screen.queryByText('Adicionar atividade')).toBeNull();
  expect(screen.queryByLabelText('Adicionar')).toBeNull();
});

test('sem financeiro e sem assinatura, os blocos não aparecem nem são consultados', async () => {
  await open();
  await screen.findByText('Atividade a1');
  expect(screen.queryByText('Assinatura digital')).toBeNull();
  expect(screen.queryByText('Financeiro')).toBeNull();
  expect(server.requests.filter(({ path }) => /^\/(financial|odsign)/.test(path))).toEqual([]);
});

test('a assinatura digital soma os concluídos de todas as páginas', async () => {
  const done = (completedAt: string) => ({ completedAt });
  await open(
    {
      'GET /odsign/envelopes/counts': { progress: 4 },
      'GET /odsign/envelopes': ({ query }: { query: URLSearchParams }) =>
        query.get('cursor')
          ? page([done(new Date().toISOString())])
          : page([done(new Date().toISOString()), done('2020-01-01T12:00:00.000Z')], '100'),
    },
    person({ membership: { canAccessFinancial: false } }),
  );
  expect(await screen.findByLabelText('Em curso: 4')).toBeTruthy();
  expect(await screen.findByLabelText('Concluídos hoje: 2')).toBeTruthy();
  expect(screen.getByLabelText('Concluídos na semana: 2')).toBeTruthy();
  expect(Object.fromEntries(server.sent('GET /odsign/envelopes')[1].query)).toEqual({
    folder: 'completed',
    period: '7d',
    limit: '100',
    cursor: '100',
  });
});

test('a falha dos números não esconde as atividades, e tentar de novo os busca', async () => {
  await open({ 'GET /workspace/summary': new Refusal(422) });
  expect(await screen.findByText('Atividade a1')).toBeTruthy();
  expect(await screen.findByText('Não foi possível carregar os dados.')).toBeTruthy();
  expect(screen.queryByText('Compromissos')).toBeNull();
  server.on({ 'GET /workspace/summary': SUMMARY });
  await fireEvent.press(screen.getByText('Tentar novamente'));
  expect(await screen.findByLabelText('Hoje: 12')).toBeTruthy();
});

test('a falha das atividades deixa os números e o calendário na tela', async () => {
  await open({ 'GET /activities': new Refusal(403, 'FORBIDDEN', 'Você não tem permissão para esta ação.') });
  expect(await screen.findByText('Você não tem permissão para esta ação.')).toBeTruthy();
  expect(await screen.findByLabelText('Hoje: 12')).toBeTruthy();
  expect(screen.getByText('Mostrar agenda completa')).toBeTruthy();
});

test('sem conexão ao atualizar, os últimos dados continuam na tela com um aviso', async () => {
  await open();
  await screen.findByText('Atividade a1');
  await screen.findByLabelText('Hoje: 12');
  server.offline = true;
  jest.useFakeTimers();
  try {
    await act(async () => {
      screen.getByTestId('inicio').props.refreshControl.props.onRefresh();
      await jest.advanceTimersByTimeAsync(10_000);
    });
  } finally {
    jest.useRealTimers();
  }
  expect(await screen.findByText('Sem conexão. Mostrando os últimos dados.')).toBeTruthy();
  expect(screen.getByLabelText('Hoje: 12')).toBeTruthy();
  expect(screen.getByText('Atividade a1')).toBeTruthy();
});

test('o play começa pela fila do cartão; sem nada nela, só avisa', async () => {
  await open({
    'GET /workspace/run': ({ query }: { query: URLSearchParams }) =>
      query.get('scope') === 'today'
        ? { items: [], total: 0 }
        : { items: [{ id: 'a1', type: 'TASK', title: 'Atividade a1' }], total: 1 },
  });
  await fireEvent.press(await screen.findByLabelText('Começar as atividades de hoje'));
  expect(await screen.findByText('Nada para percorrer agora.')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Começar as atividades atrasadas'));
  await waitFor(() => expect(screen).toHavePathnameWithParams('/prazos?escopo=atrasados'));
});

test('sem atrasados, o play deles não aparece', async () => {
  await open({
    'GET /workspace/summary': { ...SUMMARY, commitments: { ...SUMMARY.commitments, overdue: 0 } },
  });
  expect(await screen.findByLabelText('Atrasados: 0')).toBeTruthy();
  expect(screen.getByLabelText('Começar as atividades de hoje')).toBeTruthy();
  expect(screen.queryByLabelText('Começar as atividades atrasadas')).toBeNull();
});

test('ao voltar para o Início, só busca de novo o que tem mais de um minuto', async () => {
  await open({}, SIMPLE, { _layout: Stack as ComponentType });
  await screen.findByLabelText('Hoje: 12');
  await fireEvent.press(screen.getByLabelText('Pesquisar no escritório'));
  await act(() => testRouter.back());
  expect(server.sent('GET /workspace/summary')).toHaveLength(1);

  await fireEvent.press(screen.getByLabelText('Pesquisar no escritório'));
  const later = Date.now() + 61_000;
  jest.spyOn(Date, 'now').mockReturnValue(later);
  server.on({ 'GET /workspace/summary': { ...SUMMARY, commitments: { ...SUMMARY.commitments, today: 9 } } });
  await act(() => testRouter.back());
  expect(await screen.findByLabelText('Hoje: 9')).toBeTruthy();
  expect(requests()).toHaveLength(2);
});
