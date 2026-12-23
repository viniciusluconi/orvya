import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiError, api } from '@/lib/api';
import BillsTab from './BillsTab';

const perms = vi.hoisted(() => ({ readOnly: false }));
vi.mock('@/lib/auth', async (original) => ({
  ...(await original<typeof import('@/lib/auth')>()),
  usePerms: () => ({ can: () => true, readOnly: perms.readOnly, feature: () => true }),
}));

const clients: QueryClient[] = [];
let url = '';
const Location = () => {
  const l = useLocation();
  url = l.pathname + l.search;
  return null;
};
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.useRealTimers();
  vi.restoreAllMocks();
  perms.readOnly = false;
});

const bill = (patch: Record<string, unknown> = {}) => ({
  id: 'b1',
  number: 5,
  status: 'OPEN',
  issueDate: '2026-12-01T00:00:00.000Z',
  dueDate: '2026-12-10T00:00:00.000Z',
  paidAt: null,
  client: { id: 'c', name: 'Ana' },
  netValue: '10.00',
  grossValue: '10.00',
  chargeExternalId: null,
  chargeStatus: null,
  chargeUrl: null,
  boletoUrl: null,
  identificationField: null,
  pixPayload: null,
  honoraries: [],
  expenses: [],
  taxes: null,
  notes: null,
  entryId: 'e1',
  entry: { id: 'e1', accountId: 'a', account: { id: 'a', name: 'Caixa', chargeEnabled: true } },
  ...patch,
});
const charge = (status: string) => ({
  chargeExternalId: 'pay_1',
  chargeStatus: status,
  chargeUrl: 'https://cobranca.exemplo/1',
  identificationField: '34191.79001',
});

/** Respostas de GET por caminho; `/financial/bills` também recebe os parâmetros. */
function answer(routes: Record<string, unknown>) {
  return vi.spyOn(api, 'get').mockImplementation(async (path, params) => {
    const value = path in routes ? routes[path] : [];
    if (value instanceof Error) throw value;
    return (typeof value === 'function' ? value(params) : value) as never;
  });
}
const listOf = (...items: unknown[]) => ({
  items,
  count: items.length,
  totals: { gross: '10', net: '10', paid: '0' },
});

function mount(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <FeedbackProvider>
          <BillsTab />
          <Location />
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return client;
}
const openBill = (detail: unknown) => {
  answer({ '/financial/bills/b1': detail, '/financial/bills': listOf(detail) });
  return mount('/app/financial/bills?view=issued&bill=b1');
};
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });

/** Abre "Marcar paga" e confirma a data. */
async function markPaid() {
  fireEvent.click(await screen.findByRole('button', { name: 'Marcar paga' }));
  await screen.findByText('Marcar a fatura nº 5 como paga');
  const confirms = screen.getAllByRole('button', { name: 'Marcar paga' });
  fireEvent.click(confirms[confirms.length - 1]);
}

it('marcar paga com boleto em aberto confirma e cancela a cobrança junto', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({} as never);
  openBill(bill(charge('PENDING')));
  await markPaid();
  fireEvent.click(await screen.findByRole('button', { name: 'Cancelar cobrança e marcar paga' }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/financial/bills/b1/mark-paid',
      expect.objectContaining({ cancelCharge: true }),
    ),
  );
});

it('se a cobrança não puder ser cancelada, só marca como paga depois de avisar', async () => {
  const post = vi
    .spyOn(api, 'post')
    .mockRejectedValueOnce(
      new ApiError(409, 'BILL_CHARGE_CANCEL_FAILED', 'Serviço de cobrança indisponível.'),
    )
    .mockResolvedValue({} as never);
  openBill(bill(charge('OVERDUE')));
  await markPaid();
  fireEvent.click(await screen.findByRole('button', { name: 'Cancelar cobrança e marcar paga' }));
  await screen.findByText('Marcar como paga mesmo assim?');
  expect(post).toHaveBeenCalledTimes(1);
  fireEvent.click(button('Marcar paga e manter a cobrança'));
  await waitFor(() =>
    expect(post).toHaveBeenLastCalledWith(
      '/financial/bills/b1/mark-paid',
      expect.objectContaining({ cancelCharge: false }),
    ),
  );
});

