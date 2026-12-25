import { router, Stack } from 'expo-router';
import { listItem, page } from '../dados/atendimentos';
import { savedView } from '../dados/compartilhado';
import { answerAlert } from '../dados/processos';
import { chooseFromMenus } from '../menu';
import { act, fireEvent, openScreen, person, Refusal, screen, server, waitFor } from '../telas';
import type { SwipeAction } from '@/components/SwipeRow';
import { ConsultationsScreen } from '@/features/atendimentos/ConsultationsScreen';
import { ContactConsultationsPanel } from '@/features/atendimentos/ContactConsultationsPanel';

/** O arrasto não existe nos testes: ficam guardadas as ações que cada linha oferece ao puxar para a esquerda. */
const mockTrailing: SwipeAction[][] = [];
jest.mock('@/components/SwipeRow', () => ({
  SwipeRow: ({ trailing, children }: { trailing: SwipeAction[]; children: React.ReactNode }) => {
    mockTrailing.push(trailing);
    return children;
  },
}));

const RENT = listItem();
const PENSION = listItem({
  id: 'a2',
  subject: 'Pensão alimentícia',
  status: 'CLOSED',
  clients: [
    { id: 'c1', name: 'Marina Prates' },
    { id: 'c2', name: 'Otávio Lemos' },
  ],
  matter: { id: 'm1', title: 'Marina Prates x Otávio Lemos', type: 'LAWSUIT' },
  closedAt: '2026-12-18T15:00:00.000Z',
  lastNoteAt: '2026-10-02T15:00:00.000Z',
  tags: [{ id: 't1', name: 'Urgente', color: 'red' }],
});
const WAITING = listItem({
  id: 'a3',
  subject: 'Inventário da família',
  waitingOn: 'CLIENT',
  waitingSince: '2026-12-10T15:00:00.000Z',
});

const ANSWERS = {
  'GET /consultations': page([RENT, PENSION, WAITING], 9),
  'GET /saved-views': [],
  'GET /tags': [{ id: 't1', name: 'Urgente', color: 'red' }],
};

const open = (answers: Record<string, unknown> = {}, options = {}) =>
  openScreen(
    '/atendimentos',
    { atendimentos: ConsultationsScreen },
    { ...ANSWERS, ...answers },
    { others: ['atendimentos/novo', 'atendimentos/[id]'], ...options },
  );

const READ_ONLY = person({ tenant: { readOnly: true } });
const lastQuery = () => server.sent('GET /consultations').at(-1)!.query;

afterEach(() => jest.restoreAllMocks());

