import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import { ReconciliationTab } from './ReconciliationTab';

vi.mock('@/lib/auth', () => ({
  useMe: () => ({
    user: { id: 'op', platformRole: 'SUPER_ADMIN', platformAreas: ['BILLING'], isPrimarySuperAdmin: true },
    memberships: [],
  }),
}));

const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

const run = (extra: object) => ({
  id: 'run',
  scope: 'TENANTS',
  status: 'DONE',
  startedAt: '2026-12-22T06:30:00.000Z',
  finishedAt: '2026-12-22T06:31:00.000Z',
  totals: { checked: 1, divergences: 1, autoFixed: 1, open: 0, skipped: 3 },
  error: null,
  ...extra,
});

function show(result: object) {
  vi.spyOn(api, 'get').mockResolvedValue({ data: [result], page: 1, pageSize: 30, total: 1 } as never);
  vi.spyOn(api, 'post').mockResolvedValue(result as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <FeedbackProvider>
          <ReconciliationTab />
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Conferir agora' }));
}

it('a conferência diz quantas cobranças avulsas ficaram fora', async () => {
  show(run({}));
  expect(screen.getByText(/As cobranças avulsas e os carnês dos escritórios ficam fora/)).toBeTruthy();
  expect(
    await screen.findByText('Conferência concluída: 1 verificada, 1 corrigida, 3 avulsas fora.'),
  ).toBeTruthy();
});

it('conta que não respondeu não termina em verde', async () => {
  const error =
    '1 conta não foi conferida, porque a consulta ao provedor falhou: Conta padrão (Silva Advocacia).';
  show(run({ status: 'DONE_WITH_ERRORS', error }));
  expect(await screen.findByText(/nem todas as contas responderam/)).toBeTruthy();
  expect(await screen.findByText('Concluída com falhas')).toBeTruthy();
  expect(screen.getByText(error)).toBeTruthy();
});
