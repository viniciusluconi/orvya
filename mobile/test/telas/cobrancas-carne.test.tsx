import * as Clipboard from 'expo-clipboard';
import { Stack } from 'expo-router';
import { carnet, CHARGE_ACCOUNTS, detail, parcel } from '../dados/cobrancas';
import { answerAlert, freezeToday } from '../dados/financeiro';
import { fireEvent, openScreen, person, screen, server } from '../telas';
import { ChargeScreen } from '@/features/cobrancas/ChargeScreen';
import * as files from '@/lib/files';

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));

const PATH = '/cobrancas/77?conta=a-2&tipo=carne';
const ROUTE = 'GET /financial/charges/carnets/77';

const open = (path: string, answers: Record<string, unknown> = {}, options = {}) =>
  openScreen(
    path,
    { _layout: Stack, 'cobrancas/[id]': ChargeScreen },
    { ...CHARGE_ACCOUNTS, ...answers },
    { others: ['agenda', 'cobrancas/nova'], ...options },
  );
const press = async (label: string) => fireEvent.press(await screen.findByLabelText(label));

beforeEach(freezeToday);
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test('mostra a situação e as parcelas, e cada parcela abre a própria tela', async () => {
  await open(PATH, {
    [ROUTE]: carnet(),
    'GET /financial/charges/602/detail': detail({ ...parcel(2), id: '602' }),
  });
  expect(await screen.findByText('1 de 3 parcelas pagas · próxima em 15/02/2027')).toBeTruthy();
  expect(screen.getByText('Em dia')).toBeTruthy();
  expect(screen.getByLabelText('Parcela 1, R$ 300,00, Recebida, Paga em 14/01/2027')).toBeTruthy();
  await press('Parcela 2, R$ 300,00, Aguardando pagamento, Vence em 15/02/2027');
  expect(screen).toHavePathname('/cobrancas/602');
  expect(screen).toHaveSearchParams({ id: '602', conta: 'a-2' });
  expect(server.missing).toEqual([]);
});

test('boletos em aberto num arquivo só e link do carnê', async () => {
  await open(PATH, { [ROUTE]: carnet() });
  const openFile = jest.spyOn(files, 'openFile').mockResolvedValue();
  await press('Abrir boletos em aberto');
  expect(openFile).toHaveBeenCalledWith(
    expect.objectContaining({ query: { accountId: 'a-2', ids: 'carnet:77' } }),
  );
  await press('Copiar link do carnê');
  expect(Clipboard.setStringAsync).toHaveBeenCalledWith('https://pagar.exemplo.com.br/c/77');
});

test('replica com os mesmos dados', async () => {
  await open(PATH, { [ROUTE]: carnet() });
  await press('Replicar carnê');
  expect(screen).toHavePathname('/cobrancas/nova');
  expect(screen).toHaveSearchParams({
    conta: 'a-2',
    forma: 'CARNET',
    valor: '900.00',
    parcelas: '3',
    descricao: 'Assessoria mensal',
  });
});

test('cancela as parcelas em aberto e mostra o carnê cancelado', async () => {
  let canceled = false;
  const closed = carnet({
    status: 'CANCELED',
    nextDueDate: null,
    parcels: [parcel(1, { canceled: true }), parcel(2, { canceled: true })],
  });
  await open(PATH, {
    [ROUTE]: () => (canceled ? closed : carnet()),
    'POST /financial/charges/carnets/77/cancel': () => {
      canceled = true;
      return closed;
    },
  });
  const asked = answerAlert('Cancelar carnê');
  await press('Cancelar carnê');
  expect(await screen.findByText('Carnê cancelado.')).toBeTruthy();
  expect(asked).toEqual(['Cancelar carnê? As parcelas em aberto deixam de valer. Parcelas pagas não mudam.']);
  expect(await screen.findByText('Cancelado')).toBeTruthy();
  expect(screen.getAllByText('Cancelada')).toHaveLength(2);
  expect(screen.queryByLabelText('Compartilhar carnê')).toBeNull();
  expect(screen.queryByLabelText('Cancelar carnê')).toBeNull();
});

test('a parcela tem os próprios nomes nas ações', async () => {
  await open('/cobrancas/602?conta=a-2', {
    'GET /financial/charges/602/detail': detail(
      { ...parcel(2), id: '602' },
      { carnet: { id: '77', parcel: 2, parcels: 3 } },
    ),
    'DELETE /financial/charges/602': undefined,
  });
  expect(await screen.findByText('2 de 3')).toBeTruthy();
  expect(screen.getByLabelText('Compartilhar parcela')).toBeTruthy();
  answerAlert('Cancelar parcela');
  await press('Cancelar parcela');
  expect(await screen.findByText('Parcela cancelada.')).toBeTruthy();
});

test('envia por e-mail e registra anotação pelas rotas do carnê', async () => {
  await open(PATH, {
    [ROUTE]: carnet(),
    'POST /financial/charges/carnets/77/resend': { sent: true },
    'POST /financial/charges/carnets/77/notes': carnet(),
  });
  await press('Enviar por e-mail');
  expect((await screen.findByLabelText('E-mail do destinatário')).props.value).toBe('marina@exemplo.com.br');
  await press('Enviar');
  expect(await screen.findByText('E-mail enviado.')).toBeTruthy();
  expect(server.sent('POST /financial/charges/carnets/77/resend')[0].body).toEqual({
    accountId: 'a-2',
    email: 'marina@exemplo.com.br',
  });
  await press('Adicionar anotação');
  await fireEvent.changeText(await screen.findByLabelText('Anotação'), 'Entregue em mãos.');
  await press('Salvar anotação');
  expect(await screen.findByText('Anotação registrada.')).toBeTruthy();
  expect(server.sent('POST /financial/charges/carnets/77/notes')[0].body).toEqual({
    accountId: 'a-2',
    description: 'Entregue em mãos.',
  });
});

test('só para consulta: a segunda via continua, sem nada que altere', async () => {
  await open(PATH, { [ROUTE]: carnet() }, { me: person({ tenant: { readOnly: true } }) });
  expect(await screen.findByLabelText('Compartilhar carnê')).toBeTruthy();
  expect(screen.getByLabelText('Abrir boletos em aberto')).toBeTruthy();
  for (const label of ['Enviar por e-mail', 'Replicar carnê', 'Adicionar anotação', 'Cancelar carnê'])
    expect(screen.queryByLabelText(label)).toBeNull();
});
