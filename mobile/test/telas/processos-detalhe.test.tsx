import * as Clipboard from 'expo-clipboard';
import { router, Stack, type Href } from 'expo-router';
import type { ComponentType } from 'react';
import { MatterScreen } from '@/features/processos/MatterScreen';
import type { MatterDetail, MatterOverview } from '@/features/processos/types';
import { addDaysIso, todayIso } from '@/lib/format';
import { answerAlert, CNJ_MASKED, demands, overview, party } from '../dados/processos';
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
  within,
  type ServerRequest,
} from '../telas';

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));

const NOTHING = { items: [], nextCursor: null, total: 0 };
const ANSWERS = {
  'GET /contacts': {
    items: [
      { id: 'c1', documents: { cpf: '52998224725' } },
      { id: 'c2', documents: { cnpj: '11222333000181' } },
    ],
  },
  'GET /consultations': NOTHING,
  'GET /activities': NOTHING,
  'GET /documents': NOTHING,
  'GET /messages': [],
  'GET /comments': [],
  'GET /matters/p1/movements': NOTHING,
  'GET /matters/p1/demands': demands(),
  'GET /honoraries': NOTHING,
  'GET /expenses': NOTHING,
  'GET /follows': { following: false, followers: 1 },
  'GET /tags': [],
  'GET /captain/status': { available: false, features: {} },
};

const open = (
  data: MatterOverview | Refusal,
  { answers = {}, url = '/processos/p1', ...options } = {} as {
    answers?: Record<string, unknown>;
    url?: string;
    me?: ReturnType<typeof person>;
  },
) =>
  openScreen(
    url,
    { _layout: Stack as ComponentType, 'processos/[id]/index': MatterScreen },
    { ...ANSWERS, 'GET /matters/:id/overview': data, ...answers },
    {
      others: [
        'processos',
        'processos/[id]/editar',
        'processos/[id]/recurso',
        'processos/[id]/valor',
        'processos/[id]/andamentos/[andamento]',
        'atividades/[id]',
        'atividades/nova',
        'contatos/[id]',
        'atendimentos/[id]',
        'atendimentos/novo',
        'documentos/novo',
        'historico',
      ],
      ...options,
    },
  );

const READ_ONLY = person({ tenant: { readOnly: true } });
const NO_EDIT: Partial<MatterDetail> = { permissions: { canEdit: false, canDelete: false } };
const ready = () => screen.findByText('Dados processuais');

/** Itens do menu do cabeçalho; `choose` escolhe um deles. */
async function menu(button: 'Mais ações' | 'Adicionar ao processo', choose?: string) {
  const menus = chooseFromMenus(...(choose ? [choose] : []));
  await fireEvent.press(screen.getByLabelText(button));
  return menus.at(-1)?.options;
}

afterEach(() => jest.restoreAllMocks());

