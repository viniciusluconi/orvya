import { cleanup, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import fixtures from '@/test/fixtures/superadmin.json';
import BillingPage, { type BillingSummary } from './BillingPage';

vi.mock('@/lib/auth', () => ({
  useMe: () => ({
    user: {
      id: 'operator',
      platformRole: 'SUPER_ADMIN',
      platformAreas: ['BILLING'],
      isPrimarySuperAdmin: false,
    },
    memberships: [],
  }),
}));
const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

const SUMMARY: BillingSummary = {
  mode: 'SANDBOX',
  mrr: '1990.00',
  payingSubscriptions: 10,
  complimentary: 1,
  receivedMonth: '995.00',
  receivedCount: 5,
  openValue: '398.00',
  openCount: 2,
  overdueValue: '199.00',
  overdueCount: 1,
  delinquentTenants: 1,
  reconciliationOpen: 2,
  webhookFailed: 0,
};
const POLICY = {
  enabled: true,
  overdueNoticeDays: [1, 5],
  suspendAfterDays: 15,
  cancelAfterDays: 0,
  notifyAllAdmins: true,
  skipComplimentary: true,
};

function Location() {
  const location = useLocation();
  return (
    <output aria-label="Endereço">
      {location.pathname}
      {location.search}
    </output>
  );
}

function renderPage(path: string) {
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/superadmin/billing/summary') return SUMMARY as never;
    if (url === '/superadmin/dunning/policy') return POLICY as never;
    if (url === '/superadmin/settings') return fixtures.settings as never;
    return { data: [], page: 1, pageSize: 30, total: 0 } as never;
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <FeedbackProvider>
          <Routes>
            <Route
              path="/superadmin/billing"
              element={
                <>
                  <BillingPage />
                  <Location />
                </>
              }
            />
          </Routes>
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('cobranças da plataforma', () => {
  it('mostra no topo só o que pede ação, sem a faixa de indicadores', async () => {
    renderPage('/superadmin/billing');
    expect(await screen.findByText('2 divergência(s) aberta(s) com o provedor')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Indicadores' })).toBeNull();
    expect(screen.queryByText('Receita mensal recorrente')).toBeNull();
    const tabs = within(screen.getByRole('tablist', { name: 'Cobranças' }));
    expect(tabs.getAllByRole('tab').map((tab) => tab.textContent?.replace(/\d+$/, ''))).toEqual([
      'Faturas',
      'Assinaturas',
      'Inadimplência',
      'Conferência',
      'Regras',
      'Resultados',
    ]);
  });

  it('leva o endereço antigo das regras (Inadimplência › Regras de cobrança) para a aba Regras', async () => {
    renderPage('/superadmin/billing?tab=dunning&section=policy');
    expect(await screen.findByRole('heading', { name: 'Cobrança automática' })).toBeTruthy();
    expect(screen.getByLabelText('Endereço').textContent).toBe('/superadmin/billing?tab=rules');
    expect(
      within(screen.getByRole('tablist', { name: 'Cobranças' }))
        .getByRole('tab', { name: /Regras/ })
        .getAttribute('aria-selected'),
    ).toBe('true');
    // A pré-visualização só informativa da régua saiu; ficam as regras editáveis.
    expect(screen.queryByRole('heading', { name: 'Como ficará a cobrança' })).toBeNull();
    expect(await screen.findByRole('heading', { name: 'Cobrança' })).toBeTruthy();
  });
});
