import { Stack } from 'expo-router';
import { carnet, charge, CHARGE_ACCOUNTS, CHARGING, parcel } from '../dados/cobrancas';
import { account, freezeToday, pick } from '../dados/financeiro';
import { openedMenus } from '../menu';
import { fireEvent, openScreen, person, Refusal, screen, server, waitFor } from '../telas';
import { ChargeFormScreen } from '@/features/cobrancas/ChargeFormScreen';

let mockKeys = 0;
jest.mock('expo-crypto', () => ({ randomUUID: () => `chave-${++mockKeys}` }));

const CLIENT = { id: 'p-marina', name: 'Marina Duarte', documents: { cpf: '39053344705' } };
const ONE_ACCOUNT = { ...CHARGE_ACCOUNTS, 'GET /financial/accounts': [CHARGING] };

const open = (path = '/cobrancas/nova?conta=a-1', answers: Record<string, unknown> = {}, options = {}) =>
  openScreen(
    path,
    { _layout: Stack, 'cobrancas/nova': ChargeFormScreen },
    {
      ...ONE_ACCOUNT,
      'GET /suggest': [{ id: 'p-marina', label: 'Marina Duarte', sublabel: 'Cliente', kind: 'PERSON' }],
      'GET /contacts/p-marina': CLIENT,
      ...answers,
    },
    { others: ['agenda', 'cobrancas/[id]', 'contatos/[id]/editar'], ...options },
  );

const press = async (label: string) => fireEvent.press(await screen.findByLabelText(label));
const choose = async (field: string, option: string) => {
  await press(field);
  await pick(option);
};
const submit = async () => press('Adicionar cobrança');
/** Espera os padrões da conta, que liberam o envio. */
const ready = () => screen.findByText(/^Juros de 1%/);
/** Preenche o que é obrigatório, com vencimento amanhã. */
const fill = async (value = '900,00', type = 'Boleto Bancário') => {
  await ready();
  await choose('Cliente, obrigatório', 'Marina Duarte, Cliente');
  await fireEvent.changeText(await screen.findByLabelText('Valor'), value);
  await choose('Forma de pagamento, obrigatório', type);
  await choose('Vencimento, obrigatório', 'Amanhã');
};
const sent = () => server.sent('POST /financial/charges').map(({ body }) => body);

beforeEach(freezeToday);
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test('mostra tudo o que falta e não envia', async () => {
  await open();
  await ready();
  await submit();
  expect(await screen.findByText('Cliente, Valor, Forma de pagamento, Vencimento')).toBeTruthy();
  expect(screen.getByText('Selecione o cliente.')).toBeTruthy();
  expect(screen.getByText('Selecione a forma de pagamento.')).toBeTruthy();
  expect(sent()).toEqual([]);
  expect(server.missing).toEqual([]);
});

test('emite com os padrões da conta e abre a cobrança criada', async () => {
  await open(undefined, { 'POST /financial/charges': charge({ id: 'pay_9' }) });
  // Os padrões aparecem no resumo, com a seção fechada.
  expect(await screen.findByText('Juros de 1% ao mês, multa de 2%, sem desconto')).toBeTruthy();
  await fill();
  await fireEvent.changeText(screen.getByLabelText('Descrição'), ' Consultoria ');
  await submit();
  await waitFor(() => expect(screen).toHavePathname('/cobrancas/pay_9'));
  expect(sent()).toEqual([
    {
      accountId: 'a-1',
      contactId: 'p-marina',
      billingType: 'BOLETO',
      value: '900.00',
      dueDate: '2026-12-23',
      installmentCount: 1,
      interestPct: 1,
      fine: { type: 'PERCENTAGE', value: 2 },
      discount: { type: 'PERCENTAGE', value: 0, dueDateLimitDays: 0 },
      description: 'Consultoria',
      postalService: false,
    },
  ]);
  expect(screen.getByText('Cobrança criada.')).toBeTruthy();
  // Com uma conta só, ela não é uma escolha.
  expect(screen.queryByLabelText('Conta, obrigatório')).toBeNull();
});