it.each([
  ['o recebimento fica na conta da cobrança', { chargeEnabled: true }, null],
  ['sem credencial, vale a conta escolhida', { chargeEnabled: false }, 'cx'],
  [
    'com outro provedor na conta, vale a conta escolhida',
    { chargeEnabled: true, chargeProvider: 'EFI' },
    'cx',
  ],
])('manter a cobrança depois de escolher outra conta: %s', async (_case, account, sent) => {
  const post = vi
    .spyOn(api, 'post')
    .mockRejectedValueOnce(
      new ApiError(409, 'BILL_CHARGE_CANCEL_FAILED', 'Serviço de cobrança indisponível.'),
    )
    .mockResolvedValue({} as never);
  const detail = bill({
    ...charge('PENDING'),
    chargeProvider: 'ASAAS',
    entry: { id: 'e1', accountId: 'a', account: { id: 'a', name: 'Banco Azul', ...account } },
  });
  answer({
    '/financial/bills/b1': detail,
    '/financial/bills': listOf(detail),
    '/financial/accounts': [
      { id: 'a', name: 'Banco Azul', isActive: true },
      { id: 'cx', name: 'Caixa', isActive: true },
    ],
  });
  mount('/app/financial/bills?view=issued&bill=b1');
  fireEvent.click(await screen.findByRole('button', { name: 'Marcar paga' }));
  await screen.findByRole('option', { name: 'Caixa' });
  fireEvent.change(screen.getByLabelText('Conta'), { target: { value: 'cx' } });
  const confirms = screen.getAllByRole('button', { name: 'Marcar paga' });
  fireEvent.click(confirms[confirms.length - 1]);
  fireEvent.click(await screen.findByRole('button', { name: 'Cancelar cobrança e marcar paga' }));
  await screen.findByText('Marcar como paga mesmo assim?');
  expect(post.mock.calls[0][1]).toMatchObject({ accountId: 'cx', cancelCharge: true });
  // Com a cobrança valendo, o servidor só aceita a conta que a emitiu: a pessoa precisa saber antes de confirmar.
  expect(!!screen.queryByText(/o recebimento ficará na conta "Banco Azul"/)).toBe(sent === null);
  fireEvent.click(button('Marcar paga e manter a cobrança'));
  await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
  expect(post.mock.calls[1][1]).toMatchObject({ accountId: sent, cancelCharge: false });
});

it('sem cobrança em aberto, marca como paga sem perguntar', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({} as never);
  openBill(bill(charge('CANCELED')));
  await markPaid();
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
  expect(post.mock.calls[0][1]).not.toHaveProperty('cancelCharge');
});

it('o lote "Marcar como pagas" inclui a fatura de boleto cancelado e deixa de fora a de boleto em aberto', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({} as never);
  answer({
    '/financial/bills': listOf(
      bill({ id: 'cancelado', number: 5, ...charge('CANCELED') }),
      bill({ id: 'aberto', number: 6, client: { id: 'd', name: 'Bruno' }, ...charge('PENDING') }),
    ),
  });
  mount('/app/financial/bills?view=issued');
  await screen.findByText('Bruno');
  fireEvent.click(screen.getAllByRole('checkbox', { name: /Selecionar todos/ })[0]);
  fireEvent.click(await screen.findByRole('button', { name: 'Marcar como pagas' }));
  await screen.findByText('Marcar faturas selecionadas como pagas');
  fireEvent.click(button('Confirmar'));
  await waitFor(() => expect(post).toHaveBeenCalled());
  expect(post.mock.calls.map((c) => c[0])).toEqual(['/financial/bills/cancelado/mark-paid']);
});

