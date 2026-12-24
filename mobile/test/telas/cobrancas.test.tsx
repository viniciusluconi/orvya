import { Stack } from 'expo-router';
import { Share } from 'react-native';
import {
  CARNET_ROW,
  charge,
  CHARGE_ACCOUNTS,
  CHARGING,
  chargesPage,
  DISPUTED,
  PAID,
  PLAIN_INFO,
} from '../dados/cobrancas';
import { account, answerAlert, freezeToday, pick } from '../dados/financeiro';
import { chooseFromMenus, openedMenus } from '../menu';
import { fireEvent, openScreen, person, Refusal, screen, server, waitFor } from '../telas';
import { ChargesScreen } from '@/features/cobrancas/ChargesScreen';
import { ContactChargesPanel } from '@/features/cobrancas/ContactChargesPanel';

const ONE_ACCOUNT = { ...CHARGE_ACCOUNTS, 'GET /financial/accounts': [CHARGING] };
const LISTS = {
  'GET /financial/charges': chargesPage([charge(), PAID, DISPUTED, CARNET_ROW]),
  // A leitura nova, pedida ao puxar a tela, passa por esta rota.
  'GET /financial/charges/summary': {},
};
const others = ['cobrancas/nova', 'cobrancas/[id]', 'agenda'];
const open = (answers: Record<string, unknown> = ONE_ACCOUNT, options = {}) =>
  openScreen(
    '/cobrancas',
    // "Adicionar cobrança" fica na barra de navegação da pilha.
    { _layout: Stack, 'cobrancas/index': ChargesScreen },
    { ...LISTS, ...answers },
    { others, ...options },
  );

const queries = (route = 'GET /financial/charges') =>
  server.sent(route).map(({ query }) => Object.fromEntries(query));
const ALL = { accountId: 'a-1', sort: 'created', dir: 'desc', pageSize: '30', page: '1' };
const READ_ONLY = { me: person({ tenant: { readOnly: true } }) };

beforeEach(freezeToday);
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test('uma falha mostra o motivo, sem o nome do serviço, e tenta de novo', async () => {
  await open({
    ...ONE_ACCOUNT,
    'GET /financial/charges': new Refusal(422, 'EFI_ERRO', 'Conta com pendência na Efí Bank.'),
  });
  expect(
    await screen.findByText('O serviço de cobrança não respondeu agora. Tente novamente em instantes.'),
  ).toBeTruthy();
  expect(screen.queryByText(/ef[ií]/i)).toBeNull();
  server.on(LISTS);
  await fireEvent.press(screen.getByText('Tentar novamente'));
  expect(await screen.findByText('Otávio Lemos')).toBeTruthy();
});

