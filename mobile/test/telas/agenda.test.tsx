import { router, Tabs } from 'expo-router';
import { ActionSheetIOS } from 'react-native';
import { State, type Gesture } from 'react-native-gesture-handler';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';
import { storage } from '@/lib/storage';
import { AgendaScreen } from '@/features/atividades/agenda/AgendaScreen';
import type { Activity } from '@/features/atividades/types';
import { activity, event, freezeToday, LOOKUPS, MATTER, page } from '../dados/atividades';
import {
  act,
  fireEvent,
  openScreen,
  person,
  Refusal,
  screen,
  server,
  testRouter,
  waitFor,
  type ServerRequest,
} from '../telas';

const PREFERENCES = 'agenda:u-carla:t-silva';
const ITEMS = [
  activity({ id: 'velho', title: 'Agravo', dueDate: '2026-12-10', overdue: true }),
  activity(),
  event(),
  event({
    id: 'e2',
    title: 'Treinamento',
    startAt: '2026-12-23T12:00:00.000Z',
    endAt: null,
    dueDate: '2026-12-23',
  }),
];

/** Responde como o servidor: só o que está no período pedido. */
const inRange =
  (items: Activity[]) =>
  ({ query }: ServerRequest) => {
    const from = query.get('from');
    const to = query.get('to');
    return page(items.filter((item) => !from || (item.dueDate! >= from && item.dueDate! <= to!)));
  };

const open = (
  answers: Record<string, unknown> = {},
  { url = '/agenda', me }: { url?: string; me?: ReturnType<typeof person> } = {},
) =>
  openScreen(
    url,
    { agenda: AgendaScreen },
    { ...LOOKUPS, 'GET /activities': inRange(ITEMS), ...answers },
    { others: ['atividades/[id]', 'atividades/nova', 'inicio'], me },
  );

/** A agenda dentro das abas, para tocar na dela. */
const AgendaTab = () => (
  <Tabs>
    <Tabs.Screen name="agenda" options={{ title: 'Agenda' }} />
  </Tabs>
);
const button = (name: string | RegExp) => screen.findByRole('button', { name });
const tab = (name: string) => screen.findByRole('tab', { name });
/** Consultas do calendário, sem a que confere se o escritório tem atividades. */
const queries = () =>
  server
    .sent('GET /activities')
    .map(({ query }) => Object.fromEntries(query))
    .filter((query) => query.view === 'calendar');
const swipe = (gesture: string, translationX: number) =>
  act(async () =>
    fireGestureHandler<ReturnType<typeof Gesture.Pan>>(getByGestureTestId(gesture), [
      { state: State.BEGAN },
      { state: State.ACTIVE, translationX: translationX / 2 },
      { state: State.END, translationX },
    ]),
  );
function menuAnswers(label: string) {
  const shown: string[][] = [];
  jest.spyOn(ActionSheetIOS, 'showActionSheetWithOptions').mockImplementation((options, callback) => {
    shown.push(options.options);
    callback(options.options.indexOf(label));
  });
  return shown;
}

