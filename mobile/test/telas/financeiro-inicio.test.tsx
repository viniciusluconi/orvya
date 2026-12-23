import { ScrollView } from 'react-native';
import { fireEvent, openScreen, person, Refusal, screen, server, waitFor } from '../telas';
import { account, ACCOUNTS, BANK, freezeToday, page } from '../dados/financeiro';
import { FinancialOverview } from '@/features/financeiro/FinancialOverview';
import { storage } from '@/lib/storage';

const Home = () => (
  <ScrollView>
    <FinancialOverview />
  </ScrollView>
);
const open = (answers: Record<string, unknown> = {}, options = {}) =>
  openScreen(
    '/inicio',
    { inicio: Home },
    { 'GET /financial/accounts': ACCOUNTS, 'GET /financial/entries': page([]), ...answers },
    { others: ['financeiro', 'cobrancas'], ...options },
  );

const group = (value: string, netValue: string, count: number) => ({ value, netValue, count });
const SUMMARY = {
  groups: {
    RECEIVED: group('300.00', '295.50', 2),
    CONFIRMED: group('0.00', '0.00', 0),
    PENDING: group('100.00', '100.00', 1),
    OVERDUE: group('0.00', '0.00', 0),
  },
};
const KEY = 'financeiro.inicio.u-carla.t-silva';

beforeEach(() => {
  freezeToday();
  storage.remove(KEY);
});
afterEach(() => jest.useRealTimers());

test('os valores começam escondidos, na tela e na leitura em voz alta', async () => {
  await open();
  expect(await screen.findByLabelText('Saldo: valor oculto, 2 contas')).toBeTruthy();
  expect(screen.getByLabelText('A pagar: valor oculto, 1 lançamento')).toBeTruthy();
  expect(screen.getAllByText('R$ ••••••')).toHaveLength(4);
  expect(screen.queryByText(/\d,\d\d/)).toBeNull();
  // O Financeiro é sempre o mês corrente.
  expect(Object.fromEntries(server.sent('GET /financial/entries')[0].query)).toEqual({
    from: '2026-12-01',
    to: '2026-12-31',
    limit: '1',
  });
  expect(server.missing).toEqual([]);
});

test('mostrar os valores fica guardado para a próxima vez', async () => {
  await open();
  await screen.findByLabelText('Saldo: valor oculto, 2 contas');
  await fireEvent.press(screen.getByLabelText('Mostrar valores em reais'));
  expect(screen.getByLabelText('Saldo: R$ 1.299,90, R$ 1.800,10 previsto')).toBeTruthy();
  expect(screen.getByLabelText('Realizado: R$ 320,50, 1 lançamento')).toBeTruthy();
  expect(storage.get(KEY)).toEqual({ topic: 'FINANCIAL', period: 'WEEK', visible: true });
  await fireEvent.press(screen.getByLabelText('Ocultar valores em reais'));
  expect(screen.getByLabelText('Saldo: valor oculto, 2 contas')).toBeTruthy();
});

test('o previsto só aparece quando difere do saldo', async () => {
  storage.set(KEY, { visible: true });
  await open({
    'GET /financial/accounts': [account({ balance: '1500.00', forecastBalance: '1500' })],
  });
  expect(await screen.findByLabelText('Saldo: R$ 1.500,00, 1 conta')).toBeTruthy();
});

test('cobranças: soma as contas que emitem no período escolhido', async () => {
  storage.set(KEY, { topic: 'CHARGES', visible: true });
  const second = account({ id: 'a-2', name: 'Outra conta', chargeEnabled: true });
  const closed = account({ id: 'a-3', name: 'Conta fechada', chargeEnabled: true, isActive: false });
  await open({
    'GET /financial/accounts': [account(), BANK, second, closed],
    'GET /financial/charges/summary': SUMMARY,
  });
  expect(await screen.findByLabelText('Recebidas: R$ 600,00, R$ 591,00 líquido')).toBeTruthy();
  expect(screen.getByLabelText('Aguardando pagamento: R$ 200,00, 2 cobranças')).toBeTruthy();
  const queries = () =>
    server.sent('GET /financial/charges/summary').map(({ query }) => Object.fromEntries(query));
  // Semana de domingo a sábado.
  expect(queries()).toEqual(
    ['a-banco', 'a-2'].map((accountId) => ({ accountId, from: '2026-12-20', to: '2026-12-26' })),
  );
  await fireEvent.press(screen.getByLabelText('Dia'));
  await waitFor(() => expect(queries().at(-1)).toMatchObject({ from: '2026-12-22', to: '2026-12-22' }));
  await fireEvent.press(await screen.findByLabelText(/^Recebidas: R/));
  expect(screen).toHavePathname('/cobrancas');
});

test('sem conta que emita, explica sem nomes de serviços', async () => {
  await open({ 'GET /financial/accounts': [account()] });
  await screen.findByLabelText('Saldo: valor oculto, 1 conta');
  await fireEvent.press(screen.getByLabelText('Cobranças'));
  expect(await screen.findByText('Nenhuma conta emite cobranças')).toBeTruthy();
  expect(screen.queryByLabelText('Mostrar valores em reais')).toBeNull();
  expect(screen.queryByText('Semana')).toBeNull();
});

test('na falha, busca de novo só o que faltou', async () => {
  await open({ 'GET /financial/entries': new Refusal(422, 'ERRO', 'Falha ao somar.') });
  expect(await screen.findByText('Não foi possível carregar o financeiro.')).toBeTruthy();
  expect(screen.getByText('Falha ao somar.')).toBeTruthy();
  server.on({ 'GET /financial/entries': page([]) });
  await fireEvent.press(screen.getByText('Tentar novamente'));
  expect(await screen.findByLabelText('Saldo: valor oculto, 2 contas')).toBeTruthy();
  expect(server.sent('GET /financial/accounts')).toHaveLength(1);
});

test('os indicadores levam às contas e aos lançamentos', async () => {
  await open();
  await fireEvent.press(await screen.findByLabelText('Saldo: valor oculto, 2 contas'));
  expect(screen).toHavePathname('/financeiro');
  expect(screen).toHaveSearchParams({ aba: 'contas' });
});

test('quem não tem o financeiro não vê o bloco, e nada é consultado', async () => {
  await open({}, { me: person({ membership: { isAdmin: false, canAccessFinancial: false } as never }) });
  await waitFor(() => expect(screen).toHavePathname('/inicio'));
  expect(screen.queryByText('Financeiro')).toBeNull();
  expect(server.requests).toEqual([]);
});
