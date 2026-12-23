import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { formatBRL } from '@orvya/shared';
import { api } from '@/lib/api';
import { todayIso } from '@/lib/format';
import { ChargesOverview } from './ChargesOverview';

const plan = vi.hoisted(() => ({ financial: true }));
vi.mock('@/lib/auth', () => ({
  ME_KEY: ['auth', 'me'],
  useMe: () => ({ user: { id: 'usuario' }, tenant: { id: 'escritorio' } }),
  usePerms: () => ({ can: () => true, readOnly: false, feature: () => plan.financial }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
  plan.financial = true;
});

it('oculta valores por padrão e restaura a aba, o período e a visibilidade ao reabrir', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(['financial', 'accounts'], [{ id: 'account', isActive: true, chargeEnabled: true }]);
  vi.spyOn(api, 'get').mockResolvedValue({
    groups: {
      RECEIVED: { count: 2, value: '100.00', netValue: '97.00' },
      CONFIRMED: { count: 1, value: '50.00', netValue: '48.00' },
      PENDING: { count: 4, value: '200.00', netValue: '195.00' },
      OVERDUE: { count: 3, value: '300.00', netValue: '290.00' },
    },
  });
  const open = () =>
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <ChargesOverview />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  const view = open();
  fireEvent.click(screen.getByRole('button', { name: 'Cobranças' }));
  fireEvent.click(screen.getByRole('radio', { name: 'Mês' }));
  await screen.findByRole('link', { name: 'Recebidas: 2 cobranças, valor oculto' });
  const assertHidden = () => {
    expect(screen.getAllByText('R$ ••••••')).toHaveLength(4);
    expect(screen.getAllByRole('link', { name: /valor oculto/ })).toHaveLength(4);
    expect(screen.queryByText(/R\$\s100,00/)).toBeNull();
    expect(screen.queryByText(/líquido/)).toBeNull();
    expect(screen.queryByRole('link', { name: /100/ })).toBeNull();
  };
  assertHidden();
  fireEvent.click(screen.getByRole('button', { name: 'Mostrar valores em reais' }));
  const received = screen.getByRole('link', { name: `Recebidas: 2 cobranças, ${formatBRL(100)}` });
  expect(within(received).getByText(/^R\$\s100,00$/, { ignore: '.sr-only' })).toBeTruthy();
  expect(within(received).getByText(/R\$\s97,00 líquido/)).toBeTruthy();
  expect(within(received).getByRole('progressbar', { hidden: true }).getAttribute('aria-valuenow')).toBe(
    '15.384615384615385',
  );
  expect(screen.getByText(/^R\$\s200,00$/, { ignore: '.sr-only' })).toBeTruthy();
  expect(screen.getByText(/^R\$\s300,00$/, { ignore: '.sr-only' })).toBeTruthy();
  view.unmount();
  const reopened = open();
  expect(screen.getByRole('button', { name: 'Cobranças', pressed: true })).toBeTruthy();
  expect(screen.getByRole('radio', { name: 'Mês', checked: true })).toBeTruthy();
  expect(screen.getByRole('link', { name: `Recebidas: 2 cobranças, ${formatBRL(100)}` })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Ocultar valores em reais' }));
  reopened.unmount();
  open();
  assertHidden();
  expect(screen.getByRole('button', { name: 'Mostrar valores em reais' }).getAttribute('aria-pressed')).toBe(
    'false',
  );
  client.clear();
});

it('mostra o previsto e o líquido só quando diferem do valor do indicador', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(
    ['financial', 'accounts'],
    [{ id: 'account', isActive: true, chargeEnabled: true, balance: '500.00', forecastBalance: '500.00' }],
  );
  vi.spyOn(api, 'get').mockImplementation((async (path: string) =>
    path === '/financial/entries'
      ? {
          items: [],
          total: 0,
          nextCursor: null,
          totals: {
            settledBalance: '0.00',
            inPending: '0.00',
            outPending: '0.00',
            settledCount: 0,
            inPendingCount: 0,
            outPendingCount: 0,
          },
        }
      : {
          groups: {
            RECEIVED: { count: 2, value: '100.00', netValue: '100.00' },
            CONFIRMED: { count: 1, value: '50.00', netValue: '48.00' },
            PENDING: { count: 0, value: '0.00', netValue: '0.00' },
            OVERDUE: { count: 0, value: '0.00', netValue: '0.00' },
          },
        }) as typeof api.get);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ChargesOverview />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await screen.findByRole('link', { name: 'Saldo: 1 conta, valor oculto' });
  fireEvent.click(screen.getByRole('button', { name: 'Mostrar valores em reais' }));
  // Saldo igual ao previsto: o detalhe volta a ser a quantidade de contas, sem repetir o valor.
  const balance = screen.getByRole('link', { name: `Saldo: 1 conta, ${formatBRL(500)}` });
  expect(within(balance).getByText('1 conta', { ignore: '.sr-only' })).toBeTruthy();
  expect(within(balance).queryByText(/previsto/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Cobranças' }));
  const received = await screen.findByRole('link', { name: `Recebidas: 2 cobranças, ${formatBRL(100)}` });
  expect(within(received).getByText('2 cobranças', { ignore: '.sr-only' })).toBeTruthy();
  expect(within(received).queryByText(/líquido/)).toBeNull();
  const confirmed = screen.getByRole('link', { name: `Confirmadas: 1 cobrança, ${formatBRL(50)}` });
  expect(within(confirmed).getByText(/R\$\s48,00 líquido/)).toBeTruthy();
  client.clear();
});

it('abre no Financeiro com os mesmos totais de Lançamentos: realizado, a receber e a pagar', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(
    ['financial', 'accounts'],
    [
      { id: 'account', isActive: true, chargeEnabled: true, balance: '1000.50', forecastBalance: '1200.00' },
      { id: 'inactive', isActive: false, balance: '99.00', forecastBalance: '99.00' },
    ],
  );
  const get = vi.spyOn(api, 'get').mockResolvedValue({
    items: [],
    total: 9,
    nextCursor: null,
    totals: {
      settledBalance: '-300.00',
      inPending: '400.00',
      outPending: '2573.33',
      settledCount: 3,
      inPendingCount: 4,
      outPendingCount: 2,
    },
  });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ChargesOverview />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const hidden = await screen.findByRole('link', { name: 'Realizado: 3 lançamentos, valor oculto' });
  // Realizado soma o que vence no mês, não o que foi baixado nele: o indicador diz isso, como em Lançamentos.
  expect(within(hidden).getByText('3 lançamentos com vencimento no mês', { ignore: '.sr-only' })).toBeTruthy();
  const receivable = screen.getByRole('link', { name: 'A receber: 4 lançamentos, valor oculto' });
  expect(within(receivable).getByText('4 lançamentos', { ignore: '.sr-only' })).toBeTruthy();
  expect(screen.queryByText(/-R\$\s300,00/)).toBeNull();
  expect(screen.getByRole('link', { name: 'Saldo: 1 conta, valor oculto' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Mostrar valores em reais' }));
  const balance = screen.getByRole('link', { name: `Saldo: 1 conta, ${formatBRL(1000.5)}` });
  expect(within(balance).getByText(/^R\$\s1\.000,50$/, { ignore: '.sr-only' })).toBeTruthy();
  expect(within(balance).getByText(/R\$\s1\.200,00 previsto/)).toBeTruthy();
  const realized = screen.getByRole('link', { name: `Realizado: 3 lançamentos, ${formatBRL(-300)}` });
  expect(within(realized).getByRole('progressbar', { hidden: true }).getAttribute('aria-valuenow')).toBe(
    '33.33333333333333',
  );
  expect(within(realized).getByText(/-R\$\s300,00/, { ignore: '.sr-only' })).toBeTruthy();
  expect(screen.getByRole('link', { name: `A receber: 4 lançamentos, ${formatBRL(400)}` })).toBeTruthy();
  expect(screen.getByRole('link', { name: `A pagar: 2 lançamentos, ${formatBRL(2573.33)}` })).toBeTruthy();
  const month = todayIso().slice(0, 7);
  expect(get).toHaveBeenCalledWith(
    '/financial/entries',
    expect.objectContaining({
      limit: 1,
      from: `${month}-01`,
      to: expect.stringMatching(new RegExp(`^${month}-`)),
    }),
    expect.anything(),
  );
  expect(screen.queryByRole('group', { name: 'Período' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Cobranças' }));
  expect(screen.getByRole('group', { name: 'Período' })).toBeTruthy();
  client.clear();
});

it('sem conta credenciada, a visão Cobranças convida a credenciar no Asaas ou na Efí e o Financeiro segue disponível', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(
    ['financial', 'accounts'],
    [{ id: 'account', isActive: true, isDefault: true, chargeEnabled: false }],
  );
  const get = vi.spyOn(api, 'get').mockResolvedValue({
    items: [],
    total: 2,
    nextCursor: null,
    totals: {
      settledBalance: '80.00',
      inPending: '120.00',
      outPending: '0.00',
      settledCount: 1,
      inPendingCount: 1,
      outPendingCount: 0,
    },
  });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ChargesOverview />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await screen.findByRole('link', { name: 'A receber: 1 lançamento, valor oculto' });
  get.mockClear();
  fireEvent.click(screen.getByRole('button', { name: 'Cobranças' }));
  expect(screen.getByText('Credencie uma conta para emitir cobranças')).toBeTruthy();
  expect(screen.getByText(/Asaas ou à Efí Bank/)).toBeTruthy();
  expect(get).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Financeiro' }));
  expect(screen.queryByText('Credencie uma conta para emitir cobranças')).toBeNull();
  client.clear();
});

it('distingue falha ao consultar contas de ausência de credenciamento e oferece retry', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const get = vi.spyOn(api, 'get').mockImplementation(async (path) => {
    if (path === '/financial/accounts') throw new Error('falha sintética de rede');
    return { items: [], total: 0, totals: {} } as never;
  });
  const view = render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ChargesOverview />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Cobranças' }));
  await screen.findByText('Não foi possível carregar as cobranças.');
  expect(screen.queryByText('Credencie uma conta para emitir cobranças')).toBeNull();
  const attempts = get.mock.calls.filter(([path]) => path === '/financial/accounts').length;
  fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
  await vi.waitFor(() =>
    expect(get.mock.calls.filter(([path]) => path === '/financial/accounts').length).toBeGreaterThan(
      attempts,
    ),
  );
  view.unmount();
  client.clear();
});

it('sem o Financeiro completo no plano, o Saldo não leva a uma página bloqueada', async () => {
  plan.financial = false;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(['financial', 'accounts'], [{ id: 'account', isActive: true, balance: '10.00' }]);
  vi.spyOn(api, 'get').mockResolvedValue({ items: [], total: 0, nextCursor: null });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ChargesOverview />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  expect(await screen.findByText('Saldo: 1 conta, valor oculto')).toBeTruthy();
  expect(screen.queryByRole('link', { name: /^Saldo:/ })).toBeNull();
  client.clear();
});
