import type { ReactNode } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import { AddonsTab } from '../plans/AddonsTab';
import { BillingTab } from '../tenant/BillingTab';
import { SubscriptionsTab } from './SubscriptionsTab';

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
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const show = (ui: ReactNode, data: unknown) => {
  vi.spyOn(api, 'get').mockImplementation(
    async (path) =>
      (path === '/superadmin/subscriptions' || path.endsWith('/invoices')
        ? { data: path.endsWith('/invoices') ? [] : data, page: 1, pageSize: 30, total: 1 }
        : path === '/superadmin/plans'
          ? data
          : []) as never,
  );
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <FeedbackProvider>
        <MemoryRouter>{ui}</MemoryRouter>
      </FeedbackProvider>
    </QueryClientProvider>,
  );
};
const subscription = (start: string, end: string) => ({
  id: 's1',
  tenant: { id: 't1', name: 'Escritório Alfa' },
  plan: { code: 'A', name: 'PlanoA' },
  cycle: 'MONTHLY',
  value: '100.00',
  monthlyValue: '100.00',
  customPrice: null,
  isComplimentary: false,
  status: 'ACTIVE',
  billingType: 'PIX',
  currentPeriodStart: start,
  currentPeriodEnd: end,
  pendingPlan: null,
  pendingChangeAt: null,
  cancelAt: null,
  asaasSubscriptionId: 'sub_1',
});
const AHEAD = subscription('2099-01-23T00:00:00.000Z', '2099-02-23T00:00:00.000Z');
const CURRENT = subscription('2026-12-01T00:00:00.000Z', '2099-01-01T00:00:00.000Z');

it('a lista de assinaturas separa o período já pago que ainda vai começar', async () => {
  show(<SubscriptionsTab />, [
    AHEAD,
    { ...CURRENT, id: 's2', tenant: { id: 't2', name: 'Escritório Beta' } },
  ]);
  expect(await screen.findByText(/23\/01\/2099 – 23\/02\/2099/)).toBeTruthy();
  expect(screen.getAllByText('Já pago, ainda vai começar')).toHaveLength(1);
});

it.each([
  [AHEAD, 'Período já pago'],
  [CURRENT, 'Período atual'],
])('a ficha do escritório dá o nome certo ao período', async (s, label) => {
  show(<BillingTab t={{ id: 't1', subscription: s, billingSummary: null } as never} />, []);
  expect(await screen.findByText(label)).toBeTruthy();
});

it('adicionais do plano sem "(s)"', async () => {
  show(<AddonsTab onOpen={vi.fn()} />, [
    {
      id: 'p1',
      name: 'PlanoA',
      isActive: true,
      isPublic: true,
      subscribers: 0,
      addons: [{ type: 'EXTRA_USER', unitPrice: '10.00', included: 1, maxQuantity: 5 }],
    },
  ]);
  expect(await screen.findByText('1 incluído · até 5')).toBeTruthy();
});