describe('lista', () => {
  test('cobranças e carnês com quem paga, quando vence, valor e situação, sem termos técnicos', async () => {
    await open();
    expect(
      await screen.findByLabelText(
        'Marina Duarte, R$ 1.250,00, Aguardando pagamento, Honorários de dezembro, Vence em 27/12/2026',
      ),
    ).toBeTruthy();
    expect(screen.getByLabelText(/^Otávio Lemos.*Recebida.*Paga em 21\/12\/2026$/)).toBeTruthy();
    expect(screen.getByLabelText(/^Padaria Sol Nascente.*Contestada pelo cliente/)).toBeTruthy();
    expect(
      screen.getByLabelText(
        'Marina Duarte, R$ 900,00, Em dia, Assessoria mensal, Carnê · 1 de 3 pagas · próxima em 15/01/2027',
      ),
    ).toBeTruthy();
    expect(screen.getByText('4 cobranças · R$ 3.400,00')).toBeTruthy();
    // Com uma conta só não há o que escolher.
    expect(screen.queryByLabelText(/^Conta: /)).toBeNull();
    expect(screen.queryByText(/asaas|ef[ií]|chargeback|sandbox/i)).toBeNull();
    expect(queries()).toEqual([ALL]);
    expect(server.missing).toEqual([]);
  });

  test('abre a cobrança e o carnê, cada um com a conta', async () => {
    await open();
    await fireEvent.press(await screen.findByLabelText(/^Otávio Lemos/));
    expect(screen).toHavePathname('/cobrancas/pay_2');
    expect(screen).toHaveSearchParams({ id: 'pay_2', conta: 'a-1' });
  });

  test('o carnê abre pelo número dele', async () => {
    await open();
    await fireEvent.press(await screen.findByLabelText(/^Marina Duarte.*Carnê/));
    expect(screen).toHaveSearchParams({ id: '77', conta: 'a-1', tipo: 'carne' });
  });

  test('pesquisa e filtra, e "Origem" só aparece na conta que a informa', async () => {
    await open(CHARGE_ACCOUNTS);
    await fireEvent.changeText(await screen.findByLabelText('Pesquisar cobranças'), 'marina');
    await fireEvent.press(screen.getByLabelText('Filtrar'));
    expect(screen.queryByLabelText('Origem')).toBeNull();
    await fireEvent.press(await screen.findByLabelText('Forma de pagamento'));
    await pick('Pix');
    await fireEvent.press(screen.getByLabelText('Exibir'));
    await pick('Minhas cobranças');
    await fireEvent.press(screen.getByText('Aplicar'));
    await waitFor(() =>
      expect(queries().at(-1)).toEqual({ ...ALL, q: 'marina', billingType: 'PIX', mine: 'true' }),
    );
    expect(screen.getByLabelText('Filtrar (2)')).toBeTruthy();
    // Outra conta começa sem os filtros desta.
    chooseFromMenus('Conta de carnês');
    await fireEvent.press(screen.getByLabelText('Conta: Conta principal'));
    expect(openedMenus.at(-1)).toMatchObject({
      options: ['Conta principal', 'Conta de carnês'],
      selected: 'Conta principal',
    });
    await waitFor(() => expect(queries().at(-1)).toEqual({ ...ALL, accountId: 'a-2' }));
    await fireEvent.press(screen.getByLabelText('Filtrar'));
    expect(await screen.findByLabelText('Origem')).toBeTruthy();
  });

  test('filtra pela situação e pelo mês do vencimento, e puxar renova a leitura desse período', async () => {
    const december = { from: '2026-12-01', to: '2026-12-31' };
    await open();
    await fireEvent.press(await screen.findByLabelText('Filtrar'));
    await fireEvent.press(await screen.findByLabelText('Situação'));
    await pick('Vencidas');
    await fireEvent.press(screen.getByLabelText('Vencimento'));
    await pick('Este mês');
    await fireEvent.press(screen.getByText('Aplicar'));
    await waitFor(() => expect(queries().at(-1)).toEqual({ ...ALL, ...december, status: 'OVERDUE' }));
    expect(screen.getByText('Situação: Vencidas')).toBeTruthy();
    expect(screen.getByText('Vencimento: Este mês')).toBeTruthy();
    await fireEvent(screen.getByTestId('cobrancas'), 'refresh');
    await waitFor(() =>
      expect(queries('GET /financial/charges/summary')).toEqual([
        { accountId: 'a-1', ...december, fresh: 'true' },
      ]),
    );
  });

  test('continua na página seguinte até o total', async () => {
    const page = (number: number) =>
      Array.from({ length: 30 }, (_, index) => charge({ id: `c-${number}-${index}` }));
    await open({
      ...ONE_ACCOUNT,
      'GET /financial/charges': ({ query }: { query: URLSearchParams }) =>
        chargesPage(page(Number(query.get('page'))), { total: 45 }),
    });
    const list = await screen.findByText('45 cobranças · R$ 3.400,00');
    expect(list).toBeTruthy();
    await waitFor(() => expect(screen.getAllByLabelText(/^Marina Duarte/).length).toBeGreaterThan(5));
    await fireEvent(screen.getByTestId('cobrancas'), 'endReached');
    await waitFor(() => expect(queries().map((query) => query.page)).toEqual(['1', '2']));
    await fireEvent(screen.getByTestId('cobrancas'), 'endReached');
    expect(queries()).toHaveLength(2);
  });

  test('puxar pede uma leitura nova antes de buscar de novo', async () => {
    await open();
    await screen.findByText('Otávio Lemos');
    await fireEvent(screen.getByTestId('cobrancas'), 'refresh');
    await waitFor(() => expect(queries()).toHaveLength(2));
    expect(queries('GET /financial/charges/summary')).toEqual([{ accountId: 'a-1', fresh: 'true' }]);
  });

  test('compartilha pelo menu da linha com a mensagem do web', async () => {
    await open();
    const share = jest
      .spyOn(Share, 'share')
      .mockResolvedValue({ action: 'sharedAction', activityType: undefined });
    chooseFromMenus('Compartilhar');
    await fireEvent(await screen.findByLabelText(/^Marina Duarte.*1.250,00/), 'longPress');
    expect(openedMenus).toMatchObject([{ options: ['Compartilhar', 'Cancelar'], destructive: ['Cancelar'] }]);
    expect(share.mock.calls[0][0]).toMatchObject({
      message: expect.stringContaining('https://pagar.exemplo.com.br/i/1'),
    });
    // A paga não tem o que mandar nem cancelar.
    expect(screen.getByLabelText(/^Otávio Lemos/).props.accessibilityActions).toBeUndefined();
  });

  test('cancela uma cobrança e um carnê, cada um pela própria rota', async () => {
    await open({
      ...ONE_ACCOUNT,
      'DELETE /financial/charges/pay_1': undefined,
      'POST /financial/charges/carnets/77/cancel': {},
    });
    const asked = answerAlert('Cancelar cobrança');
    const cancel = { nativeEvent: { actionName: 'Cancelar' } };
    await fireEvent(await screen.findByLabelText(/^Marina Duarte.*1.250,00/), 'accessibilityAction', cancel);
    expect(await screen.findByText('Cobrança cancelada.')).toBeTruthy();
    expect(asked).toEqual([
      'Cancelar cobrança? O boleto deixa de valer. Um boleto já impresso ainda pode ser pago.',
    ]);
    expect(Object.fromEntries(server.sent('DELETE /financial/charges/pay_1')[0].query)).toEqual({
      accountId: 'a-1',
    });
    answerAlert('Cancelar carnê');
    await fireEvent(screen.getByLabelText(/^Marina Duarte.*Carnê/), 'accessibilityAction', cancel);
    expect(await screen.findByText('Carnê cancelado.')).toBeTruthy();
    expect(server.sent('POST /financial/charges/carnets/77/cancel')[0].body).toEqual({ accountId: 'a-1' });
  });

  test('só para consulta: sem adicionar nem cancelar, mas compartilhar continua', async () => {
    await open(ONE_ACCOUNT, READ_ONLY);
    const row = await screen.findByLabelText(/^Marina Duarte.*1.250,00/);
    expect(row.props.accessibilityActions).toEqual([{ name: 'Compartilhar', label: 'Compartilhar' }]);
    expect(screen.queryByLabelText('Adicionar cobrança')).toBeNull();
  });

  test('adiciona na conta aberta', async () => {
    await open();
    await fireEvent.press(await screen.findByLabelText('Adicionar cobrança'));
    expect(screen).toHavePathname('/cobrancas/nova');
    expect(screen).toHaveSearchParams({ conta: 'a-1' });
  });
});