test('parcela depois de haver um valor, e o texto dos campos acompanha', async () => {
  await open(undefined, { 'POST /financial/charges': charge() });
  await ready();
  await choose('Forma de pagamento, obrigatório', 'Pix');
  expect((await screen.findByLabelText('Parcelas')).props.accessibilityState).toMatchObject({
    disabled: true,
  });
  await fill('20,00', 'Pix');
  await press('Parcelas');
  const tooSmall = await screen.findByRole('menuitem', { name: '5x de R$ 4,00' });
  expect(tooSmall.props.accessibilityState).toMatchObject({ disabled: true });
  await pick('4x de R$ 5,00');
  expect(screen.getByLabelText('Valor total')).toBeTruthy();
  expect(screen.getByLabelText('Vencimento da 1ª parcela, obrigatório')).toBeTruthy();
  await submit();
  expect(await screen.findByText('Parcelamento em 4x criado.')).toBeTruthy();
  expect(sent()).toEqual([
    expect.objectContaining({ installmentCount: 4, billingType: 'PIX', value: '20.00' }),
  ]);
});

test('juros, multa e desconto próprios, em percentual ou em reais', async () => {
  await open(undefined, { 'POST /financial/charges': charge() });
  await fill();
  await fireEvent.press(screen.getByLabelText(/^Juros, multa e desconto/));
  await fireEvent.changeText(screen.getByLabelText('Juros ao mês'), '2,50');
  // O primeiro par é o da multa; o segundo, o do desconto.
  await fireEvent.press(screen.getAllByRole('tab', { name: 'Valor fixo' })[0]);
  await fireEvent.changeText(screen.getByLabelText('Multa por atraso'), '900,00');
  await fireEvent.changeText(screen.getByLabelText('Desconto'), '10,00');
  await choose('Prazo do desconto', 'Até 5 dias antes do vencimento');
  await submit();
  expect(await screen.findByText('A multa deve ser menor que o valor da parcela.')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('Multa por atraso'), '15,00');
  await submit();
  await waitFor(() => expect(sent()).toHaveLength(1));
  expect(sent()[0]).toMatchObject({
    interestPct: 2.5,
    fine: { type: 'FIXED', value: 15 },
    discount: { type: 'PERCENTAGE', value: 10, dueDateLimitDays: 5 },
  });
});

describe('carnê', () => {
  test('replicar traz os dados, sem desconto, e abre o carnê novo', async () => {
    await open(
      '/cobrancas/nova?conta=a-2&forma=CARNET&valor=900.00&parcelas=3&descricao=Assessoria%20mensal&contato=p-marina&contatoNome=Marina%20Duarte',
      {
        ...CHARGE_ACCOUNTS,
        'POST /financial/charges': parcel(1, { installment: '88' }),
        'GET /financial/charges/carnets/88': carnet({ id: '88' }),
      },
    );
    // O desconto de 5% desta conta não vale para o carnê.
    expect(await screen.findByText('Juros de 1% ao mês, multa de 2%, sem desconto')).toBeTruthy();
    expect(screen.getByText('Conta de carnês')).toBeTruthy();
    expect(screen.getByLabelText('Valor total').props.value).toBe('900,00');
    await fireEvent.press(screen.getByLabelText(/^Juros, multa e desconto/));
    expect(screen.getByText('O carnê não aceita desconto para pagamento antecipado.')).toBeTruthy();
    // Esta conta só tem multa em percentual.
    expect(screen.queryByRole('tab', { name: 'Valor fixo' })).toBeNull();
    await choose('Vencimento da 1ª parcela, obrigatório', 'Hoje');
    await submit();
    await waitFor(() => expect(screen).toHavePathname('/cobrancas/88'));
    expect(screen).toHaveSearchParams({ id: '88', conta: 'a-2', tipo: 'carne' });
    expect(sent()[0]).toMatchObject({
      accountId: 'a-2',
      billingType: 'CARNET',
      installmentCount: 3,
      dueDate: '2026-12-22',
      discount: { type: 'PERCENTAGE', value: 0, dueDateLimitDays: 0 },
    });
  });

  test('trocar a conta limpa a forma de pagamento que a outra não tem', async () => {
    await open('/cobrancas/nova?conta=a-2&forma=CARNET&valor=900.00&parcelas=3', CHARGE_ACCOUNTS);
    expect(await screen.findByText('3x de R$ 300,00')).toBeTruthy();
    await choose('Conta, obrigatório', 'Conta principal');
    expect(screen.queryByLabelText('Parcelas')).toBeNull();
    await ready();
    await press('Forma de pagamento, obrigatório');
    const { options } = openedMenus.at(-1)!;
    expect(options).toContain('Boleto Bancário');
    expect(options).not.toContain('Carnê');
  });
});