it('pagamento confirmado pelo provedor não oferece desfazer: explica o estorno', async () => {
  openBill(bill({ status: 'PAID', paidAt: '2026-12-05T00:00:00.000Z', ...charge('RECEIVED') }));
  await screen.findByText(/faça o estorno no provedor/);
  expect(screen.queryByRole('button', { name: 'Desfazer pagamento' })).toBeNull();
  cleanup();
  openBill(bill({ status: 'PAID', paidAt: '2026-12-05T00:00:00.000Z' }));
  await screen.findByRole('button', { name: 'Desfazer pagamento' });
});

it.each(['DUNNING_RECEIVED', 'CHARGEBACK_REQUESTED', 'REFUND_IN_PROGRESS'])(
  'cobrança paga na situação %s também não oferece desfazer',
  async (status) => {
    openBill(bill({ status: 'PAID', paidAt: '2026-12-05T00:00:00.000Z', ...charge(status) }));
    await screen.findByText(/faça o estorno no provedor/);
    expect(screen.queryByRole('button', { name: 'Desfazer pagamento' })).toBeNull();
  },
);

it.each(['PENDING', 'CANCELED'])(
  'paga por fora com a cobrança na situação %s: o pagamento pode ser desfeito',
  async (status) => {
    openBill(bill({ status: 'PAID', paidAt: '2026-12-05T00:00:00.000Z', ...charge(status) }));
    await screen.findByRole('button', { name: 'Desfazer pagamento' });
    expect(screen.queryByText(/faça o estorno no provedor/)).toBeNull();
  },
);

it('boleto cancelado: emite outro e não mostra mais os dados do antigo', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({ status: 'PENDING' } as never);
  openBill(bill(charge('CANCELED')));
  fireEvent.click(await screen.findByRole('button', { name: 'Emitir boleto/PIX' }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith('/financial/bills/b1/charge', { billingType: 'UNDEFINED' }),
  );
  expect(screen.getByText('Cobrança (boleto/PIX)')).toBeTruthy();
  expect(screen.queryByText('34191.79001')).toBeNull();
  cleanup();
  openBill(bill(charge('PENDING')));
  await screen.findByText('34191.79001');
  expect(screen.queryByRole('button', { name: 'Emitir boleto/PIX' })).toBeNull();
});

const toBillRow = (patch: Record<string, unknown> = {}) => ({
  clientId: 'c',
  clientName: 'Ana',
  clientDeleted: false,
  expenses: '7.00',
  honoraries: '10.00',
  total: '17.00',
  itemsCount: 1,
  ...patch,
});
const toBillClient = (honoraries: unknown[] = []) => ({
  client: { id: 'c', name: 'Ana', kind: 'PERSON', simplesNacional: false },
  honoraries: [
    { id: 'h1', dueDate: '2026-11-01', description: 'Parcela 1', value: '10', matter: null },
    ...honoraries,
  ],
  expenses: [{ id: 'x1', date: '2026-11-01', description: 'Custas', value: '7', matter: null }],
  simplesNacional: false,
});
const preview = {
  gross: '17.00',
  net: '17.00',
  honoraries: '10.00',
  expenses: '7.00',
  taxes: { items: [], simplesNacional: false },
};

it('A faturar: cliente na Lixeira aparece com o que fazer, sem abrir uma tela de erro', async () => {
  const get = answer({
    '/financial/to-bill': { items: [toBillRow({ clientDeleted: true })], totals: {} },
  });
  mount('/app/financial/bills');
  await screen.findByText(/na Lixeira/);
  expect(screen.queryByRole('button', { name: 'Faturar' })).toBeNull();
  fireEvent.click(screen.getByText('Ana'));
  expect(get.mock.calls.map((c) => c[0])).toEqual(['/financial/to-bill']);
});