describe('visão geral', () => {
  test('mostra a capa, as partes com documento, o acesso e copia o número', async () => {
    await open(
      overview({ isImportant: true, tags: [{ id: 't1', name: 'Urgente', color: 'red' }], tagIds: ['t1'] }),
    );
    await ready();
    expect(screen.getByText('Ativo')).toBeTruthy();
    expect(screen.getByText('Importante')).toBeTruthy();
    expect(screen.getByText('Urgente')).toBeTruthy();
    expect(screen.getByText('TJSP · Procedimento Comum Cível · Ficha 0001')).toBeTruthy();
    expect(screen.getByText('2ª Vara Cível de Santos/SP')).toBeTruthy();
    expect(screen.getByText('1º Grau')).toBeTruthy();
    expect(screen.getByText('R$ 144.177,30')).toBeTruthy();
    expect(screen.getByText(/^25\/02\/2026/)).toBeTruthy();
    // O que está vazio não ocupa lugar.
    expect(screen.queryByText('Segredo de justiça')).toBeNull();
    expect(screen.queryByText('Consulta no tribunal')).toBeNull();
    expect(await screen.findByLabelText('Marina Prates, Cliente principal, 529.982.247-25')).toBeTruthy();
    expect(screen.getByLabelText('Banco Aurora S.A., 11.222.333/0001-81')).toBeTruthy();
    expect(screen.getByText('Juros abusivos em financiamento')).toBeTruthy();
    expect(screen.getByText('Todos do escritório')).toBeTruthy();
    expect(server.sent('GET /contacts')[0].query.get('ids')).toBe('c1,c2');
    expect(server.sent('GET /consultations')[0].query.get('status')).toBe('ALL');

    await fireEvent.press(screen.getByLabelText('Copiar número CNJ'));
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith(CNJ_MASKED);
    await fireEvent.press(screen.getByLabelText(/^Marina Prates, Cliente/));
    expect(screen).toHavePathname('/contatos/c1');
    expect(server.missing).toEqual([]);
  });

  test('extrajudicial não tem número, tribunal nem recurso', async () => {
    await open(
      overview({
        type: 'CASE',
        cnjNumber: null,
        cnjFormatted: null,
        court: null,
        courtDivision: null,
        actionType: null,
        instance: null,
        distributedAt: null,
        claimValue: null,
      }),
    );
    await ready();
    expect(screen.queryByText('Número CNJ')).toBeNull();
    expect(screen.queryByLabelText('Não vinculado ao tribunal')).toBeNull();
    expect(screen.getByText('Descrição e observações')).toBeTruthy();
    expect(screen.queryByLabelText('Adicionar processo relacionado')).toBeNull();
    const add = await menu('Adicionar ao processo');
    expect(add).not.toContain('Recurso');
    const more = await menu('Mais ações');
    for (const label of ['Vincular ao tribunal', 'Alterar instância atual'])
      expect(more).not.toContain(label);
  });

  test('avisa o que está atrasado e leva às atividades', async () => {
    const late = addDaysIso(todayIso(), -3);
    await open(
      overview(
        {},
        {
          nextActivities: {
            open: 7,
            done: 2,
            canceled: 1,
            overdue: 1,
            items: [
              {
                id: 'a1',
                type: 'DEADLINE',
                title: 'Manifestação sobre o laudo',
                dueDate: `${late}T00:00:00.000Z`,
                startAt: null,
                allDay: false,
                responsibleName: 'Carla Mendes',
              },
              {
                id: 'a2',
                type: 'HEARING',
                title: 'Conciliação',
                dueDate: null,
                startAt: '2027-01-14T17:00:00.000Z',
                allDay: false,
                responsibleName: 'Equipe Cível',
              },
            ],
          },
        },
      ),
    );
    await ready();
    expect(screen.getByText('1 atividade atrasada neste processo')).toBeTruthy();
    expect(screen.getByLabelText(/^Manifestação sobre o laudo, .*, atrasada, Carla Mendes$/)).toBeTruthy();
    expect(screen.getByText('14/01/2027, 14:00')).toBeTruthy();
    expect(screen.getByText('Ver todas (7)')).toBeTruthy();
    expect(screen.getByLabelText('Atividades, 10')).toBeTruthy();

    await fireEvent.press(screen.getByText('Ver atividades atrasadas'));
    expect(screen).toHavePathnameWithParams('/processos/p1?secao=atividades');
  });

  test('muitas partes ficam recolhidas até a pessoa pedir todas', async () => {
    const parties = Array.from({ length: 6 }, (_, index) =>
      party({
        id: `pt${index}`,
        contactId: `c${index}`,
        contactName: `Autora ${index + 1}`,
        isMainClient: false,
      }),
    );
    await open(overview({ parties }));
    await ready();
    expect(screen.getByText('Autor (6)')).toBeTruthy();
    expect(screen.queryByText('Autora 5')).toBeNull();
    await fireEvent.press(screen.getByText('Ver todas as partes (6)'));
    expect(screen.getByText('Autora 6')).toBeTruthy();
    await fireEvent.press(screen.getByText('Mostrar menos partes'));
    expect(screen.queryByText('Autora 6')).toBeNull();
  });

  test('mostra principal, apensos e recursos, e liga o acompanhamento de um recurso', async () => {
    const answers = { 'POST /matters/p1/instances/i1/monitor': { id: 'i1', isMonitored: true } };
    await open(
      overview(
        {},
        {
          attachments: {
            parent: { id: 'p9', title: 'Ação principal', type: 'LAWSUIT', status: 'ACTIVE' },
            children: [{ id: 'p8', title: 'Cautelar', type: 'LAWSUIT', status: 'CLOSED' }],
          },
          instances: {
            items: [
              {
                id: 'i1',
                kind: 'APPEAL',
                parentId: null,
                instance: 'SECOND',
                courtId: 'tj',
                court: { id: 'tj', code: 'TJSP', name: 'Tribunal' },
                cnjNumber: '20001234520258260200',
                status: 'ACTIVE',
                isMonitored: false,
              },
              {
                id: 'i2',
                kind: 'INCIDENT',
                parentId: null,
                instance: 'FIRST',
                courtId: null,
                cnjNumber: null,
                status: 'SUSPENDED',
                isMonitored: false,
              },
            ],
          },
        },
      ),
      { answers },
    );
    await ready();
    expect(screen.getByText('Processos relacionados (4)')).toBeTruthy();
    expect(screen.getByText('Recurso · 2º Grau')).toBeTruthy();
    expect(screen.getByText('2000123-45.2025.8.26.0200 · TJSP')).toBeTruthy();
    expect(screen.getByText('Acompanhamento pausado')).toBeTruthy();
    expect(screen.queryByText(/cota/)).toBeNull();
    // Sem número não há o que acompanhar: só um botão.
    expect(screen.getAllByLabelText('Ativar acompanhamento')).toHaveLength(1);
    await fireEvent.press(screen.getByLabelText('Ativar acompanhamento'));
    expect(await screen.findByText('Acompanhamento ativado.')).toBeTruthy();
    expect(server.sent('POST /matters/p1/instances/i1/monitor')).toHaveLength(1);

    await fireEvent.press(screen.getByLabelText('Apenso, Cautelar, Encerrado'));
    expect(screen).toHavePathname('/processos/p8');
  });

  test('os lápis abrem o grupo certo para editar', async () => {
    await open(overview());
    await ready();
    for (const [label, group] of [
      ['Editar dados processuais', 'process'],
      ['Editar partes e envolvidos', 'parties'],
      ['Editar assunto e observações', 'notes'],
      ['Editar responsável e acesso', 'access'],
    ]) {
      await fireEvent.press(screen.getByLabelText(label));
      expect(screen).toHavePathnameWithParams(`/processos/p1/editar?grupo=${group}`);
      await act(async () => router.back());
    }
  });
});

