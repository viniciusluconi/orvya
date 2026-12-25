import * as Clipboard from 'expo-clipboard';
import { router, Stack, type Href } from 'expo-router';
import type { ComponentType } from 'react';
import { MatterScreen } from '@/features/processos/MatterScreen';
import { MovementFormScreen } from '@/features/processos/MovementFormScreen';
import { offsetCursor } from '@/features/processos/queries';
import type { MatterDetail, MatterInstance, Movement } from '@/features/processos/types';
import { api } from '@/lib/api';
import { NetworkError } from '@/lib/errors';
import { openFile } from '@/lib/files';
import { todayIso } from '@/lib/format';
import { colors } from '@/theme';
import { answerAlert, courtMovement, movement, overview } from '../dados/processos';
import { chooseFromMenus } from '../menu';
import {
  act,
  fireEvent,
  openScreen,
  person,
  Refusal,
  screen,
  server,
  waitFor,
  within,
  type ServerRequest,
} from '../telas';

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));
jest.mock('@/lib/files', () => ({
  ...jest.requireActual('@/lib/files'),
  openFile: jest.fn(async () => undefined),
}));

const page = (items: Movement[], total = items.length, nextCursor: string | null = null) => ({
  items,
  total,
  nextCursor,
});

const APPEAL: MatterInstance = {
  id: 'i1',
  kind: 'APPEAL',
  parentId: null,
  instance: 'SECOND',
  courtId: 'tj',
  cnjNumber: null,
  status: 'ACTIVE',
  isMonitored: false,
};

const HEARING = courtMovement('AUDIÊNCIA DE CONCILIAÇÃO DESIGNADA', ['Agendada para 14/01/2027 às 14:00'], {
  id: 'audiencia',
  eventNumber: 41,
  instanceId: 'i1',
  linkedActivities: [
    { id: 'a1', title: 'Conciliação', status: 'OPEN', startAt: '2027-01-14T17:00:00.000Z' },
    { id: 'a2', title: 'Instrução', status: 'CANCELED', startAt: null },
  ],
});
const RULING = courtMovement(
  'SENTENÇA',
  Array.from({ length: 9 }, (_, index) => `Linha ${index + 1} do dispositivo`),
  { id: 'sentenca', courtDocuments: true, occurredAt: '2026-12-09T03:00:00.000Z' },
);
const CALL = movement({
  id: 'ligacao',
  contentHtml: '<p>Liguei para o cartório.</p>',
  shareWithClient: true,
});

const open = (
  items: Movement[] | ((request: ServerRequest) => unknown),
  {
    matter = {},
    answers = {},
    params = '',
    ...options
  }: {
    matter?: Partial<MatterDetail>;
    answers?: Record<string, unknown>;
    params?: string;
    me?: ReturnType<typeof person>;
  } = {},
) =>
  openScreen(
    `/processos/p1?secao=andamentos${params}`,
    {
      _layout: Stack as ComponentType,
      'processos/[id]/index': MatterScreen,
      'processos/[id]/andamentos/novo': MovementFormScreen,
      'processos/[id]/andamentos/[andamento]': MovementFormScreen,
    },
    {
      'GET /matters/:id/overview': overview(matter),
      'GET /matters/p1/movements': typeof items === 'function' ? items : page(items),
      'GET /matters/p1/court-documents': { items: [] },
      'GET /follows': { following: false, followers: 1 },
      'GET /tags': [],
      'GET /lookups/members': [
        { userId: 'u-carla', name: 'Carla Mendes', status: 'ACTIVE' },
        { userId: 'u-rafael', name: 'Rafael Costa', status: 'ACTIVE' },
      ],
      ...answers,
    },
    { others: ['atividades/nova', 'atividades/[id]'], ...options },
  );

