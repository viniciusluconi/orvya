import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import EntriesTab from './EntriesTab';

vi.mock('@/lib/auth', () => ({ usePerms: () => ({ can: () => true, readOnly: true, feature: () => true }) }));
vi.mock('@/app/quickAdd', () => ({ useQuickAdd: () => vi.fn() }));
vi.mock('./FinancialPage', () => ({ AddEntryMenu: () => null }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('não apresenta saldo zero quando a consulta de contas falha', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.spyOn(api, 'get').mockImplementation(async (path) => {
    if (path === '/financial/accounts') throw new Error('falha sintética de rede');
    if (path === '/financial/categories') return { items: [] } as never;
    if (path === '/financial/cost-centers') return [] as never;
    return {
      items: [],
      total: 1,
      nextCursor: null,
      totals: {
        settledBalance: '25',
        settledCount: 1,
        inPending: '0',
        inPendingCount: 0,
        outPending: '0',
        outPendingCount: 0,
      },
    } as never;
  });
  const view = render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <FeedbackProvider>
          <EntriesTab />
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await screen.findByText('Não foi possível carregar o saldo.');
  expect(screen.queryByRole('link', { name: /^Saldo:/ })).toBeNull();
  expect(screen.getByText('Realizado')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Tentar novamente' })).toBeTruthy();
  view.unmount();
  client.clear();
});

it('mostra a situação da cobrança em português, sem o código do provedor', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const entry = {
    id: 'e1',
    direction: 'IN',
    kind: 'STANDALONE',
    description: 'Honorários de novembro',
    value: '100.00',
    status: 'pending',
    settled: false,
    dueDate: '2026-11-20',
    settledAt: null,
    counterpart: { id: 'c1', name: 'Cliente' },
    counterpartId: 'c1',
    accountId: 'a1',
    account: { id: 'a1', name: 'Caixa', chargeEnabled: true, chargeProvider: 'ASAAS' },
    category: { id: 'k1', name: 'Honorários', color: 'var(--primary)', parentId: null },
    categoryId: 'k1',
    costCenter: null,
    costCenterId: null,
    matter: null,
    matterId: null,
    billId: null,
    bill: null,
    attachments: [],
    isTransfer: false,
    documentNumber: null,
    recurrenceGroupId: null,
    recurringMonthly: false,
    transferId: null,
    chargeExternalId: 'pay_1',
    chargeStatus: 'PENDING',
    chargeUrl: null,
    boletoUrl: null,
    identificationField: null,
    pixPayload: null,
  };
  vi.spyOn(api, 'get').mockImplementation(async (path) => {
    if (path === '/financial/accounts') return [] as never;
    if (path === '/financial/categories') return { items: [] } as never;
    if (path === '/financial/cost-centers') return [] as never;
    return {
      items: [entry],
      total: 1,
      nextCursor: null,
      totals: {
        settledBalance: '0',
        settledCount: 0,
        inPending: '100',
        inPendingCount: 1,
        outPending: '0',
        outPendingCount: 0,
      },
    } as never;
  });
  const view = render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <FeedbackProvider>
          <EntriesTab />
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  expect(await screen.findByText('Boleto: Aguardando pagamento')).toBeTruthy();
  expect(screen.queryByText(/PENDING/)).toBeNull();
  // A categoria aparece como badge.
  const category = screen.getByText('Honorários');
  expect(category.getAttribute('data-slot')).toBe('badge');
  expect(category.getAttribute('data-category')).toBe('k1');
  view.unmount();
  client.clear();
});
