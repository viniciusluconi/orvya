import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import EntriesTab from './EntriesTab';

vi.mock('@/lib/auth', () => ({ usePerms: () => ({ can: () => true, readOnly: true }) }));
vi.mock('@/app/quickAdd', () => ({ useQuickAdd: () => vi.fn() }));
vi.mock('./FinancialPage', () => ({ AddEntryMenu: () => null }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('não apresenta saldo zero quando a consulta de contas falha', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.spyOn(api, 'get').mockImplementation(async (path) => {
    if (path === '/financial/accounts') throw new Error('falha sintética de rede');
    if (path === '/financial/categories') return { items: [] } as never;
    if (path === '/financial/cost-centers') return [] as never;
    return { items: [], total: 1, nextCursor: null, totals: { settledBalance: '25', settledCount: 1, inPending: '0', inPendingCount: 0, outPending: '0', outPendingCount: 0 } } as never;
  });
  const view = render(<QueryClientProvider client={client}><MemoryRouter><FeedbackProvider><EntriesTab /></FeedbackProvider></MemoryRouter></QueryClientProvider>);
  await screen.findByText('Não foi possível carregar o saldo.');
  expect(screen.queryByRole('link', { name: /^Saldo:/ })).toBeNull();
  expect(screen.getByText('Realizado')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Tentar novamente' })).toBeTruthy();
  view.unmount(); client.clear();
});