const lists = () => server.sent('GET /matters/p1/movements').map((request) => request.query);
const row = (id: string) => within(screen.getByTestId(`andamento-${id}`));

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe('andamentos', () => {
  test('mostra evento, data, tipo, complemento, instância, autor e a audiência ligada', async () => {
    await open([HEARING, RULING, CALL], { matter: { instances: [APPEAL] } });
    expect(await screen.findByText('Evento 41 · 10/12/2026 · 14:30')).toBeTruthy();
    expect(screen.getByText('3 andamentos')).toBeTruthy();
    expect(row('audiencia').getByText('Audiência')).toBeTruthy();
    expect(row('audiencia').getByText('Recurso · 2º Grau')).toBeTruthy();
    expect(row('audiencia').getByText('Movimentado por: SERVENTIA')).toBeTruthy();
    expect(row('audiencia').getByText('Instrução · Cancelada')).toBeTruthy();
    // Meia-noite é data sem horário.
    expect(row('sentenca').getByText('09/12/2026')).toBeTruthy();
    expect(row('ligacao').getByText('Registro manual')).toBeTruthy();
    expect(row('ligacao').getByText('Compartilhado com o cliente')).toBeTruthy();
    // As publicações têm seção própria.
    expect(lists()[0].toString()).toBe('source=NOT_PUBLICATION&limit=30');

    await fireEvent.press(row('audiencia').getByLabelText('Conciliação · 14/01/2027, 14:00'));
    expect(screen).toHavePathname('/atividades/a1');
    expect(server.missing).toEqual([]);
  });

  test('"Ler mais" só aparece quando sobra texto, e abre o texto inteiro', async () => {
    await open([RULING]);
    const text = await screen.findByLabelText(/^09\/12\/2026, Decisão, SENTENÇA/);
    expect(screen.queryByText('Ler mais')).toBeNull();
    // O texto cortado e a cópia invisível dele, sem corte.
    const [visible, whole] = text.queryAll((node) => typeof node.props.onLayout === 'function');
    const height = (value: number) => ({ nativeEvent: { layout: { height: value } } });
    await fireEvent(visible, 'layout', height(80));
    await fireEvent(whole, 'layout', height(80));
    expect(screen.queryByText('Ler mais')).toBeNull();
    await fireEvent(whole, 'layout', height(180));
    expect(screen.getByText('Ler mais')).toBeTruthy();
    expect(text.props.accessibilityState).toEqual({ expanded: false });
    await fireEvent.press(text);
    expect(screen.getByText('Ler menos')).toBeTruthy();
  });

  test('filtra por fonte e instância, e pesquisa com o termo destacado', async () => {
    jest.useFakeTimers({ advanceTimers: true });
    await open([RULING], { matter: { instances: [APPEAL] } });
    await screen.findByText('SENTENÇA');
    await fireEvent.press(screen.getByLabelText('Filtrar'));
    await fireEvent.press(await screen.findByLabelText('Automáticos'));
    await fireEvent.press(screen.getByLabelText('Instância'));
    await fireEvent.press(await screen.findByRole('menuitem', { name: 'Recurso · 2º Grau' }));
    await fireEvent.press(screen.getByLabelText('Aplicar'));
    await waitFor(() =>
      expect(Object.fromEntries(lists().at(-1)!)).toEqual({
        source: 'AUTOMATIC',
        instanceId: 'i1',
        limit: '30',
      }),
    );
    await fireEvent.press(screen.getByLabelText('Remover Automáticos'));
    await waitFor(() => expect(lists().at(-1)!.get('source')).toBe('NOT_PUBLICATION'));

    await fireEvent.changeText(screen.getByLabelText('Pesquisar andamentos'), 'linha 7');
    await act(async () => void jest.advanceTimersByTime(400));
    await waitFor(() => expect(lists().at(-1)!.get('q')).toBe('linha 7'));
    expect(await screen.findByText('Linha 7')).toBeTruthy();
  });

  test('aberto por um aviso, começa no andamento dele, em destaque, com o atalho para os mais novos', async () => {
    await open(
      ({ query }) => (query.get('cursor') ? page([RULING, CALL], 9) : page([HEARING, RULING, CALL], 9)),
      {
        params: '&andamento=sentenca',
        answers: { 'GET /matters/p1/movements/sentenca/position': { position: 7 } },
      },
    );
    expect(await screen.findByText('SENTENÇA')).toBeTruthy();
    expect(server.sent('GET /matters/p1/movements/sentenca/position')[0].query.toString()).toBe(
      'source=NOT_PUBLICATION',
    );
    expect(lists()[0].get('cursor')).toBe(offsetCursor(7));
    expect(screen.getByTestId('andamento-sentenca')).toHaveStyle({ backgroundColor: colors.primarySoft });
    expect(screen.getByTestId('andamento-ligacao')).not.toHaveStyle({ backgroundColor: colors.primarySoft });

    await fireEvent.press(screen.getByText('Ver 7 andamentos mais recentes'));
    expect(await screen.findByText('AUDIÊNCIA DE CONCILIAÇÃO DESIGNADA')).toBeTruthy();
    expect(lists().at(-1)!.get('cursor')).toBeNull();
    expect(screen).toHavePathnameWithParams('/processos/p1?secao=andamentos');
  });

  test('o andamento do aviso que não existe mais é avisado, e a lista aparece inteira', async () => {
    await open([CALL], {
      params: '&andamento=apagado',
      answers: {
        'GET /matters/p1/movements/apagado/position': new Refusal(
          404,
          'NOT_FOUND',
          'Andamento não encontrado.',
        ),
      },
    });
    expect(await screen.findByText('Andamento não encontrado.')).toBeTruthy();
    expect(await screen.findByText('Liguei para o cartório.')).toBeTruthy();
    expect(screen).toHavePathnameWithParams('/processos/p1?secao=andamentos');
  });

  test('do andamento se cria um prazo ligado a ele, e se copia o texto', async () => {
    await open([RULING]);
    await screen.findByText('SENTENÇA');
    const menus = chooseFromMenus('Copiar texto', 'Criar prazo');
    await fireEvent.press(screen.getByLabelText('Mais ações do andamento de 09/12/2026'));
    // Andamento do tribunal não se edita nem se exclui.
    expect(menus[0].options).toEqual(['Criar prazo', 'Criar audiência', 'Criar tarefa', 'Copiar texto']);
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith(expect.stringMatching(/^SENTENÇA\nLinha 1 do/));
    await fireEvent.press(screen.getByLabelText('Mais ações do andamento de 09/12/2026'));
    expect(screen).toHavePathnameWithParams(
      '/atividades/nova?processo=p1&processoNome=Marina+Prates+x+Banco+Aurora+S.A.&contato=c1&contatoNome=Marina+Prates&tipo=DEADLINE&andamento=sentenca',
    );
  });

  test('exclui um registro manual depois de confirmar', async () => {
    let items = [CALL];
    await open(() => page(items), {
      answers: {
        'DELETE /matters/p1/movements/ligacao': () => {
          items = [];
          return undefined;
        },
      },
    });
    await screen.findByText('Liguei para o cartório.');
    chooseFromMenus('Excluir andamento');
    answerAlert('Excluir');
    await fireEvent.press(screen.getByLabelText(/^Mais ações do andamento/));
    expect(await screen.findByText('O andamento foi excluído.')).toBeTruthy();
    expect(await screen.findByText('Nenhum andamento encontrado')).toBeTruthy();
    expect(server.sent('DELETE /matters/p1/movements/ligacao')).toHaveLength(1);
  });

  test('colaborador só cria tarefa; em escritório só para consulta, só se copia', async () => {
    await open([CALL], { me: person({ membership: { profile: 'COLLABORATOR', isAdmin: false } }) });
    await screen.findByText('Liguei para o cartório.');
    const menus = chooseFromMenus();
    await fireEvent.press(screen.getByLabelText(/^Mais ações do andamento/));
    expect(menus[0].options).toEqual([
      'Criar tarefa',
      'Copiar texto',
      'Editar andamento',
      'Excluir andamento',
    ]);

    await open([CALL], { me: person({ tenant: { readOnly: true } }) });
    await screen.findByText('Liguei para o cartório.');
    await fireEvent.press(screen.getByLabelText(/^Mais ações do andamento/));
    expect(menus[1].options).toEqual(['Copiar texto']);
  });

  test('sem andamentos, explica de onde eles vêm e deixa adicionar', async () => {
    await open([]);
    expect(await screen.findByText('Nenhum andamento encontrado')).toBeTruthy();
    expect(screen.getByText('Adicione andamentos manuais ou vincule o processo ao tribunal.')).toBeTruthy();
    expect(screen.queryByLabelText('Pesquisar andamentos')).toBeNull();
    await fireEvent.press(screen.getByText('Adicionar andamento'));
    expect(screen).toHavePathname('/processos/p1/andamentos/novo');
  });

  test('erro deixa tentar de novo', async () => {
    let fail = true;
    await open(() => (fail ? new Refusal(422, 'ERRO', 'Não deu certo.') : page([CALL])));
    expect(await screen.findByText('Não deu certo.')).toBeTruthy();
    fail = false;
    await fireEvent.press(screen.getByText('Tentar novamente'));
    expect(await screen.findByText('Liguei para o cartório.')).toBeTruthy();
  });
});