describe('sem o que listar', () => {
  test('nenhuma conta emite cobranças: explica, sem levar a uma configuração', async () => {
    await open({ 'GET /financial/accounts': [account()] });
    expect(await screen.findByText('Nenhuma conta emite cobranças')).toBeTruthy();
    expect(
      screen.getByText('O administrador do escritório pode ativar as cobranças pelo computador.'),
    ).toBeTruthy();
    expect(screen.queryByLabelText('Adicionar cobrança')).toBeNull();
    expect(server.sent('GET /financial/charges')).toEqual([]);
  });

  test('conta que ainda não emitiu nada', async () => {
    await open({ ...ONE_ACCOUNT, 'GET /financial/charges': chargesPage([]) });
    expect(await screen.findByText('Nenhuma cobrança emitida')).toBeTruthy();
    await fireEvent.press(screen.getByText('Adicionar cobrança'));
    expect(screen).toHavePathname('/cobrancas/nova');
  });

  test('filtro sem resultado', async () => {
    await open({ ...ONE_ACCOUNT, 'GET /financial/charges': chargesPage([], { existing: 9 }) });
    expect(await screen.findByText('Nenhuma cobrança encontrada')).toBeTruthy();
  });

  test('quem não tem o financeiro vê a explicação', async () => {
    await open(ONE_ACCOUNT, { me: person({ membership: { canAccessFinancial: false } as never }) });
    expect(
      await screen.findByText(
        'Você não tem permissão para acessar as cobranças. Solicite ao administrador do escritório.',
      ),
    ).toBeTruthy();
    expect(server.sent('GET /financial/accounts')).toEqual([]);
  });

  test('contas que não carregam podem ser buscadas de novo', async () => {
    await open({ ...ONE_ACCOUNT, 'GET /financial/accounts': new Refusal(400, 'ERRO', 'Falhou.') });
    expect(await screen.findByText('Não foi possível consultar as contas de cobrança.')).toBeTruthy();
    server.on(ONE_ACCOUNT);
    await fireEvent.press(screen.getByText('Tentar novamente'));
    expect(await screen.findByText('Otávio Lemos')).toBeTruthy();
  });

  test('a conta de teste é avisada em palavras comuns', async () => {
    await open({
      ...ONE_ACCOUNT,
      'GET /financial/accounts/a-1/charge-provider': { ...PLAIN_INFO, environment: 'SANDBOX' },
    });
    expect(await screen.findByText('Conta de teste — cobranças sem valor real')).toBeTruthy();
  });
});