beforeEach(() => {
  freezeToday();
  storage.remove(PREFERENCES);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test('abre na semana de hoje, com o que não tem horário em cima e os horários na grade', async () => {
  await open();
  expect(await button('Prazo: Contestação, Marina Prates x Banco Lagoa Clara')).toBeTruthy();
  expect(await button('Evento: Reunião com cliente, 14:30 – 15:30')).toBeTruthy();
  expect(screen.getByText('20/12 – 26/12/2026')).toBeTruthy();
  expect(await button('terça-feira, 22 de dezembro, 2 atividades, hoje')).toBeSelected();
  expect(queries()).toEqual([{ view: 'calendar', from: '2026-12-20', to: '2026-12-26', status: 'OPEN' }]);
  expect(screen.queryByRole('button', { name: 'Hoje' })).toBeNull();
  expect(server.missing).toEqual([]);
});

test('escolhe outro dia, volta a hoje e abre a atividade', async () => {
  await open();
  await fireEvent.press(await button('quarta-feira, 23 de dezembro, 1 atividade'));
  await fireEvent.press(await button('Hoje'));
  expect(await button(/^Prazo: Contestação/)).toBeTruthy();
  await fireEvent.press(await button('quarta-feira, 23 de dezembro, 1 atividade'));
  await fireEvent.press(await button('Evento: Treinamento, 09:00'));
  expect(screen).toHavePathname('/atividades/e2');
});

test('o gesto lateral troca o dia na grade e a semana na faixa dos dias', async () => {
  await open();
  await button(/^Prazo: Contestação/);
  await swipe('day-swipe', -120);
  expect(await button('quarta-feira, 23 de dezembro, 1 atividade')).toBeSelected();
  await swipe('week-swipe', -120);
  expect(await screen.findByText('27/12 – 02/01/2027')).toBeTruthy();
  await waitFor(() => expect(queries().at(-1)).toMatchObject({ from: '2026-12-27', to: '2027-01-02' }));
});

test('o toque longo num horário vazio cria o evento naquela hora', async () => {
  const shown = menuAnswers('Novo evento às 14:15');
  await open();
  await button(/^Prazo: Contestação/);
  const grid = screen.getByTestId('day-grid');
  await fireEvent(grid, 'longPress', { nativeEvent: { locationY: 14 * 60 + 17 } });
  expect(shown).toEqual([['Novo evento às 14:15', 'Nova audiência às 14:15', 'Cancelar']]);
  expect(screen).toHavePathname('/atividades/nova');
  expect(testRouter.canGoBack()).toBe(true);
  expect(screen).toHaveSearchParams({ tipo: 'EVENT', data: '2026-12-22', hora: '14:15' });
});

test('o que não cabe no dia leva à lista só daquele dia', async () => {
  const many = Array.from({ length: 6 }, (_, index) =>
    activity({ id: `p${index}`, title: `Prazo ${index}` }),
  );
  await open({ 'GET /activities': inRange(many) });
  await fireEvent.press(await button('Ver mais 2 atividades'));
  expect(await screen.findByText('Hoje, 22 de dezembro de 2026')).toBeTruthy();
  expect(queries().at(-1)).toMatchObject({ from: '2026-12-22', to: '2026-12-22' });
  expect(await button(/^Prazo: Prazo 5/)).toBeTruthy();
  // Foi um atalho, e não a escolha da visão: a próxima abertura continua na semana.
  expect(storage.get(PREFERENCES)).toBeUndefined();
});

test('a lista abre em hoje, com as atrasadas do mês recolhidas e contadas', async () => {
  await open();
  await fireEvent.press(await tab('Lista'));
  expect(await screen.findByText('Atrasadas neste mês (1)')).toBeTruthy();
  expect(screen.queryByText('Agravo')).toBeNull();
  expect(screen.getByLabelText('Hoje, 22 Dez 2026, terça-feira')).toBeTruthy();
  expect(screen.getByLabelText('Amanhã, 23 Dez 2026, quarta-feira')).toBeTruthy();
  expect(screen.getByText('Evento · 14:30 – 15:30')).toBeTruthy();
  expect(queries().at(-1)).toMatchObject({ from: '2026-12-01', to: '2026-12-31' });
  await fireEvent.press(await button('Atrasadas neste mês (1)'));
  expect(await screen.findByText('10/12/2026')).toBeTruthy();
});

test('sem nada de hoje em diante, os dias anteriores do mês já aparecem abertos', async () => {
  await open({ 'GET /activities': inRange([ITEMS[0]]) }, { url: '/agenda?visao=lista' });
  expect(await button('Atrasadas neste mês (1)')).toBeExpanded();
  expect(await button(/^Prazo: Agravo/)).toBeTruthy();
  await fireEvent.press(await button('Atrasadas neste mês (1)'));
  expect(screen.queryByText('Agravo')).toBeNull();
});

test('"Ir para a data" abre a lista no dia escolhido de outro mês', async () => {
  const items = [
    activity({ id: 'j5', title: 'Memoriais', dueDate: '2027-01-05' }),
    activity({ id: 'j20', title: 'Impugnação', dueDate: '2027-01-20' }),
  ];
  await open({ 'GET /activities': inRange([...ITEMS, ...items]) }, { url: '/agenda?visao=lista' });
  await fireEvent.press(await button(/^Dezembro de 2026/));
  await fireEvent.press(await button('Próximo mês'));
  await fireEvent.press(await screen.findByTestId('day-2027-01-15'));
  expect(await button('Dias anteriores (1)')).toBeCollapsed();
  expect(await button(/^Prazo: Impugnação/)).toBeTruthy();
  expect(screen.queryByText('Memoriais')).toBeNull();
  // Pelas setas o mês aparece inteiro, do primeiro dia.
  await fireEvent.press(await button('Anterior'));
  await fireEvent.press(await button('Próximo'));
  expect(await button(/^Prazo: Memoriais/)).toBeTruthy();
});

test('o mês marca os dias e mostra embaixo a lista do dia escolhido', async () => {
  await open();
  await fireEvent.press(await tab('Mês'));
  expect(await button('terça-feira, 22 de dezembro, 2 atividades, hoje')).toBeSelected();
  expect(await button(/^Prazo: Contestação/)).toBeTruthy();
  await fireEvent.press(await button('quarta-feira, 23 de dezembro, 1 atividade'));
  expect(await button(/^Evento: Treinamento/)).toBeTruthy();
  // Dia do mês vizinho: fica escolhido o dia tocado, e não o primeiro do mês.
  await fireEvent.press(await button('sábado, 2 de janeiro'));
  expect(await screen.findByText('Janeiro de 2027')).toBeTruthy();
  expect(await button('sábado, 2 de janeiro')).toBeSelected();
  expect(await screen.findByText('Nenhuma atividade encontrada')).toBeTruthy();
});

test('guarda a visão e os filtros por pessoa e escritório', async () => {
  await open();
  await fireEvent.press(await tab('Mês'));
  await fireEvent.press(await button('Remover Situação: A concluir'));
  await waitFor(() => expect(queries().at(-1)).not.toHaveProperty('status'));
  expect(storage.get(PREFERENCES)).toMatchObject({ view: 'mes', filters: { status: 'ALL' } });
});

test('volta na visão e nos filtros da última vez', async () => {
  storage.set(PREFERENCES, {
    view: 'mes',
    filters: { people: ['u-carla'], roles: ['RESPONSIBLE'], types: ['DEADLINE'], status: 'DONE' },
  });
  await open();
  expect(await screen.findByText('Dezembro de 2026')).toBeTruthy();
  expect(screen.getByText('Pessoas: minhas atribuições')).toBeTruthy();
  expect(screen.getByText('Exibir: Prazos')).toBeTruthy();
  expect(screen.getByText('Situação: Concluídas')).toBeTruthy();
  expect(queries()[0]).toMatchObject({
    status: 'DONE',
    types: 'DEADLINE',
    people: 'u-carla',
    roles: 'RESPONSIBLE',
  });
});

test('filtra por pessoa, atribuição, tipo e situação, só depois de aplicar', async () => {
  await open();
  await button(/^Prazo: Contestação/);
  await fireEvent.press(await button('Filtrar'));
  // Sem pessoa escolhida a atribuição não muda nada, e não aparece.
  expect(screen.queryByText('Atribuição')).toBeNull();
  await fireEvent.press(await button('Só eu'));
  await fireEvent.press(await screen.findByRole('checkbox', { name: 'Quem criou' }));
  await fireEvent.press(await screen.findByRole('checkbox', { name: 'Tarefas' }));
  await fireEvent.press(await screen.findByRole('radio', { name: 'Todas' }));
  expect(queries()).toHaveLength(1);
  await fireEvent.press(await button('Aplicar'));
  await waitFor(() => expect(queries()).toHaveLength(2));
  expect(queries()[1]).toEqual({
    view: 'calendar',
    from: '2026-12-20',
    to: '2026-12-26',
    types: 'EVENT,DEADLINE,HEARING',
    people: 'u-carla',
    roles: 'RESPONSIBLE,PARTICIPANT',
  });
  expect(await screen.findByText('Exibir: Eventos, Prazos, Audiências')).toBeTruthy();
  await fireEvent.press(await button('Remover Pessoas: minhas atribuições'));
  await waitFor(() => expect(queries().at(-1)).not.toHaveProperty('people'));
});

test('o atalho das atrasadas mostra todas, de qualquer data, e sai pelo filtro', async () => {
  await open({}, { url: '/agenda?situacao=atrasadas' });
  expect(await screen.findByText('Atividades atrasadas (4)')).toBeTruthy();
  expect(queries()).toEqual([{ view: 'calendar', status: 'OVERDUE' }]);
  expect(await button('Próximo')).toBeDisabled();
  // O pedido já foi atendido: o endereço fica limpo para o mesmo atalho valer de novo.
  await waitFor(() => expect(screen).toHaveSearchParams({}));
  await fireEvent.press(await button('Remover Situação: Atrasadas'));
  expect(await screen.findByText('Dezembro de 2026')).toBeTruthy();
});

describe('com filtros guardados, os atalhos mostram tudo o que o número contou', () => {
  const OWN = {
    view: 'semana',
    filters: { people: ['u-carla'], roles: ['RESPONSIBLE'], types: ['DEADLINE'], status: 'DONE' },
  };
  beforeEach(() => storage.set(PREFERENCES, OWN));

  test('e, ao sair do atalho, os filtros da pessoa voltam', async () => {
    await open({}, { url: '/agenda?situacao=atrasadas' });
    expect(await screen.findByText('Atividades atrasadas (4)')).toBeTruthy();
    expect(queries()).toEqual([{ view: 'calendar', status: 'OVERDUE' }]);
    await act(async () => router.navigate('/agenda?visao=lista&de=2026-12-22&ate=2026-12-22'));
    await waitFor(() => expect(queries()).toHaveLength(2));
    expect(queries()[1]).toEqual({
      view: 'calendar',
      from: '2026-12-22',
      to: '2026-12-22',
      status: 'OPEN',
    });
    expect(screen.queryByText('Pessoas: minhas atribuições')).toBeNull();
    await fireEvent.press(await button('Hoje'));
    expect(await screen.findByText('Pessoas: minhas atribuições')).toBeTruthy();
    expect(queries().at(-1)).toMatchObject({ people: 'u-carla', types: 'DEADLINE', status: 'DONE' });
    expect(storage.get(PREFERENCES)).toEqual(OWN);
  });

  test('e o que se filtra dentro do atalho não vira preferência', async () => {
    await open({}, { url: '/agenda?visao=lista&de=2026-12-22&ate=2026-12-28' });
    await fireEvent.press(await button('Remover Situação: A concluir'));
    await waitFor(() => expect(queries().at(-1)).not.toHaveProperty('status'));
    expect(storage.get(PREFERENCES)).toEqual(OWN);
    await fireEvent.press(await tab('Mês'));
    expect(await screen.findByText('Situação: Concluídas')).toBeTruthy();
    expect(storage.get(PREFERENCES)).toEqual({ ...OWN, view: 'mes' });
  });

  test('e tocar na aba volta à agenda da pessoa', async () => {
    await openScreen(
      '/agenda?situacao=atrasadas',
      { _layout: AgendaTab, agenda: AgendaScreen },
      { ...LOOKUPS, 'GET /activities': inRange(ITEMS) },
    );
    expect(await screen.findByText('Atividades atrasadas (4)')).toBeTruthy();
    await fireEvent.press((await screen.findAllByText('Agenda')).at(-1)!);
    expect(await screen.findByText('20/12 – 26/12/2026')).toBeTruthy();
    expect(screen.getByText('Pessoas: minhas atribuições')).toBeTruthy();
  });
});

test('"Adicionar" usa o dia à vista e só os tipos que o perfil cria', async () => {
  const shown = menuAnswers('Tarefa');
  await open({}, { me: person({ membership: { profile: 'COLLABORATOR', isAdmin: false } as never }) });
  await fireEvent.press(await button('quarta-feira, 23 de dezembro, 1 atividade'));
  await fireEvent.press(await button('Adicionar atividade'));
  expect(shown).toEqual([['Tarefa', 'Evento', 'Cancelar']]);
  expect(screen).toHaveSearchParams({ tipo: 'TASK', data: '2026-12-23' });
});

test('em escritório só para consulta não há como adicionar', async () => {
  const shown = menuAnswers('Cancelar');
  await open({}, { me: person({ tenant: { readOnly: true } }) });
  await button(/^Prazo: Contestação/);
  expect(screen.queryByRole('button', { name: 'Adicionar atividade' })).toBeNull();
  await fireEvent(screen.getByTestId('day-grid'), 'longPress', { nativeEvent: { locationY: 600 } });
  expect(shown).toEqual([]);
});

test('escritório sem nenhuma atividade vê a apresentação, que sai com a primeira', async () => {
  const items: Activity[] = [];
  await open({ 'GET /activities': (request: ServerRequest) => inRange(items)(request) });
  expect(await screen.findByText('Gerencie todas as atividades do seu escritório')).toBeTruthy();
  expect(screen.queryByRole('tab', { name: 'Semana' })).toBeNull();
  items.push(activity());
  const { refreshControl } = screen.getByTestId('agenda-vazia').props;
  await act(async () => refreshControl.props.onRefresh());
  expect(await button(/^Prazo: Contestação/)).toBeTruthy();
});

test('lista vazia com filtros sugere conferi-los', async () => {
  await open({
    'GET /activities': ({ query }: ServerRequest) =>
      query.get('view') === 'calendar' ? page([]) : page([activity()]),
  });
  await fireEvent.press(await tab('Lista'));
  expect(await screen.findByText('Nenhuma atividade encontrada')).toBeTruthy();
  expect(screen.getByText('Verifique os filtros selecionados.')).toBeTruthy();
});

test('sem conexão explica e tenta de novo', async () => {
  await open({ 'GET /activities': new Refusal(503, 'SERVICE_UNAVAILABLE', 'x') });
  expect(
    await screen.findByText(
      'O servidor está indisponível no momento. Tente novamente em instantes.',
      {},
      { timeout: 12_000 },
    ),
  ).toBeTruthy();
  server.on({ 'GET /activities': inRange(ITEMS) });
  await fireEvent.press(await button('Tentar novamente'));
  expect(await button(/^Prazo: Contestação/)).toBeTruthy();
}, 15_000);

test('avisa quando o período tem mais atividades do que o servidor traz', async () => {
  await open({ 'GET /activities': page([activity({ matter: MATTER })], { total: 3500, truncated: true }) });
  expect(
    await screen.findByText(
      'Exibindo 1 de 3.500 atividades. Reduza o período ou aplique filtros para consultar as demais.',
    ),
  ).toBeTruthy();
});