describe('menus', () => {
  test('quem coordena tem todas as ações, e o que é criado nasce ligado ao processo e ao cliente', async () => {
    await open(overview());
    await ready();
    expect(await menu('Mais ações')).toEqual([
      'Marcar como importante',
      'Seguir',
      'Etiquetas',
      'Editar',
      'Histórico de alterações',
      'Encerrar',
      'Vincular ao tribunal',
      'Alterar instância atual',
      'Apensar outro processo a este',
      'Apensar este processo a outro',
      'Excluir',
    ]);
    const add = await menu('Adicionar ao processo', 'Prazo');
    expect(add).toEqual([
      'Prazo',
      'Audiência',
      'Tarefa',
      'Evento',
      'Andamento',
      'Atendimento',
      'Documento',
      'Recurso',
      'Desdobramento',
    ]);
    expect(screen).toHavePathnameWithParams(
      '/atividades/nova?processo=p1&processoNome=Marina+Prates+x+Banco+Aurora+S.A.&contato=c1&contatoNome=Marina+Prates&tipo=DEADLINE',
    );
  });

  test('colaborador sem edição: adiciona o que pode e não altera o processo', async () => {
    await open(overview(NO_EDIT), {
      me: person({ membership: { profile: 'COLLABORATOR', isAdmin: false, canAccessHonoraries: false } }),
    });
    await ready();
    expect(await menu('Mais ações')).toEqual(['Seguir', 'Etiquetas', 'Histórico de alterações']);
    expect(await menu('Adicionar ao processo')).toEqual([
      'Tarefa',
      'Evento',
      'Andamento',
      'Atendimento',
      'Documento',
    ]);
    expect(screen.queryByLabelText(/^Editar /)).toBeNull();
  });

  test('escritório só para consulta: sem adicionar, editar, seguir nem etiquetar', async () => {
    await open(overview(), { me: READ_ONLY });
    await ready();
    expect(screen.queryByLabelText('Adicionar ao processo')).toBeNull();
    expect(screen.queryByText('Etiquetar')).toBeNull();
    expect(screen.queryByLabelText(/^Editar /)).toBeNull();
    expect(await menu('Mais ações')).toEqual(['Histórico de alterações']);
  });

  test.each([
    [{ isMonitored: true, monitorStatus: 'LINKED' }, ['Desvincular do tribunal'], ['Vincular ao tribunal']],
    [
      { isMonitored: true, monitorStatus: 'FAILED' },
      ['Tentar vincular novamente', 'Desvincular do tribunal'],
      ['Vincular ao tribunal'],
    ],
    [{ status: 'CLOSED' }, ['Ativar'], ['Encerrar']],
    [
      { parentMatter: { id: 'p9', title: 'Principal', type: 'LAWSUIT', status: 'ACTIVE' } },
      ['Desapensar este processo'],
      ['Apensar este processo a outro'],
    ],
  ] as [Partial<MatterDetail>, string[], string[]][])('com %j', async (changes, shown, hidden) => {
    await open(overview(changes));
    await ready();
    const items = await menu('Mais ações');
    for (const label of shown) expect(items).toContain(label);
    for (const label of hidden) expect(items).not.toContain(label);
  });

  test('sem a busca nos tribunais no escritório, não oferece um vínculo que nunca seria atualizado', async () => {
    await open(overview(), { me: person({ features: { lawsuitSearch: false } }) });
    await ready();
    expect(await menu('Mais ações')).not.toContain('Vincular ao tribunal');
  });

  test.each([
    ['LINKED', 'Acompanhamento ativado. Os primeiros andamentos chegam em alguns minutos.'],
    [
      'SUSPENDED',
      'O acompanhamento está pausado porque o limite de processos acompanhados foi atingido. Ele volta quando houver vaga.',
    ],
    ['FAILED', 'Processo não localizado no tribunal. Vamos tentar de novo automaticamente.'],
  ])('vincular com resultado %s', async (monitorStatus, message) => {
    await open(overview(), { answers: { 'POST /matters/p1/monitor': { monitorStatus } } });
    await ready();
    answerAlert('Vincular');
    await menu('Mais ações', 'Vincular ao tribunal');
    expect(await screen.findByText(message)).toBeTruthy();
  });

  test('sem vaga para vincular, o aviso não fala em plano', async () => {
    await open(overview(), {
      answers: {
        'POST /matters/p1/monitor': new Refusal(402, 'PLAN_LIMIT_REACHED', 'Faça o upgrade do seu plano.'),
      },
    });
    await ready();
    answerAlert('Vincular');
    await menu('Mais ações', 'Vincular ao tribunal');
    expect(
      await screen.findByText(
        'O escritório atingiu o limite de processos acompanhados. Fale com o administrador.',
      ),
    ).toBeTruthy();
  });

  test('muda a instância atual ao escolher na folha', async () => {
    await open(overview(), { answers: { 'PATCH /matters/p1/current-instance': {} } });
    await ready();
    await menu('Mais ações', 'Alterar instância atual');
    await fireEvent.press(await screen.findByLabelText('Superior'));
    expect(await screen.findByText('Instância atual alterada.')).toBeTruthy();
    expect(server.sent('PATCH /matters/p1/current-instance')[0].body).toEqual({ instance: 'SUPERIOR' });
  });

  test('apensa outro processo, sem oferecer o próprio', async () => {
    await open(overview(), {
      answers: {
        'GET /suggest': [
          { id: 'p1', label: 'Este mesmo processo' },
          { id: 'p7', label: 'Execução de título', sublabel: 'Ficha 0007' },
        ],
        'POST /matters/p1/attach': {},
      },
    });
    await ready();
    await menu('Mais ações', 'Apensar outro processo a este');
    await fireEvent.press(await screen.findByLabelText(/^Processo a ser apensado/));
    expect(await screen.findByText('Execução de título')).toBeTruthy();
    expect(screen.queryByText('Este mesmo processo')).toBeNull();
    await fireEvent.press(screen.getByText('Execução de título'));
    await fireEvent.press(screen.getByLabelText('Apensar'));
    expect(await screen.findByText('Apenso registrado.')).toBeTruthy();
    expect(server.sent('POST /matters/p1/attach')[0].body).toEqual({ childId: 'p7' });
  });

  test('leva este processo para outro, como apenso', async () => {
    await open(overview(), {
      answers: {
        'GET /suggest': [{ id: 'p7', label: 'Execução de título' }],
        'POST /matters/p1/attach-to': {},
      },
    });
    await ready();
    await menu('Mais ações', 'Apensar este processo a outro');
    await fireEvent.press(await screen.findByLabelText(/^Processo principal/));
    await fireEvent.press(await screen.findByText('Execução de título'));
    await fireEvent.press(screen.getByLabelText('Apensar'));
    expect(await screen.findByText('Apenso registrado.')).toBeTruthy();
    expect(server.sent('POST /matters/p1/attach-to')[0].body).toEqual({ parentId: 'p7' });
  });

  test('desvincular devolve a vaga: o total de processos acompanhados do escritório é lido de novo', async () => {
    let asked = 0;
    await open(overview({ isMonitored: true, monitorStatus: 'LINKED' }), {
      answers: {
        'DELETE /matters/p1/monitor': {},
        'GET /auth/me': () => {
          asked += 1;
          return ME;
        },
      },
    });
    await ready();
    const before = asked;
    answerAlert('Desvincular do tribunal');
    await menu('Mais ações', 'Desvincular do tribunal');
    await waitFor(() => expect(asked).toBe(before + 1));
  });

  test.each([
    ['Ativar', { status: 'CLOSED' }, 'POST /matters/p1/reopen', 'O processo foi ativado.', null],
    [
      'Desvincular do tribunal',
      { isMonitored: true, monitorStatus: 'LINKED' },
      'DELETE /matters/p1/monitor',
      'Acompanhamento automático interrompido.',
      'Desvincular do tribunal',
    ],
    [
      'Desapensar este processo',
      { parentMatter: { id: 'p9', title: 'Principal', type: 'LAWSUIT', status: 'ACTIVE' } },
      'DELETE /matters/p1/attach',
      'Processo desapensado.',
      null,
    ],
  ] as [string, Partial<MatterDetail>, string, string, string | null][])(
    '%s envia o pedido certo e avisa',
    async (label, changes, route, message, confirmation) => {
      await open(overview(changes), { answers: { [route]: {} } });
      await ready();
      // Só desvincular pergunta antes, como no web.
      const alert = answerAlert(confirmation ?? 'Nenhum');
      await menu('Mais ações', label);
      expect(await screen.findByText(message)).toBeTruthy();
      expect(server.sent(route)).toHaveLength(1);
      expect(alert).toHaveBeenCalledTimes(confirmation ? 1 : 0);
    },
  );

  test('exclui depois de confirmar, com o que acontece de verdade, e volta', async () => {
    await open(overview(), { answers: { 'DELETE /matters/p1': undefined }, url: '/processos' });
    await act(async () => router.push('/processos/p1' as Href));
    await ready();
    const alert = answerAlert('Excluir processo');
    await menu('Mais ações', 'Excluir');
    const [title, message] = alert.mock.calls[0];
    expect(title).toBe('Excluir Marina Prates x Banco Aurora S.A.?');
    expect(message).toContain(`CNJ ${CNJ_MASKED}.`);
    expect(message).toContain('O processo fica na Lixeira por 30 dias.');
    expect(message).not.toContain('Não é possível desfazer');
    await waitFor(() => expect(screen).toHavePathname('/processos'));
    // Excluído, o processo não é buscado de novo.
    expect(server.sent('GET /matters/p1/overview')).toHaveLength(1);
  });

  test('com lançamentos financeiros, a exclusão é recusada e a tela fica', async () => {
    await open(overview(), {
      answers: {
        'DELETE /matters/p1': new Refusal(
          409,
          'MATTER_HAS_FINANCIAL_ENTRIES',
          'Não é possível excluir processos com lançamentos financeiros vinculados.',
        ),
      },
    });
    await ready();
    answerAlert('Excluir processo');
    await menu('Mais ações', 'Excluir');
    expect(
      await screen.findByText('Não é possível excluir processos com lançamentos financeiros vinculados.'),
    ).toBeTruthy();
    expect(screen).toHavePathname('/processos/p1');
  });
});