describe('documentos do tribunal', () => {
  const OTHER = courtMovement('DESPACHO', [], { id: 'despacho', courtDocuments: true });
  const DOCUMENTS = {
    items: [
      {
        movementId: 'sentenca',
        items: [
          { id: 'doc/1', name: 'Sentença assinada', type: 'pdf' },
          { id: 'doc/2', name: 'planilha.xlsx', type: 'xlsx' },
        ],
      },
    ],
  };

  test('um pedido só para a página, e o arquivo abre com a extensão informada', async () => {
    await open([RULING, OTHER, CALL], { answers: { 'GET /matters/p1/court-documents': DOCUMENTS } });
    await fireEvent.press(await screen.findByLabelText('Sentença assinada'));
    expect(server.sent('GET /matters/p1/court-documents')).toHaveLength(1);
    expect(server.sent('GET /matters/p1/court-documents')[0].query.get('movements')).toBe(
      'sentenca,despacho',
    );
    expect(openFile).toHaveBeenCalledWith({
      path: '/matters/p1/movements/sentenca/court-documents/doc%2F1',
      name: 'Sentença assinada.pdf',
      title: 'Sentença assinada',
    });
    await fireEvent.press(screen.getByLabelText('planilha.xlsx'));
    expect(jest.mocked(openFile).mock.lastCall?.[0].name).toBe('planilha.xlsx');
  });

  test('quando o tribunal não abre o arquivo, o aviso não cita o sistema dele', async () => {
    jest
      .mocked(openFile)
      .mockRejectedValueOnce(
        new (jest.requireActual('@/lib/errors').ApiError)(
          503,
          'COURT_CAPTCHA_FAILED',
          'O Projudi pediu CAPTCHA.',
        ),
      );
    await open([RULING], { answers: { 'GET /matters/p1/court-documents': DOCUMENTS } });
    await fireEvent.press(await screen.findByLabelText('Sentença assinada'));
    expect(
      await screen.findByText('O tribunal não respondeu agora. Tente novamente em instantes.'),
    ).toBeTruthy();
    expect(screen.queryByText(/Projudi|CAPTCHA/)).toBeNull();
  });

  test('o andamento que ficou sem resposta pode ser pedido sozinho', async () => {
    let fail = true;
    await open([OTHER], {
      answers: {
        'GET /matters/p1/court-documents': { items: [] },
        'GET /matters/p1/movements/despacho/court-documents': () =>
          fail
            ? new Refusal(503, 'COURT_BUSY', 'Conta em uso.')
            : { items: [{ id: 'd9', name: 'Despacho', type: 'pdf' }] },
      },
    });
    await fireEvent.press(await screen.findByText('Buscar documentos do tribunal'));
    expect(
      await screen.findByText(
        'O tribunal está limitando as consultas agora. Tente novamente em alguns minutos.',
      ),
    ).toBeTruthy();
    fail = false;
    await fireEvent.press(screen.getByText('Tentar de novo'));
    expect(await screen.findByLabelText('Despacho')).toBeTruthy();
  });
});