describe('cliente', () => {
  test('sem CPF ou CNPJ, leva ao cadastro', async () => {
    await open(undefined, { 'GET /contacts/p-marina': { ...CLIENT, documents: {} } });
    await choose('Cliente, obrigatório', 'Marina Duarte, Cliente');
    expect(await screen.findByText('Informe o CPF/CNPJ do cliente para emitir a cobrança.')).toBeTruthy();
    await press('Completar cadastro');
    expect(screen).toHavePathname('/contatos/p-marina/editar');
  });

  test('cadastra quem ainda não existe e já o escolhe, sem repetir o cadastro depois de uma falha', async () => {
    await open(undefined, {
      'GET /suggest': [],
      'POST /contacts': new Refusal(503, 'SERVICE_UNAVAILABLE', 'Fora do ar.'),
      'GET /contacts/p-novo': { id: 'p-novo', name: 'Otávio Lemos', documents: {} },
    });
    await press('Cliente, obrigatório');
    await fireEvent.changeText(await screen.findByLabelText('Pesquisar'), 'Otávio Lemos');
    await press('Adicionar “Otávio Lemos” como cliente');
    expect(await screen.findByText(/^O servidor está indisponível/)).toBeTruthy();
    server.on({ 'POST /contacts': { id: 'p-novo', name: 'Otávio Lemos' } });
    await press('Adicionar “Otávio Lemos” como cliente');
    expect(await screen.findByText('Informe o CPF/CNPJ do cliente para emitir a cobrança.')).toBeTruthy();
    const requests = server.sent('POST /contacts');
    expect(requests[1].body).toEqual({ kind: 'PERSON', name: 'Otávio Lemos', isClient: true });
    expect(requests.map(({ headers }) => headers['Idempotency-Key'])).toEqual(['chave-1', 'chave-1']);
  });
});

describe('recusas', () => {
  test('por campo, sem o nome do serviço, e o erro sai quando o campo muda', async () => {
    await open(undefined, {
      'POST /financial/charges': new Refusal(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
        fieldErrors: [
          { path: 'billingType', message: 'Forma de pagamento não disponível nas cobranças do Asaas.' },
        ],
      }),
    });
    await fill();
    await submit();
    expect(await screen.findByText('Forma de pagamento não disponível nesta conta.')).toBeTruthy();
    await choose('Forma de pagamento, obrigatório', 'Pix');
    expect(screen.queryByText('Forma de pagamento não disponível nesta conta.')).toBeNull();
  });

  test('sem resposta, manda conferir antes de repetir', async () => {
    await open();
    await fill();
    server.offline = true;
    await submit();
    expect(
      await screen.findByText(
        'Não foi possível confirmar se foi salvo. Confira a lista antes de tentar de novo.',
      ),
    ).toBeTruthy();
    expect(screen).toHavePathname('/cobrancas/nova');
  });

  test('sem os padrões da conta não emite, e oferece buscar de novo', async () => {
    await open(undefined, {
      'GET /financial/accounts/a-1/charge-provider': new Refusal(400, 'ERRO', 'Falhou.'),
    });
    expect(
      await screen.findByText('Não foi possível consultar as formas de pagamento desta conta.'),
    ).toBeTruthy();
    expect(screen.getByLabelText('Adicionar cobrança').props.accessibilityState).toMatchObject({
      disabled: true,
    });
    server.on(ONE_ACCOUNT);
    await press('Tentar novamente');
    await waitFor(() =>
      expect(screen.getByLabelText('Adicionar cobrança').props.accessibilityState).toMatchObject({
        disabled: false,
      }),
    );
  });
});

test('nenhuma conta emite cobranças', async () => {
  await open(undefined, { 'GET /financial/accounts': [account()] });
  expect(await screen.findByText('Nenhuma conta emite cobranças')).toBeTruthy();
});

test.each([
  ['Acesso restrito', person({ membership: { canAccessFinancial: false } as never })],
  ['Escritório em modo somente leitura', person({ tenant: { readOnly: true } })],
])('quem não pode emitir vê a explicação: %s', async (reason, me) => {
  await open(undefined, {}, { me });
  expect(await screen.findByText(reason)).toBeTruthy();
  expect(screen.queryByLabelText('Adicionar cobrança')).toBeNull();
});
