import * as Clipboard from 'expo-clipboard';
import { router, type Href } from 'expo-router';
import { addDaysIso, todayIso } from '@/lib/format';
import { ContactMattersPanel } from '@/features/processos/ContactMattersPanel';
import { MattersScreen } from '@/features/processos/MattersScreen';
import { answerAlert, CNJ_MASKED, matterItem, mattersPage } from '../dados/processos';
import { chooseFromMenus } from '../menu';
import {
  act,
  fireEvent,
  ME,
  openScreen,
  person,
  Refusal,
  screen,
  server,
  waitFor,
  type ServerRequest,
} from '../telas';

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));

const PARKED = matterItem({
  id: 'p2',
  recordNumber: '0002',
  title: 'Otávio Lemos x Construtora Horizonte Ltda.',
  cnjNumber: null,
  type: 'CASE',
  actionType: null,
  forum: null,
  isMonitored: false,
  monitorStatus: null,
  isImportant: true,
  lastMovementAt: `${addDaysIso(todayIso(), -45)}T15:00:00.000Z`,
  tags: [{ id: 't1', name: 'Urgente', color: 'red' }],
});
const CLOSED = matterItem({
  id: 'p3',
  recordNumber: '0003',
  title: 'Inventário de Lúcia Prates',
  cnjNumber: '20001234520258260200',
  status: 'CLOSED',
});

const ANSWERS = {
  'POST /matters/search': mattersPage([matterItem(), PARKED, CLOSED], { total: 3 }),
  'GET /saved-views': [],
  'GET /tags': [{ id: 't1', name: 'Urgente', color: 'red' }],
  'GET /lookups/members': [
    { userId: 'u-carla', name: 'Carla Mendes', status: 'ACTIVE' },
    { userId: 'u-rafael', name: 'Rafael Costa', status: 'ACTIVE' },
  ],
};

const open = (answers: Record<string, unknown> = {}, options = {}, url = '/processos') =>
  openScreen(
    url,
    { processos: MattersScreen },
    { ...ANSWERS, ...answers },
    { others: ['processos/novo', 'processos/[id]', 'agenda'], ...options },
  );

const searches = () =>
  server.sent('POST /matters/search').map((request) => request.body as Record<string, unknown>);
const lastSearch = () => searches().at(-1)!;
const row = (title: string) => screen.getByLabelText(new RegExp(title.replace(/[.]/g, '\\.')));
const actionsOf = (title: string) =>
  (row(title).props.accessibilityActions as { label: string }[]).map(({ label }) => label);
const runAction = (title: string, name: string) =>
  fireEvent(row(title), 'accessibilityAction', { nativeEvent: { actionName: name } });

afterEach(() => jest.restoreAllMocks());