describe('atualizar com o tribunal', () => {
  const FOLLOWED = { isMonitored: true, monitorStatus: 'LINKED' } as const;

  test('pede a atualização e relê a lista nos minutos seguintes', async () => {
    jest.useFakeTimers({ advanceTimers: true });
    await open([CALL], { matter: FOLLOWED, answers: { 'POST /matters/p1/sync': { queued: 1, running: 0 } } });
    await fireEvent.press(await screen.findByLabelText('Atualizar com o tribunal'));
    expect(
      await screen.findByText(
        'Atualização iniciada. Os andamentos, documentos e partes chegam em alguns minutos.',
      ),
    ).toBeTruthy();
    expect(screen.getByText('Atualizando com o tribunal…')).toBeTruthy();
    const before = lists().length;
    await act(async () => void jest.advanceTimersByTime(31_000));
    await waitFor(() => expect(lists().length).toBeGreaterThan(before));
    await act(async () => void jest.advanceTimersByTime(150_000));
    await waitFor(() => expect(screen.queryByText('Atualizando com o tribunal…')).toBeNull());
  });

  test.each([
    ['processo sem vínculo', { matter: {} }],
    ['quem não edita', { matter: { ...FOLLOWED, permissions: { canEdit: false, canDelete: false } } }],
    ['processo encerrado', { matter: { ...FOLLOWED, status: 'CLOSED' as const } }],
    ['escritório só para consulta', { matter: FOLLOWED, me: person({ tenant: { readOnly: true } }) }],
    ['escritório sem a busca', { matter: FOLLOWED, me: person({ features: { lawsuitSearch: false } }) }],
  ])('não aparece para %s', async (_name, options) => {
    await open([CALL], options);
    await screen.findByText('1 andamento');
    expect(screen.queryByLabelText('Atualizar com o tribunal')).toBeNull();
  });
});