describe('seções e estados', () => {
  test('cada seção tem a contagem da API e abre pelo endereço', async () => {
    await open(
      overview({}, { movements: { total: 1204 }, publications: { total: 3 }, documents: { total: 12 } }),
      { url: '/processos/p1?secao=financeiro' },
    );
    expect(await screen.findByText('Valores cadastrais')).toBeTruthy();
    for (const label of ['Andamentos, 1204', 'Publicações, 3', 'Documentos, 12', 'Mensagens', 'Comentários'])
      expect(screen.getByLabelText(label)).toBeTruthy();
    expect(screen.getByLabelText('Financeiro').props.accessibilityState).toMatchObject({ selected: true });
    await fireEvent.press(screen.getByLabelText('Visão geral'));
    await ready();
    expect(screen).toHavePathnameWithParams('/processos/p1?secao=geral');
  });

  test('processo excluído ou sem acesso', async () => {
    await open(new Refusal(404, 'NOT_FOUND', 'Processo não encontrado.'));
    expect(await screen.findByText('Processo não encontrado')).toBeTruthy();
    expect(screen.getByText('Ele pode ter sido excluído ou você não tem acesso a ele.')).toBeTruthy();
    await fireEvent.press(screen.getByText('Voltar para processos'));
    expect(screen).toHavePathname('/processos');
  });

  test('sem internet, deixa tentar de novo', async () => {
    await open(overview(), { url: '/processos' });
    server.offline = true;
    await act(async () => router.push('/processos/p1' as Href));
    expect(await screen.findByText('Você está sem conexão', {}, { timeout: 15_000 })).toBeTruthy();
    server.offline = false;
    await fireEvent.press(screen.getByText('Tentar novamente'));
    await ready();
  }, 20_000);

  test('financeiro: valores, correção, edição e quem não tem acesso aos lançamentos', async () => {
    await open(overview(), {
      url: '/processos/p1?secao=financeiro',
      answers: { 'POST /matters/p1/demands/recalculate': { indexMissing: true } },
      me: person({ membership: { canAccessFinancial: false, canAccessHonoraries: false } }),
    });
    expect(await screen.findByText('Danos morais')).toBeTruthy();
    expect(screen.getByText('Data base 01/01/2025 · IPCA · Juros 1% a.m.')).toBeTruthy();
    expect(
      screen.getByText('Original R$ 10.000,00 · Provisão R$ 5.000,00 · corrigida R$ 6.175,20'),
    ).toBeTruthy();
    expect(screen.getByText('Risco possível')).toBeTruthy();
    expect(screen.queryByText('Lançamentos do escritório')).toBeNull();
    expect(server.sent('GET /honoraries')).toHaveLength(0);

    await fireEvent.press(screen.getByText('Atualizar valores'));
    expect(
      await screen.findByText(
        'Valores atualizados, exceto os que dependem de índices sem dados para o período.',
      ),
    ).toBeTruthy();
    await fireEvent.press(screen.getByLabelText(/^Danos morais, Valor corrigido/));
    expect(screen).toHavePathnameWithParams('/processos/p1/valor?demanda=d1');
  });

  test('financeiro: exclui um valor depois de confirmar', async () => {
    let items = demands().items;
    await open(overview(), {
      url: '/processos/p1?secao=financeiro',
      answers: {
        'GET /matters/p1/demands': () => demands({ items }),
        'DELETE /matters/p1/demands/:id': (_request: ServerRequest) => {
          items = [];
          return undefined;
        },
      },
    });
    const row = await screen.findByLabelText(/^Danos morais, Valor corrigido/);
    const alert = answerAlert('Excluir');
    await fireEvent(row, 'accessibilityAction', { nativeEvent: { actionName: 'Excluir valor' } });
    expect(alert.mock.calls[0][1]).toBe('A matéria "Danos morais" será excluída.');
    expect(await screen.findByText('Nenhum valor cadastrado')).toBeTruthy();
    expect(server.sent('DELETE /matters/p1/demands/d1')).toHaveLength(1);
  });

  test('financeiro: quem não edita só consulta', async () => {
    await open(overview(NO_EDIT), { url: '/processos/p1?secao=financeiro' });
    const row = await screen.findByLabelText(/^Danos morais, Valor corrigido/);
    expect(row.props.accessibilityActions).toBeUndefined();
    expect(screen.queryByText('Atualizar valores')).toBeNull();
    expect(screen.queryByLabelText('Adicionar valor')).toBeNull();
    expect(within(row).getByText('Danos morais')).toBeTruthy();
  });
});