describe('lista de atendimentos', () => {
  test('mostra assunto, clientes, processo, espera e último registro, e abre o atendimento', async () => {
    await open();
    expect(await screen.findByText('Revisão de contrato de aluguel')).toBeTruthy();
    expect(screen.getByText('3 de 9 atendimentos')).toBeTruthy();
    expect(screen.getByText('Marina Prates, Otávio Lemos')).toBeTruthy();
    expect(screen.getByText('Marina Prates x Otávio Lemos')).toBeTruthy();
    expect(screen.getByText('Encerrado em 18/12/2026')).toBeTruthy();
    expect(screen.getByText('Aguardando o cliente')).toBeTruthy();
    expect(screen.getByText('Último registro em 02/10/2026 · Rafael Costa')).toBeTruthy();
    // A linha é lida como uma frase só, com o que no web fica na dica do selo.
    expect(
      screen.getByLabelText(/^Inventário da família, Marina Prates, Aguardando o cliente desde 10\/12\/2026/),
    ).toBeTruthy();
    expect(lastQuery().toString()).toBe('status=ACTIVE&limit=30');

    await fireEvent.press(screen.getByText('Revisão de contrato de aluguel'));
    expect(screen).toHavePathname('/atendimentos/a1');
    expect(server.missing).toEqual([]);
  });

  test('filtra pela situação e pela espera, e tira o filtro pela etiqueta dele', async () => {
    await open();
    await screen.findByText('Situação: Ativos');
    await fireEvent.press(screen.getByLabelText('Filtrar (1)'));
    await fireEvent.press(await screen.findByLabelText('Encerrados'));
    await fireEvent.press(screen.getByLabelText('Aguardando o escritório'));
    // Nada muda na lista antes de aplicar.
    expect(server.sent('GET /consultations')).toHaveLength(1);
    await fireEvent.press(screen.getByLabelText('Aplicar'));
    await waitFor(() => expect(lastQuery().toString()).toBe('status=CLOSED&waitingOn=OFFICE&limit=30'));

    await fireEvent.press(await screen.findByLabelText('Remover Situação: Encerrados'));
    await waitFor(() => expect(lastQuery().get('status')).toBe('ALL'));
    expect(lastQuery().get('waitingOn')).toBe('OFFICE');
  });

  test('"Limpar filtros" aparece com algum filtro e volta à lista como ela abre', async () => {
    await open();
    await screen.findByText('Situação: Ativos');
    expect(screen.queryByText('Limpar filtros')).toBeNull();
    await fireEvent.press(screen.getByLabelText('Meus atendimentos'));
    await waitFor(() => expect(lastQuery().get('mine')).toBe('true'));
    await fireEvent.press(await screen.findByLabelText('Remover Situação: Ativos'));
    await waitFor(() => expect(lastQuery().get('status')).toBe('ALL'));
    await fireEvent.press(await screen.findByText('Limpar filtros'));
    await waitFor(() => expect(screen.queryByText('Limpar filtros')).toBeNull());
    expect(screen.getByText('Situação: Ativos')).toBeTruthy();
    expect(screen.getByLabelText('Todos os atendimentos').props.accessibilityState.selected).toBe(true);
  });

  test('"Meus atendimentos" e as visões salvas trocam os filtros', async () => {
    await open({
      'GET /saved-views': [
        savedView({
          module: 'CONSULTATIONS',
          name: 'Encerrados do mês',
          config: { params: { status: 'CLOSED', from: '2026-12-01' } },
        }),
      ],
    });
    await fireEvent.press(await screen.findByLabelText('Meus atendimentos'));
    await waitFor(() => expect(lastQuery().get('mine')).toBe('true'));
    await fireEvent.press(await screen.findByText('Encerrados do mês'));
    await waitFor(() => expect(lastQuery().toString()).toBe('status=CLOSED&from=2026-12-01&limit=30'));
    expect(await screen.findByText('Criados a partir de 01/12/2026')).toBeTruthy();
  });

  test('encerra pela própria linha, com o aviso do web', async () => {
    await open({ 'POST /consultations/a1/close': { ...RENT, status: 'CLOSED', notes: [] } });
    const menus = chooseFromMenus('Encerrar');
    await fireEvent(await screen.findByText('Revisão de contrato de aluguel'), 'longPress');
    expect(await screen.findByText('O atendimento foi encerrado.')).toBeTruthy();
    expect(menus[0].options).toEqual([
      'Aguardando o cliente',
      'Aguardando o escritório',
      'Sem espera',
      'Encerrar',
    ]);
    expect(server.sent('POST /consultations/a1/close')).toHaveLength(1);
  });

  test('marca de quem é a vez pela própria linha, com a situação atual marcada', async () => {
    await open({ 'PUT /consultations/a3/waiting': { ...WAITING, waitingOn: null, notes: [] } });
    const menus = chooseFromMenus('Sem espera');
    await fireEvent(await screen.findByText('Inventário da família'), 'longPress');
    expect(await screen.findByText('Espera retirada.')).toBeTruthy();
    expect(menus[0].selected).toBe('Aguardando o cliente');
    expect(server.sent('PUT /consultations/a3/waiting')[0].body).toEqual({ waitingOn: null });
  });

  test('ao arrastar a linha, "A vez" pergunta para qual das outras situações mudar', async () => {
    await open({
      'GET /consultations': page([WAITING]),
      'PUT /consultations/a3/waiting': { ...WAITING, waitingOn: 'OFFICE', notes: [] },
    });
    await screen.findByText('Inventário da família');
    expect(mockTrailing.at(-1)!.map(({ label }) => label)).toEqual(['A vez', 'Encerrar']);
    const alert = answerAlert('Aguardando o escritório');
    await act(async () => mockTrailing.at(-1)![0].onPress());
    const [title, , buttons] = alert.mock.lastCall!;
    expect(title).toBe('De quem é a vez');
    expect(buttons?.map(({ text }) => text)).toEqual(['Aguardando o escritório', 'Sem espera', 'Cancelar']);
    expect(await screen.findByText('Marcado como “Aguardando o escritório”.')).toBeTruthy();
    expect(server.sent('PUT /consultations/a3/waiting')[0].body).toEqual({ waitingOn: 'OFFICE' });
  });

  test('o atendimento encerrado só se reabre', async () => {
    await open();
    const menus = chooseFromMenus();
    await fireEvent(await screen.findByText('Pensão alimentícia'), 'longPress');
    expect(menus[0].options).toEqual(['Reabrir']);
  });

  test('sem nenhum atendimento no escritório, convida a adicionar o primeiro', async () => {
    await open({ 'GET /consultations': page([]) });
    expect(await screen.findByText('Agilize e organize seus atendimentos')).toBeTruthy();
    expect(screen.queryByLabelText('Pesquisar atendimentos')).toBeNull();
    await fireEvent.press(screen.getByText('Adicionar atendimento'));
    expect(screen).toHavePathname('/atendimentos/novo');
  });

  test('com atendimentos fora do filtro, diz que o filtro não achou nada', async () => {
    await open({ 'GET /consultations': page([], 9) });
    expect(await screen.findByText('Nenhum atendimento encontrado')).toBeTruthy();
    expect(screen.getByText('Verifique os filtros selecionados.')).toBeTruthy();
  });

  test('uma falha do servidor explica e deixa tentar de novo', async () => {
    await open({ 'GET /consultations': new Refusal(400, 'ERRO', 'Filtro inválido.') });
    expect(await screen.findByText('Filtro inválido.')).toBeTruthy();
    server.on({ 'GET /consultations': page([RENT]) });
    await fireEvent.press(screen.getByText('Tentar novamente'));
    expect(await screen.findByText('Revisão de contrato de aluguel')).toBeTruthy();
  });

  test('escritório só para consulta não oferece adicionar nem alterar', async () => {
    await open({}, { me: READ_ONLY });
    const menus = chooseFromMenus();
    await fireEvent(await screen.findByText('Revisão de contrato de aluguel'), 'longPress');
    expect(menus).toEqual([]);
    expect(screen.queryByLabelText('Adicionar atendimento')).toBeNull();
  });
});