it('A faturar: a quantidade de itens sai no singular e no plural', async () => {
  answer({
    '/financial/to-bill': {
      items: [toBillRow(), toBillRow({ clientId: 'd', clientName: 'Bruno', itemsCount: 3 })],
      totals: {},
    },
  });
  mount('/app/financial/bills');
  await screen.findByText('1 item');
  expect(screen.getByText('3 itens')).toBeTruthy();
});

it('itens do cliente: falha ao carregar mostra o erro e a volta, não um carregamento sem fim', async () => {
  answer({ '/financial/to-bill/c': new ApiError(404, 'NOT_FOUND', 'Cliente não encontrado.') });
  mount('/app/financial/bills?client=c');
  await screen.findByText('Cliente não encontrado.');
  expect(button('Tentar novamente')).toBeTruthy();
  expect(button('A faturar')).toBeTruthy();
});

it('detalhe da fatura: falha ao carregar mostra o erro, não um carregamento sem fim', async () => {
  answer({
    '/financial/bills': listOf(),
    '/financial/bills/b1': new ApiError(404, 'NOT_FOUND', 'Fatura não encontrada.'),
  });
  mount('/app/financial/bills?bill=b1');
  await screen.findByText('Fatura não encontrada.');
});

it('a seleção da pessoa continua quando entra um item novo na lista', async () => {
  const routes = { '/financial/to-bill/c': toBillClient() as unknown };
  answer(routes);
  const client = mount('/app/financial/bills?client=c');
  await screen.findByText(/^2 ite/);
  const boxes = screen.getAllByRole('checkbox');
  fireEvent.click(boxes[boxes.length - 1]);
  await screen.findByText(/^1 item/);
  routes['/financial/to-bill/c'] = toBillClient([
    { id: 'h2', dueDate: '2026-11-02', description: 'Parcela 2', value: '20', matter: null },
  ]);
  await client.invalidateQueries({ queryKey: ['financial'] });
  await screen.findByText('Parcela 2');
  // Parcela 1 e a nova; a despesa desmarcada continua fora.
  await waitFor(() => expect(screen.getByText(/bruto$/).textContent).toMatch(/^2 ite\S* · R\$\s30,00/));
});

it('gerar fatura: o vencimento sugerido conta a partir de hoje no fuso da pessoa', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-11T01:30:00.000Z') }); // 22h30 do dia 10 em São Paulo
  answer({ '/financial/to-bill/c': toBillClient() });
  const post = vi.spyOn(api, 'post').mockResolvedValue({ ...preview, id: 'b1', number: 5 } as never);
  mount('/app/financial/bills?client=c');
  await waitFor(() => expect(button('Gerar fatura').disabled).toBe(false));
  fireEvent.click(button('Gerar fatura'));
  await waitFor(() => {
    const all = screen.getAllByRole<HTMLButtonElement>('button', { name: 'Gerar fatura' });
    expect(all[all.length - 1].disabled).toBe(false);
  });
  const all = screen.getAllByRole('button', { name: 'Gerar fatura' });
  fireEvent.click(all[all.length - 1]);
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith('/financial/bills', expect.objectContaining({ dueDate: '2026-12-20' })),
  );
});

it('gerar fatura: o erro de um campo aparece nele, e Observações respeita o limite', async () => {
  answer({ '/financial/to-bill/c': toBillClient() });
  vi.spyOn(api, 'post').mockImplementation(async (path) => {
    if (path === '/financial/bills/preview') return preview as never;
    throw new ApiError(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
      fieldErrors: [{ path: 'notes', message: 'Máximo de 2000 caracteres' }],
    });
  });
  mount('/app/financial/bills?client=c');
  await waitFor(() => expect(button('Gerar fatura').disabled).toBe(false));
  fireEvent.click(button('Gerar fatura'));
  const notes = await screen.findByLabelText<HTMLTextAreaElement>(/Observações/);
  expect(notes.maxLength).toBe(2000);
  await waitFor(() => {
    const all = screen.getAllByRole<HTMLButtonElement>('button', { name: 'Gerar fatura' });
    expect(all[all.length - 1].disabled).toBe(false);
  });
  const all = screen.getAllByRole('button', { name: 'Gerar fatura' });
  fireEvent.click(all[all.length - 1]);
  await screen.findByText('Máximo de 2000 caracteres');
});