describe('lista de processos', () => {
  test('mostra número, partes, juízo, último andamento e situação, e abre o processo', async () => {
    await open();
    expect(await screen.findByText(CNJ_MASKED)).toBeTruthy();
    expect(screen.getAllByText('Procedimento Comum Cível · 2ª Vara Cível / Foro de Santos')).toHaveLength(2);
    expect(screen.getAllByText('Últ. andamento 20/12/2026')).toHaveLength(2);
    // Sem número, vale a ficha; sem classe, o tipo.
    expect(screen.getByText('Ficha 0002')).toBeTruthy();
    expect(screen.getByText('Extrajudicial')).toBeTruthy();
    expect(screen.getByText('Parado há 45 dias')).toBeTruthy();
    expect(screen.getByText('Encerrado')).toBeTruthy();
    // A linha é lida como uma frase, com o que na tela é só ícone. Extrajudicial não tem vínculo com o tribunal.
    expect(row('Marina Prates').props.accessibilityLabel).toContain(
      'Vinculado ao tribunal (busca automática)',
    );
    expect(row('Otávio Lemos').props.accessibilityLabel).toMatch(/Importante, Etiquetas: Urgente$/);
    expect(lastSearch()).toMatchObject({ status: 'ACTIVE', sort: 'lastMovementAt:desc', limit: 30 });

    await fireEvent.press(row('Marina Prates'));
    expect(screen).toHavePathname('/processos/p1');
    expect(server.missing).toEqual([]);
  });

  test('o último andamento só com data aparece no dia dele para quem está em outro fuso', async () => {
    const me = { ...ME, preferences: { ...ME.preferences, timezone: 'America/Rio_Branco' } };
    await open(
      { 'POST /matters/search': mattersPage([matterItem({ lastMovementAt: '2026-12-20T03:00:00.000Z' })]) },
      { me },
    );
    expect(await screen.findByText('Últ. andamento 20/12/2026')).toBeTruthy();
  });

  test('continua a lista ao chegar no fim, sem repetir o que já veio', async () => {
    await open({
      'POST /matters/search': ({ body }: ServerRequest) =>
        (body as { cursor?: string }).cursor
          ? mattersPage([PARKED, CLOSED], { total: 3 })
          : mattersPage([matterItem(), PARKED], { total: 3, nextCursor: 'pagina-2' }),
    });
    await screen.findByText(CNJ_MASKED);
    await fireEvent(screen.getByTestId('processos'), 'endReached');
    expect(await screen.findByText('Inventário de Lúcia Prates')).toBeTruthy();
    expect(screen.getAllByText(/Otávio Lemos x/)).toHaveLength(1);
    expect(lastSearch().cursor).toBe('pagina-2');
  });

  test('pesquisa, muda a situação e a ordem, e diz quantos sobraram', async () => {
    jest.useFakeTimers({ advanceTimers: true });
    await open();
    await screen.findByText(CNJ_MASKED);
    expect(screen.queryByText('3 de 40 processos')).toBeNull();

    await fireEvent.changeText(screen.getByLabelText('Pesquisar processos'), 'aurora');
    await act(async () => void jest.advanceTimersByTime(400));
    await waitFor(() => expect(lastSearch().q).toBe('aurora'));
    expect(await screen.findByText('3 de 40 processos')).toBeTruthy();

    await fireEvent.press(screen.getByLabelText('Situação dos processos: Ativos'));
    await fireEvent.press(screen.getByRole('menuitem', { name: 'Todos' }));
    await waitFor(() => expect(lastSearch()).toMatchObject({ q: 'aurora', status: 'ALL' }));

    await fireEvent.press(screen.getByLabelText('Ordenar por: Últ. andamento · Decrescente'));
    await fireEvent.press(screen.getByRole('menuitem', { name: 'Título · Crescente' }));
    await waitFor(() => expect(lastSearch().sort).toBe('title:asc'));
    jest.useRealTimers();
  });

  test('a folha de filtros só vale ao aplicar, e cada filtro sai pela etiqueta dele', async () => {
    await open();
    await screen.findByText(CNJ_MASKED);
    const before = searches().length;
    await fireEvent.press(screen.getByLabelText('Filtrar'));
    await fireEvent.press(await screen.findByLabelText('Extrajudicial'));
    await fireEvent.press(screen.getByLabelText('Importantes'));
    await fireEvent.press(screen.getByLabelText('Com falha na atualização'));
    await fireEvent.press(screen.getByText('30 dias'));
    expect(searches()).toHaveLength(before);

    await fireEvent.press(screen.getByLabelText('Aplicar'));
    await waitFor(() =>
      expect(lastSearch()).toMatchObject({
        type: 'CASE',
        important: true,
        monitorStatus: ['FAILED'],
        lastMovement: { kind: 'LAST_MOVEMENT', from: addDaysIso(todayIso(), -30), to: todayIso() },
      }),
    );
    expect(screen.getByLabelText('Filtrar (4)')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Remover Importantes'));
    await waitFor(() => expect(lastSearch().important).toBeNull());
    expect(lastSearch().type).toBe('CASE');
  });

  test('as visões fixas trocam todos os filtros', async () => {
    await open();
    await screen.findByText(CNJ_MASKED);
    await fireEvent.press(screen.getByLabelText('Meus processos'));
    await waitFor(() => expect(lastSearch().responsibleIds).toEqual(['u-carla']));
    expect(await screen.findByText('Responsável Carla Mendes')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Sem responsável'));
    await waitFor(() => expect(lastSearch()).toMatchObject({ unassigned: true, responsibleIds: [] }));
  });

  test('uma visão salva com cliente mostra o nome dele', async () => {
    await open({
      'GET /saved-views': [
        {
          id: 'v1',
          module: 'MATTERS',
          name: 'Processos da Marina',
          visibility: 'PERSONAL',
          ownerId: 'u-carla',
          config: { params: { clientId: 'c1', sort: 'title:asc' } },
          canEdit: true,
          canDelete: true,
        },
      ],
      'GET /contacts': { items: [{ id: 'c1', name: 'Marina Prates' }], nextCursor: null, total: 1 },
    });
    await screen.findByText(CNJ_MASKED);
    await fireEvent.press(await screen.findByLabelText('Processos da Marina'));
    await waitFor(() => expect(lastSearch()).toMatchObject({ clientIds: ['c1'], sort: 'title:asc' }));
    expect(await screen.findByText('Contato Marina Prates')).toBeTruthy();
  });

  test('os filtros de um atalho valem na chegada, e o mesmo atalho vale de novo depois', async () => {
    const filters = {
      status: 'ACTIVE',
      lastMovement: { kind: 'NO_MOVEMENT', from: '2026-11-22', to: '2026-12-22' },
    };
    const link = `/processos?filtros=${encodeURIComponent(JSON.stringify(filters))}`;
    await open({}, {}, link);
    await waitFor(() => expect(lastSearch()).toMatchObject(filters));
    expect(await screen.findByText('Sem movimento 22/11/2026 a 22/12/2026')).toBeTruthy();
    // O filtro sai do endereço depois de lido.
    await waitFor(() => expect(screen).toHavePathnameWithParams('/processos'));

    await fireEvent.press(screen.getByLabelText('Remover Sem movimento 22/11/2026 a 22/12/2026'));
    await waitFor(() => expect(lastSearch().lastMovement).toBeNull());
    await waitFor(() => expect(screen.queryByText(/^Sem movimento/)).toBeNull());
    await act(async () => router.navigate(link as Href));
    expect(await screen.findByText('Sem movimento 22/11/2026 a 22/12/2026')).toBeTruthy();
  });
});

describe('ações na linha', () => {
  test('marca como importante na hora e desfaz se o servidor recusar', async () => {
    let answer: (value: unknown) => void = () => undefined;
    await open({
      'PATCH /matters/:id/important': () => new Promise((resolve) => (answer = resolve)),
    });
    await screen.findByText(CNJ_MASKED);
    await runAction('Marina Prates', 'Marcar como importante');
    expect(server.sent('PATCH /matters/p1/important')[0].body).toEqual({ important: true });
    // A marca aparece antes de o servidor responder.
    await waitFor(() => expect(row('Marina Prates').props.accessibilityLabel).toContain('Importante'));

    await act(async () => answer(new Refusal(403, 'FORBIDDEN', 'Você não tem permissão para esta ação.')));
    expect(await screen.findByText('Você não tem permissão para esta ação.')).toBeTruthy();
    await waitFor(() => expect(row('Marina Prates').props.accessibilityLabel).not.toContain('Importante'));
  });

  test('encerra só depois de confirmar', async () => {
    await open({ 'POST /matters/:id/close': matterItem({ status: 'CLOSED' }) });
    await screen.findByText(CNJ_MASKED);
    answerAlert('Cancelar');
    await runAction('Marina Prates', 'Encerrar');
    expect(server.sent('POST /matters/p1/close')).toHaveLength(0);

    const alert = answerAlert('Encerrar processo');
    await runAction('Marina Prates', 'Encerrar');
    expect(alert.mock.calls[0][0]).toBe('Encerrar “Marina Prates x Banco Aurora S.A.”?');
    expect(await screen.findByText('O processo foi encerrado.')).toBeTruthy();
    expect(server.sent('POST /matters/p1/close')).toHaveLength(1);
    // Encerrado oferece o contrário.
    expect(actionsOf('Inventário de Lúcia')).toContain('Ativar');
  });

  test('segurar a linha abre o menu, e dele se copia o número', async () => {
    await open();
    await screen.findByText(CNJ_MASKED);
    const menus = chooseFromMenus('Copiar número');
    await fireEvent(row('Marina Prates'), 'longPress');
    expect(menus[0].options).toEqual(['Copiar número', 'Etiquetar', 'Marcar como importante', 'Encerrar']);
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith(CNJ_MASKED);
    expect(await screen.findByText('Número do processo copiado.')).toBeTruthy();
  });

  test('etiqueta pela folha, com a lista completa', async () => {
    await open({ 'PUT /tags/assign': { tagIds: ['t1'] } });
    await screen.findByText(CNJ_MASKED);
    await runAction('Marina Prates', 'Etiquetar');
    await fireEvent.press(await screen.findByLabelText('Urgente'));
    await waitFor(() =>
      expect(server.sent('PUT /tags/assign')[0]?.body).toEqual({
        entity: 'MATTER',
        id: 'p1',
        tagIds: ['t1'],
      }),
    );
  });

  test('colaborador etiqueta e copia, mas só altera o que cadastrou', async () => {
    await open(
      { 'POST /matters/search': mattersPage([matterItem({ createdById: 'u-outra' }), CLOSED]) },
      { me: person({ membership: { profile: 'COLLABORATOR', isAdmin: false } }) },
    );
    await screen.findByText(CNJ_MASKED);
    expect(actionsOf('Marina Prates')).toEqual(['Copiar número', 'Etiquetar']);
    expect(actionsOf('Inventário de Lúcia')).toContain('Ativar');
  });
});

describe('estados', () => {
  test('sem nenhum processo, convida a cadastrar', async () => {
    await open({ 'POST /matters/search': mattersPage([], { grandTotal: 0 }) });
    expect(await screen.findByText('Gerencie e organize seus processos no Orvya')).toBeTruthy();
    expect(screen.queryByLabelText('Pesquisar processos')).toBeNull();
    await fireEvent.press(screen.getByText('Adicionar processo'));
    expect(screen).toHavePathname('/processos/novo');
  });

  test('sem resultado para os filtros, a pesquisa continua à mão', async () => {
    await open({ 'POST /matters/search': mattersPage([]) }, {}, '/processos?filtros={"important":true}');
    expect(await screen.findByText('Nenhum processo encontrado')).toBeTruthy();
    expect(screen.getByText('Verifique os filtros selecionados.')).toBeTruthy();
    expect(screen.getByText('0 de 40 processos')).toBeTruthy();
  });

  test('erro do servidor deixa tentar de novo', async () => {
    let fail = true;
    await open({
      'POST /matters/search': () =>
        fail ? new Refusal(422, 'ERRO', 'Não deu certo.') : mattersPage([matterItem()]),
    });
    expect(await screen.findByText('Não deu certo.')).toBeTruthy();
    fail = false;
    await fireEvent.press(screen.getByText('Tentar novamente'));
    expect(await screen.findByText(CNJ_MASKED)).toBeTruthy();
  });

  test('escritório só para consulta: pesquisa simples no lugar da lista recusada, sem nada que grave', async () => {
    await open(
      {
        'POST /matters/search': new Refusal(403, 'TENANT_READ_ONLY', 'Regularize a assinatura.'),
        'GET /suggest': [
          { id: 'p1', label: 'Marina Prates x Banco Aurora S.A.', sublabel: `Ficha 0001 · ${CNJ_MASKED}` },
        ],
      },
      { me: person({ tenant: { readOnly: true } }) },
    );
    expect(await screen.findByText(`Ficha 0001 · ${CNJ_MASKED}`)).toBeTruthy();
    expect(screen.queryByLabelText('Adicionar processo')).toBeNull();
    expect(screen.queryByText(/assinatura/)).toBeNull();
    expect(server.sent('GET /suggest')[0].query.toString()).toBe('type=matter&limit=50');
    await fireEvent.press(screen.getByText('Marina Prates x Banco Aurora S.A.'));
    expect(screen).toHavePathname('/processos/p1');
  });
});

describe('processos de um contato', () => {
  const contact = { id: 'c1', label: 'Marina Prates' };
  const Panel = () => <ContactMattersPanel contact={contact} />;
  const openPanel = (rows: unknown, options = {}) =>
    openScreen(
      '/painel',
      { painel: Panel },
      { 'GET /contacts/:id/related/matters': rows },
      { others: ['processos/[id]', 'processos/novo'], ...options },
    );
  const MATTER = {
    id: 'p1',
    title: 'Marina Prates x Banco Aurora S.A.',
    type: 'LAWSUIT',
    status: 'ACTIVE',
    cnjNumber: '10001236420268260100',
    isClient: true,
    responsibleName: 'Carla Mendes',
  };

  test('lista com número, participação e responsável, e abre o processo', async () => {
    await openPanel([
      MATTER,
      {
        ...MATTER,
        id: 'p2',
        title: 'Outro caso',
        type: 'CASE',
        cnjNumber: null,
        isClient: false,
        status: 'CLOSED',
      },
    ]);
    expect(await screen.findByText('Judicial · Cliente')).toBeTruthy();
    expect(screen.getByText(CNJ_MASKED)).toBeTruthy();
    expect(screen.getByText('Extrajudicial · Envolvido')).toBeTruthy();
    expect(screen.getByText('Encerrado')).toBeTruthy();
    await fireEvent.press(screen.getByText('Outro caso'));
    expect(screen).toHavePathname('/processos/p2');
    expect(server.missing).toEqual([]);
  });

  test('o processo novo já nasce com o contato', async () => {
    await openPanel([]);
    expect(await screen.findByText('Nenhum processo encontrado')).toBeTruthy();
    await fireEvent.press(screen.getByText('Adicionar processo'));
    expect(screen).toHavePathnameWithParams('/processos/novo?contato=c1&contatoNome=Marina+Prates');
  });

  test('em escritório só para consulta, não oferece cadastrar', async () => {
    await openPanel([MATTER], { me: person({ tenant: { readOnly: true } }) });
    expect(await screen.findByText('Judicial · Cliente')).toBeTruthy();
    expect(screen.queryByText('Adicionar processo')).toBeNull();
  });
});
