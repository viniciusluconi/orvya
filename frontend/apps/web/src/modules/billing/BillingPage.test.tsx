import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import BillingPage from './BillingPage';

const perms = { readOnly: false };
vi.mock('@/lib/auth', async (original) => ({
  ...(await original<object>()),
  usePerms: () => ({ can: () => true, feature: () => true, readOnly: perms.readOnly }),
}));
vi.mock('@/app/quickAdd', () => ({ useQuickAdd: () => vi.fn() }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  perms.readOnly = false;
});

const row = {
  matterId: null,
  matter: null,
  consultationId: null,
  consultation: null,
  clientId: 'c1',
  client: { id: 'c1', name: 'Cliente Um' },
  responsibleId: 'u1',
  billId: null,
};
const honorary = {
  ...row,
  id: 'h1',
  kind: 'SUCCESS_PERCENTAGE',
  status: 'PENDING_SUCCESS',
  description: 'Êxito',
  dueDate: null,
  value: null,
  successPct: '12.5',
  receivedValue: null,
};
const expense = {
  ...row,
  id: 'x1',
  kind: 'CLIENT_EXPENSE',
  status: 'TO_REIMBURSE',
  description: 'Custas',
  date: '2026-11-10T00:00:00.000Z',
  value: '100',
  attachments: [],
};
const summary = {
  honoraries: { count: 1, gross: '10', billedReceivedNet: '0', toBillNet: '10', toBillGross: '10' },
  expenses: { count: 1, reimbursed: '0', toReimburse: '100' },
  advances: { count: 1, advanced: '300', used: '100', balance: '200' },
};

function mount(tab: 'honoraries' | 'expenses', loadSummary: () => Promise<unknown>) {
  vi.spyOn(api, 'get').mockImplementation(async (path) => {
    if (path === '/billing/summary') return (await loadSummary()) as never;
    if (path === '/lookups/members') return [] as never;
    return { items: [path === '/honoraries' ? honorary : expense], total: 1, nextCursor: null } as never;
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[`/${tab}`]}>
        <FeedbackProvider>
          <Routes>
            <Route path="/:billingTab" element={<BillingPage embedded />} />
          </Routes>
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const ok = async () => summary;

it.each([
  ['honoraries', 'Total lançado (bruto)', 'Êxito'],
  ['expenses', 'Total a reembolsar', 'Custas'],
] as const)('totais de %s: a falha da consulta não vira R$ 0,00', async (tab, label, item) => {
  let fail = true;
  mount(tab, async () => {
    if (fail) throw new Error('falha sintética de rede');
    return summary;
  });
  expect(await screen.findByText('Não foi possível carregar os totais.')).toBeTruthy();
  expect(await screen.findByText(item)).toBeTruthy();
  expect(screen.queryByText(label)).toBeNull();
  expect(screen.queryByText(/R\$\s0,00/)).toBeNull();
  fail = false;
  fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
  expect(await screen.findByText(label)).toBeTruthy();
});

it('totais ainda carregando não aparecem como R$ 0,00', async () => {
  mount('honoraries', () => new Promise(() => undefined));
  expect(await screen.findByText('Êxito')).toBeTruthy();
  expect(screen.getByText('Total lançado (bruto)')).toBeTruthy();
  expect(screen.queryByText(/R\$\s0,00/)).toBeNull();
});

it('percentual no êxito aparece com vírgula', async () => {
  mount('honoraries', ok);
  expect(await screen.findByText('12,5% no êxito')).toBeTruthy();
});

it.each(['honoraries', 'expenses'] as const)(
  'somente leitura: a lista de %s não oferece editar nem excluir',
  async (tab) => {
    mount(tab, ok);
    expect((await screen.findAllByRole('button', { name: 'Excluir' })).length).toBeGreaterThan(0);
    cleanup();
    perms.readOnly = true;
    mount(tab, ok);
    await screen.findByText(tab === 'honoraries' ? 'Êxito' : 'Custas');
    expect(screen.queryByRole('button', { name: 'Excluir' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Editar' })).toBeNull();
  },
);

it('adiantamentos: "Total utilizado" diz que soma também as despesas já reembolsadas', async () => {
  mount('expenses', ok);
  fireEvent.click(await screen.findByText('Adiantamentos'));
  await waitFor(() => expect(screen.getByText('Total utilizado')).toBeTruthy());
  expect(screen.getByText('Todas as despesas, inclusive as já reembolsadas')).toBeTruthy();
});