describe('andamento manual', () => {
  const type = async (text: string) => fireEvent.changeText(screen.getByLabelText(/^Andamento/), text);
  const form = async (path: string) => {
    await screen.findByLabelText('Visão geral');
    await act(async () => router.push(path as Href));
  };

  test('exige o texto e envia o que foi preenchido, com hoje e a própria pessoa', async () => {
    await open([CALL], { answers: { 'POST /matters/p1/movements': CALL } });
    await form('/processos/p1/andamentos/novo');
    await fireEvent.press(await screen.findByLabelText('Salvar'));
    expect(screen.getByText('Obrigatório')).toBeTruthy();
    expect(server.sent('POST /matters/p1/movements')).toHaveLength(0);

    await type('Perícia marcada.');
    await fireEvent(screen.getByLabelText('Compartilhar com o cliente no portal'), 'valueChange', true);
    await fireEvent.press(screen.getByLabelText('Salvar'));
    expect(await screen.findByText('O andamento foi adicionado.')).toBeTruthy();
    expect(server.sent('POST /matters/p1/movements')[0].body).toEqual({
      contentHtml: '<p>Perícia marcada.</p>',
      responsibleId: 'u-carla',
      date: todayIso(),
      time: null,
      shareWithClient: true,
      instanceId: null,
    });
    expect(screen).toHavePathname('/processos/p1');
  });

  test('a edição abre com os dados da lista e devolve a instância e o horário como estavam', async () => {
    const appealed = movement({ ...CALL, instanceId: 'i1' });
    await open([appealed], {
      matter: { instances: [APPEAL] },
      answers: { 'PUT /matters/p1/movements/ligacao': appealed },
    });
    await screen.findByText('Liguei para o cartório.');
    chooseFromMenus('Editar andamento');
    await fireEvent.press(screen.getByLabelText(/^Mais ações do andamento/));
    expect(await screen.findByDisplayValue('Liguei para o cartório.')).toBeTruthy();
    expect(server.sent('GET /matters/p1/movements/ligacao/position')).toHaveLength(0);
    await type('Liguei de novo.');
    await fireEvent.press(screen.getByLabelText('Salvar'));
    expect(await screen.findByText('O andamento foi atualizado.')).toBeTruthy();
    expect(server.sent('PUT /matters/p1/movements/ligacao')[0].body).toEqual({
      contentHtml: '<p>Liguei de novo.</p>',
      responsibleId: 'u-carla',
      date: '2026-12-10',
      time: '14:30',
      shareWithClient: true,
      instanceId: 'i1',
    });
  });

  test('aberta de fora, a edição acha o andamento pela posição', async () => {
    await open([CALL], { answers: { 'GET /matters/p1/movements/ligacao/position': { position: 4 } } });
    await form('/processos/p1/andamentos/ligacao');
    expect(await screen.findByDisplayValue('Liguei para o cartório.')).toBeTruthy();
    expect(lists().at(-1)!.toString()).toBe(`limit=1&cursor=${offsetCursor(4)}`);
  });

  test('a recusa do servidor aparece no campo certo', async () => {
    await open([CALL], {
      answers: {
        'POST /matters/p1/movements': new Refusal(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
          fieldErrors: [{ path: 'responsibleId', message: 'Responsável inválido' }],
        }),
      },
    });
    await form('/processos/p1/andamentos/novo');
    await screen.findByLabelText('Salvar');
    await type('Perícia marcada.');
    await fireEvent.press(screen.getByLabelText('Salvar'));
    expect(await screen.findByText('Responsável inválido')).toBeTruthy();
    expect(screen).toHavePathname('/processos/p1/andamentos/novo');
  });

  test('uma recusa sem campo na tela aparece com o próprio texto', async () => {
    await open([CALL], {
      answers: {
        'POST /matters/p1/movements': new Refusal(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
          fieldErrors: [{ path: 'instanceId', message: 'Instância inválida' }],
        }),
      },
    });
    await form('/processos/p1/andamentos/novo');
    await screen.findByLabelText('Salvar');
    await type('Perícia marcada.');
    await fireEvent.press(screen.getByLabelText('Salvar'));
    expect(await screen.findByText('Instância inválida')).toBeTruthy();
  });

  test('sem resposta a tempo, o andamento pode ter entrado: manda conferir a lista, e não repetir', async () => {
    await open([CALL]);
    await form('/processos/p1/andamentos/novo');
    await screen.findByLabelText('Salvar');
    await type('Perícia marcada.');
    const before = lists().length;
    jest.spyOn(api, 'post').mockRejectedValueOnce(new NetworkError(true));
    await fireEvent.press(screen.getByLabelText('Salvar'));
    expect(
      await screen.findByText(
        'Não foi possível confirmar se foi salvo. Confira a lista antes de tentar de novo.',
      ),
    ).toBeTruthy();
    expect(screen.getByDisplayValue('Perícia marcada.')).toBeTruthy();
    // A lista por trás já é a de agora quando a pessoa for conferir.
    await waitFor(() => expect(lists().length).toBeGreaterThan(before));
  });

  test('quem não edita o processo registra, mas não compartilha com o cliente', async () => {
    await open([CALL], { matter: { permissions: { canEdit: false, canDelete: false } } });
    await form('/processos/p1/andamentos/novo');
    expect(await screen.findByLabelText('Salvar')).toBeTruthy();
    expect(screen.queryByText('Compartilhar com o cliente no portal')).toBeNull();
  });
});