describe('cobranças de um contato', () => {
  const openPanel = (data: unknown) =>
    openScreen(
      '/contato',
      { contato: () => <ContactChargesPanel contactId="p-marina" /> },
      { 'GET /financial/charges/contacts/p-marina': data },
      { others: ['cobrancas/index', 'cobrancas/[id]'] },
    );
  const ACCOUNTS = [
    { id: 'a-1', name: 'Conta principal', provider: 'ASAAS' },
    { id: 'a-2', name: 'Conta de carnês', provider: 'EFI' },
  ];

  test('de todas as contas, com o nome da conta em cada uma', async () => {
    await openPanel({
      items: [
        { ...charge(), accountId: 'a-1', accountName: 'Conta principal' },
        { ...CARNET_ROW, accountId: 'a-2', accountName: 'Conta de carnês' },
      ],
      accounts: ACCOUNTS,
    });
    expect(
      await screen.findByLabelText(
        'Honorários de dezembro, R$ 1.250,00, Aguardando pagamento, Boleto Bancário · Conta principal, Vence em 27/12/2026',
      ),
    ).toBeTruthy();
    await fireEvent.press(screen.getByLabelText(/^Assessoria mensal.*Conta de carnês/));
    expect(screen).toHavePathname('/cobrancas/77');
    expect(screen).toHaveSearchParams({ id: '77', conta: 'a-2', tipo: 'carne' });
    expect(server.missing).toEqual([]);
  });

  test('uma conta que não respondeu é avisada, e as outras aparecem', async () => {
    await openPanel({
      items: [{ ...charge(), accountId: 'a-1', accountName: 'Conta principal' }],
      accounts: [ACCOUNTS[0], { ...ACCOUNTS[1], error: 'Falha no provedor.' }],
    });
    expect(await screen.findByText('A conta Conta de carnês não respondeu')).toBeTruthy();
    expect(screen.getByText('Honorários de dezembro')).toBeTruthy();
    expect(screen.queryByText(/provedor/i)).toBeNull();
    await fireEvent.press(screen.getByText('Abrir Cobranças'));
    expect(screen).toHavePathname('/cobrancas');
  });

  test('sem cobranças e sem conta que as emita', async () => {
    await openPanel({ items: [], accounts: ACCOUNTS });
    expect(await screen.findByText('Nenhuma cobrança vinculada')).toBeTruthy();
  });

  test('sem conta que emita cobranças', async () => {
    await openPanel({ items: [], accounts: [] });
    expect(await screen.findByText('Nenhuma conta emite cobranças')).toBeTruthy();
    expect(screen.queryByText('Abrir Cobranças')).toBeNull();
  });
});
