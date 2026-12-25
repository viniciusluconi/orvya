import { router, Tabs } from 'expo-router';
import { Alert, ScrollView } from 'react-native';
import { State, type Gesture } from 'react-native-gesture-handler';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';
import { storage } from '@/lib/storage';
import { AgendaScreen } from '@/features/atividades/agenda/AgendaScreen';
import type { Activity } from '@/features/atividades/types';
import { activity, event, freezeToday, LISTS, LOOKUPS, MATTER, page } from '../dados/atividades';
import { chooseFromMenus, openedMenus } from '../menu';
import {
  act,
  fireEvent,
  onTablet,
  openScreen,
  person,
  Refusal,
  screen,
  server,
  testRouter,
  waitFor,
  within,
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

/** Responde como o servidor: só o que está no período pedido ou, nas atrasadas, o que venceu em qualquer data. */
const inRange =
  (items: Activity[]) =>
  ({ query }: ServerRequest) => {
    const from = query.get('from');
    const to = query.get('to');
    if (query.get('status') === 'OVERDUE') return page(items.filter((item) => item.overdue));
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
    { others: ['atividades/[id]', 'atividades/nova', 'filas/[id]', 'prazos'], me },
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
const calendar = () =>
  server
    .sent('GET /activities')
    .map(({ query }) => Object.fromEntries(query))
    .filter((query) => query.view === 'calendar');
/** As do período à vista, sem a das atrasadas, que a lista do mês atual traz de qualquer data. */
const queries = () => calendar().filter(({ status }) => status !== 'OVERDUE');
const swipe = (gesture: string, translationX: number) =>
  act(async () =>
    fireGestureHandler<ReturnType<typeof Gesture.Pan>>(getByGestureTestId(gesture), [
      { state: State.BEGAN },
      { state: State.ACTIVE, translationX: translationX / 2 },
      { state: State.END, translationX },
    ]),
  );
/** A tela abre em lista; estes testes são da semana. */
async function openWeek(...how: Parameters<typeof open>) {
  await open(...how);
  await fireEvent.press(await tab('Semana'));
}

beforeEach(() => {
  freezeToday();
  storage.remove(PREFERENCES);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test('a semana abre em hoje, com o que não tem horário em cima e os horários na grade', async () => {
  await openWeek();
  expect(await button('Prazo: Contestação, Marina Prates x Banco Lagoa Clara')).toBeTruthy();
  expect(await button('Evento: Reunião com cliente, 14:30 – 15:30')).toBeTruthy();
  expect(screen.getByText('20/12 – 26/12/2026')).toBeTruthy();
  expect(await button('terça-feira, 22 de dezembro, 2 atividades, hoje')).toBeSelected();
  expect(queries().at(-1)).toEqual({
    view: 'calendar',
    from: '2026-12-20',
    to: '2026-12-26',
    status: 'OPEN',
  });
  expect(screen.queryByRole('button', { name: 'Hoje' })).toBeNull();
  expect(server.missing).toEqual([]);
});

test('escolhe outro dia, volta a hoje e abre a atividade', async () => {
  await openWeek();
  await fireEvent.press(await button('quarta-feira, 23 de dezembro, 1 atividade'));
  await fireEvent.press(await button('Hoje'));
  expect(await button(/^Prazo: Contestação/)).toBeTruthy();
  await fireEvent.press(await button('quarta-feira, 23 de dezembro, 1 atividade'));
  await fireEvent.press(await button('Evento: Treinamento, 09:00'));
  expect(screen).toHavePathname('/atividades/e2');
});

test('o gesto lateral troca o dia na grade e a semana na faixa dos dias', async () => {
  await openWeek();
  await button(/^Prazo: Contestação/);
  await swipe('day-swipe', -120);
  expect(await button('quarta-feira, 23 de dezembro, 1 atividade')).toBeSelected();
  await swipe('week-swipe', -120);
  expect(await screen.findByText('27/12 – 02/01/2027')).toBeTruthy();
  await waitFor(() => expect(queries().at(-1)).toMatchObject({ from: '2026-12-27', to: '2027-01-02' }));
});

test('o toque longo num horário vazio cria o evento naquela hora', async () => {
  const offered: unknown[][] = [];
  jest.spyOn(Alert, 'alert').mockImplementation((title, _message, buttons = []) => {
    offered.push([title, ...buttons.map(({ text }) => text)]);
    buttons.find(({ text }) => text === 'Evento')?.onPress?.();
  });
  await openWeek();
  await button(/^Prazo: Contestação/);
  const grid = screen.getByTestId('day-grid');
  await fireEvent(grid, 'longPress', { nativeEvent: { locationY: 14 * 60 + 17 } });
  expect(offered).toEqual([['Adicionar às 14:15', 'Evento', 'Audiência', 'Cancelar']]);
  expect(screen).toHavePathname('/atividades/nova');
  expect(testRouter.canGoBack()).toBe(true);
  expect(screen).toHaveSearchParams({ tipo: 'EVENT', data: '2026-12-22', hora: '14:15' });
});

test('num dia só com compromisso à tarde, a grade abre nele', async () => {
  const scrolled = jest
    .spyOn(ScrollView.prototype as never, 'scrollTo' as never)
    .mockImplementation((() => undefined) as never);
  await openWeek({
    'GET /activities': inRange([
      event({
        id: 'tarde',
        title: 'Sessão',
        startAt: '2026-12-24T20:00:00.000Z',
        endAt: null,
        dueDate: '2026-12-24',
      }),
    ]),
  });
  await fireEvent.press(await button('quinta-feira, 24 de dezembro, 1 atividade'));
  await fireEvent(screen.getByTestId('day-hours'), 'layout', {
    nativeEvent: { layout: { width: 400, height: 400 } },
  });
  expect(scrolled).toHaveBeenCalledWith({ y: 17 * 60 - 200, animated: false });
});

describe('no iPad', () => {
  beforeEach(() => onTablet());

  test('a semana mostra os sete dias lado a lado, e o gesto troca de semana', async () => {
    await openWeek();
    expect(await button(/^Prazo: Contestação, terça-feira/)).toBeTruthy();
    expect(await button('Evento: Treinamento, quarta-feira, 09:00')).toBeTruthy();
    await swipe('day-swipe', -120);
    expect(await screen.findByText('27/12 – 02/01/2027')).toBeTruthy();
  });

  test('o toque longo cria no dia da coluna', async () => {
    jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons = []) => {
      buttons.find(({ text }) => text === 'Evento')?.onPress?.();
    });
    await openWeek();
    await button(/^Prazo: Contestação/);
    await fireEvent(screen.getByTestId('day-lanes'), 'layout', { nativeEvent: { layout: { width: 700 } } });
    // Depois da faixa das horas, a quinta coluna, a da quinta-feira.
    await fireEvent(screen.getByTestId('day-grid'), 'longPress', {
      nativeEvent: { locationX: 52 + 450, locationY: 10 * 60 },
    });
    expect(screen).toHaveSearchParams({ tipo: 'EVENT', data: '2026-12-24', hora: '10:00' });
  });

  test('o que não cabe na coluna aparece só como número e leva à lista do dia', async () => {
    const many = Array.from({ length: 6 }, (_, index) =>
      activity({ id: `p${index}`, title: `Prazo ${index}`, dueDate: '2026-12-24' }),
    );
    await openWeek({ 'GET /activities': inRange(many) });
    expect(await screen.findByText('+2')).toBeTruthy();
    await fireEvent.press(await button('Ver mais 2 atividades'));
    expect(queries().at(-1)).toMatchObject({ from: '2026-12-24', to: '2026-12-24' });
  });

  test('na hora lotada, aparece uma atividade e, ao lado, quantas mais há', async () => {
    const hearings = ['Conciliação', 'Instrução', 'Mediação'].map((title, index) =>
      event({
        id: `h${index}`,
        title,
        startAt: `2026-12-24T12:${index}0:00.000Z`,
        endAt: null,
        dueDate: '2026-12-24',
      }),
    );
    await openWeek({ 'GET /activities': inRange(hearings) });
    expect(await button(/^Evento: Conciliação, quinta-feira/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Instrução|Mediação/ })).toBeNull();
    await fireEvent.press(await button('Ver mais 2 atividades'));
    expect(await button(/^Evento: Mediação/)).toBeTruthy();
  });

  test('no mês, o calendário fica ao lado da lista do dia, e não dentro dela', async () => {
    await open();
    await fireEvent.press(await tab('Mês'));
    await fireEvent.press(await screen.findByTestId('day-2026-12-23'));
    const list = within(screen.getByTestId('agenda-mes'));
    expect(await list.findByText('Treinamento')).toBeTruthy();
    expect(list.queryByTestId('day-2026-12-23')).toBeNull();
  });
});

test('o que não cabe no dia leva à lista só daquele dia', async () => {
  const many = Array.from({ length: 6 }, (_, index) =>
    activity({ id: `p${index}`, title: `Prazo ${index}` }),
  );
  await openWeek({ 'GET /activities': inRange(many) });
  await fireEvent.press(await button('Ver mais 2 atividades'));
  expect(await screen.findByText('Hoje, 22 de dezembro de 2026')).toBeTruthy();
  expect(queries().at(-1)).toMatchObject({ from: '2026-12-22', to: '2026-12-22' });
  expect(await button(/^Prazo: Prazo 5/)).toBeTruthy();
});

test('o app abre na lista, em hoje, com todas as atrasadas recolhidas e contadas, também as de outro mês', async () => {
  const older = activity({ id: 'antigo', title: 'Embargos', dueDate: '2026-11-30', overdue: true });
  await open({ 'GET /activities': inRange([older, ...ITEMS]) });
  expect(await tab('Lista')).toBeSelected();
  expect(await screen.findByText('Atrasadas (2)')).toBeTruthy();
  expect(screen.queryByText('Agravo')).toBeNull();
  expect(screen.getByLabelText('Hoje, 22 Dez 2026, terça-feira')).toBeTruthy();
  expect(screen.getByLabelText('Amanhã, 23 Dez 2026, quarta-feira')).toBeTruthy();
  expect(screen.getByText('Evento · 14:30 – 15:30')).toBeTruthy();
  expect(queries().at(-1)).toMatchObject({ from: '2026-12-01', to: '2026-12-31' });
  await fireEvent.press(await button('Atrasadas (2)'));
  expect(await screen.findByText('10/12/2026')).toBeTruthy();
  expect(screen.getByText('30/11/2026')).toBeTruthy();
  expect(server.missing).toEqual([]);
});

test('sem nada de hoje em diante, os dias anteriores do mês já aparecem abertos', async () => {
  await open({ 'GET /activities': inRange([ITEMS[0]]) }, { url: '/agenda?visao=lista' });
  expect(await button('Atrasadas (1)')).toBeExpanded();
  expect(await button(/^Prazo: Agravo/)).toBeTruthy();
  await fireEvent.press(await button('Atrasadas (1)'));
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

test('guarda os filtros por pessoa e escritório, e a visão não', async () => {
  await open();
  await fireEvent.press(await tab('Mês'));
  await fireEvent.press(await button('Remover Situação: A concluir'));
  await waitFor(() => expect(queries().at(-1)).not.toHaveProperty('status'));
  expect(storage.get(PREFERENCES)).toEqual({ filters: expect.objectContaining({ status: 'ALL' }) });
});

test('volta com os filtros da última vez, sempre em lista', async () => {
  storage.set(PREFERENCES, {
    // Guardado por uma versão anterior do app.
    view: 'mes',
    filters: { people: ['u-carla'], roles: ['RESPONSIBLE'], types: ['DEADLINE'], status: 'DONE' },
  });
  await open();
  expect(await tab('Lista')).toBeSelected();
  expect(await screen.findByText('Pessoas: minhas atribuições')).toBeTruthy();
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
  await openWeek();
  await button(/^Prazo: Contestação/);
  await waitFor(() => expect(queries()).toHaveLength(2));
  await fireEvent.press(await button('Filtrar'));
  // Sem pessoa escolhida a atribuição não muda nada, e não aparece.
  expect(screen.queryByText('Atribuição')).toBeNull();
  await fireEvent.press(await button('Só eu'));
  await fireEvent.press(await screen.findByRole('checkbox', { name: 'Quem criou' }));
  await fireEvent.press(await screen.findByRole('checkbox', { name: 'Tarefas' }));
  await fireEvent.press(await screen.findByRole('radio', { name: 'Todas' }));
  expect(queries()).toHaveLength(2);
  await fireEvent.press(await button('Aplicar'));
  await waitFor(() => expect(queries()).toHaveLength(3));
  expect(queries()[2]).toEqual({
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
  expect(await screen.findByText('Atividades atrasadas (1)')).toBeTruthy();
  expect(calendar()).toEqual([{ view: 'calendar', status: 'OVERDUE' }]);
  expect(await button('Próximo')).toBeDisabled();
  // O pedido já foi atendido: o endereço fica limpo para o mesmo atalho valer de novo.
  await waitFor(() => expect(screen).toHaveSearchParams({}));
  await fireEvent.press(await button('Remover Situação: Atrasadas'));
  expect(await screen.findByText('Dezembro de 2026')).toBeTruthy();
});

describe('com filtros guardados, os atalhos mostram tudo o que o número contou', () => {
  const OWN = {
    filters: { people: ['u-carla'], roles: ['RESPONSIBLE'], types: ['DEADLINE'], status: 'DONE' },
  };
  beforeEach(() => storage.set(PREFERENCES, OWN));

  test('e, ao sair do atalho, os filtros da pessoa voltam', async () => {
    await open({}, { url: '/agenda?situacao=atrasadas' });
    expect(await screen.findByText('Atividades atrasadas (1)')).toBeTruthy();
    expect(calendar()).toEqual([{ view: 'calendar', status: 'OVERDUE' }]);
    await act(async () => router.navigate('/agenda?visao=lista&de=2026-12-22&ate=2026-12-22'));
    await waitFor(() => expect(queries()).toHaveLength(1));
    expect(queries()[0]).toEqual({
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
    expect(storage.get(PREFERENCES)).toEqual(OWN);
  });

  test('e tocar na aba volta à agenda da pessoa', async () => {
    await openScreen(
      '/agenda?situacao=atrasadas',
      { _layout: AgendaTab, agenda: AgendaScreen },
      { ...LOOKUPS, 'GET /activities': inRange(ITEMS) },
    );
    expect(await screen.findByText('Atividades atrasadas (1)')).toBeTruthy();
    await fireEvent.press((await screen.findAllByText('Agenda')).at(-1)!);
    expect(await screen.findByText('Dezembro de 2026')).toBeTruthy();
    expect(screen.getByText('Pessoas: minhas atribuições')).toBeTruthy();
  });
});

test('"Adicionar" usa o dia à vista e só o que o perfil cria', async () => {
  chooseFromMenus('Tarefa');
  await openWeek({}, { me: person({ membership: { profile: 'COLLABORATOR', isAdmin: false } as never }) });
  await fireEvent.press(await button('quarta-feira, 23 de dezembro, 1 atividade'));
  await fireEvent.press(await button('Adicionar'));
  expect(openedMenus[0].options).toEqual(['Tarefa', 'Evento', 'Processo', 'Atendimento', 'Contato']);
  expect(screen).toHaveSearchParams({ tipo: 'TASK', data: '2026-12-23' });
});

test('escritório só para consulta avisa e não oferece adicionar', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  await openWeek({}, { me: person({ tenant: { readOnly: true } }) });
  await button(/^Prazo: Contestação/);
  expect(screen.getByText('Escritório em modo somente leitura')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Adicionar' })).toBeNull();
  await fireEvent(screen.getByTestId('day-grid'), 'longPress', { nativeEvent: { locationY: 600 } });
  expect(alert).not.toHaveBeenCalled();
});

describe('a lista, que é a tela inicial', () => {
  test('traz o atalho das filas da equipe, com o que está sem responsável', async () => {
    await open();
    await fireEvent.press(await button('Fila Triagem, 1 sem responsável'));
    expect(screen).toHavePathname('/filas/l-fila');
  });

  test('o play percorre as de hoje ou as atrasadas; sem nada nelas, só avisa', async () => {
    await open({
      'GET /workspace/run': ({ query }: ServerRequest) =>
        query.get('scope') === 'today'
          ? { items: [], total: 0 }
          : { items: [{ id: 'a1', type: 'TASK', title: 'Agravo' }], total: 1 },
    });
    await fireEvent.press(await button('Começar as atividades de hoje'));
    expect(await screen.findByText('Nada para percorrer agora.')).toBeTruthy();
    await fireEvent.press(await button('Começar as atividades atrasadas'));
    await waitFor(() => expect(screen).toHavePathnameWithParams('/prazos?escopo=atrasados'));
  });

  test.each([
    ['a situação', { status: 'ALL' }],
    ['a pessoa', { people: ['u-carla'] }],
    ['o tipo', { types: ['DEADLINE'] }],
  ])('filtrando %s, o play sai: ele percorre as atividades do escritório todo', async (_, filters) => {
    storage.set(PREFERENCES, { filters });
    await open();
    expect(await button(/^Prazo: Contestação/)).toBeTruthy();
    expect(screen.queryByLabelText('Começar as atividades de hoje')).toBeNull();
    expect(screen.queryByLabelText('Começar as atividades atrasadas')).toBeNull();
  });

  test('puxar a tela atualiza também os atalhos das filas', async () => {
    await open();
    await button('Fila Triagem, 1 sem responsável');
    server.on({ 'GET /task-lists': LISTS.map((list) => ({ ...list, unassignedCount: 4 })) });
    const { refreshControl } = screen.getByTestId('agenda-lista').props;
    await act(async () => refreshControl.props.onRefresh());
    expect(await button('Fila Triagem, 4 sem responsável')).toBeTruthy();
  });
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