describe('atendimentos do contato', () => {
  const Panel = () => <ContactConsultationsPanel contact={{ id: 'c1', label: 'Marina Prates' }} />;
  const ROUTE = 'GET /contacts/c1/related/consultations';
  const openPanel = (rows: unknown, options = {}) =>
    openScreen(
      '/painel',
      // Numa pilha, como no app: a ficha continua montada por trás do atendimento.
      { _layout: Stack, painel: Panel },
      { [ROUTE]: rows },
      { others: ['atendimentos/novo', 'atendimentos/[id]'], ...options },
    );

  test('mostra os do contato e abre o atendimento', async () => {
    await openPanel([
      { ...RENT, lastNoteAt: null, createdAt: '2026-12-14T13:05:00.000Z' },
      { ...PENSION, responsibleName: null },
    ]);
    expect(await screen.findByText('Revisão de contrato de aluguel')).toBeTruthy();
    // Sem registro, vale o dia da criação, como no web.
    expect(screen.getByText('Último registro em 14/12/2026')).toBeTruthy();
    expect(screen.getByText('Responsável: Rafael Costa')).toBeTruthy();
    expect(screen.getByText('Encerrado')).toBeTruthy();
    await fireEvent.press(screen.getByText('Pensão alimentícia'));
    expect(screen).toHavePathname('/atendimentos/a2');
    expect(server.missing).toEqual([]);
  });

  test('na volta, minutos depois, mostra o que mudou enquanto a pessoa estava em outra tela', async () => {
    await openPanel([RENT]);
    await fireEvent.press(await screen.findByText('Revisão de contrato de aluguel'));
    expect(screen).toHavePathname('/atendimentos/a1');
    server.on({ [ROUTE]: [{ ...RENT, status: 'CLOSED' }] });
    const now = Date.now();
    jest.spyOn(Date, 'now').mockReturnValue(now + 120_000);
    await act(async () => router.back());
    expect(await screen.findByText('Encerrado')).toBeTruthy();
  });

  test('"Adicionar atendimento" abre o formulário já ligado ao contato', async () => {
    await openPanel([]);
    expect(await screen.findByText('Nenhum atendimento encontrado')).toBeTruthy();
    await fireEvent.press(screen.getByText('Adicionar atendimento'));
    expect(screen).toHavePathnameWithParams('/atendimentos/novo?contato=c1&contatoNome=Marina+Prates');
  });

  test('escritório só para consulta não oferece adicionar', async () => {
    await openPanel([RENT], { me: READ_ONLY });
    expect(await screen.findByText('Revisão de contrato de aluguel')).toBeTruthy();
    expect(screen.queryByText('Adicionar atendimento')).toBeNull();
  });
});