it('marcar paga: o aviso diz o motivo da recusa do campo', async () => {
  vi.spyOn(api, 'post').mockRejectedValue(
    new ApiError(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
      fieldErrors: [{ path: 'accountId', message: 'Conta inativa' }],
    }),
  );
  openBill(bill());
  await markPaid();
  await screen.findByText('Conta inativa');
});

it('busca procura em todos os meses, com contagem e vazio da própria busca', async () => {
  const get = answer({
    '/financial/bills': (params: { q?: string }) =>
      params.q === 'ninguém'
        ? listOf()
        : params.q
          ? listOf(bill({ number: 152 }))
          : listOf(bill(), bill({ id: 'b2', number: 6 })),
  });
  mount('/app/financial/bills?view=issued');
  await screen.findByText(/2 faturas/);
  const search = screen.getByLabelText('Buscar faturas');
  fireEvent.change(search, { target: { value: '152' } });
  await screen.findByText(/1 fatura ·/);
  const last = () => get.mock.calls.filter((c) => c[0] === '/financial/bills').at(-1)![1];
  expect(last()).toEqual({ q: '152', status: undefined });
  expect(screen.getByText(/em todos os meses/)).toBeTruthy();
  fireEvent.change(search, { target: { value: 'ninguém' } });
  await screen.findByText('Nenhuma fatura encontrada');
  expect(screen.queryByText('Nenhuma fatura emitida neste mês')).toBeNull();
  expect(screen.queryByText(/faturas? ·/)).toBeNull();
});

it('fechar a fatura aberta pelo aviso volta para Faturas emitidas', async () => {
  answer({ '/financial/bills/b1': bill(), '/financial/bills': listOf(bill()) });
  mount('/app/financial/bills?bill=b1');
  await screen.findByText('Fatura nº 5');
  fireEvent.click(screen.getAllByRole('button', { name: /Fechar/ })[0]);
  await waitFor(() => expect(url).toBe('/app/financial/bills?view=issued'));
});

it('conta não credenciada: "Emitir boleto/PIX" fica desabilitado e a tela diz onde credenciar', async () => {
  openBill(
    bill({ entry: { id: 'e1', accountId: 'a', account: { id: 'a', name: 'Caixa', chargeEnabled: false } } }),
  );
  expect((await screen.findByRole<HTMLButtonElement>('button', { name: 'Emitir boleto/PIX' })).disabled).toBe(
    true,
  );
  expect(screen.getByText(/Financeiro › Configurações › Contas/)).toBeTruthy();
});

it('enquanto o boleto é emitido, não deixa cancelar nem marcar como paga', async () => {
  vi.spyOn(api, 'post').mockReturnValue(new Promise(() => undefined) as never);
  openBill(bill());
  fireEvent.click(await screen.findByRole('button', { name: 'Emitir boleto/PIX' }));
  await waitFor(() => expect(button('Marcar paga').disabled).toBe(true));
  expect(button('Cancelar fatura').disabled).toBe(true);
});

it('somente leitura: a fatura abre sem as ações liberadas', async () => {
  perms.readOnly = true;
  openBill(bill());
  await screen.findByRole('button', { name: 'Marcar paga' });
  for (const name of ['Marcar paga', 'Cancelar fatura', 'Emitir boleto/PIX'])
    expect(button(name).disabled).toBe(true);
  cleanup();
  openBill(bill({ status: 'PAID' }));
  expect(
    (await screen.findByRole<HTMLButtonElement>('button', { name: 'Desfazer pagamento' })).disabled,
  ).toBe(true);
});
