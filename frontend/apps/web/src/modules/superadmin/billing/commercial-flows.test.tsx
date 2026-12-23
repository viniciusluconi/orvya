import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import { SubscriptionsTab } from '../pages/billing/SubscriptionsTab';
import InvoiceDetailPage from '../pages/InvoiceDetailPage';
import { ChangePlanModal } from './ChangePlanModal';
import { CancelSubscriptionModal } from './CancelSubscriptionModal';

const auth = vi.hoisted(() => ({ areas: ['BILLING'] }));
vi.mock('@/lib/auth', () => ({
  useMe: () => ({
    user: { id: 'operator', platformRole: 'SUPER_ADMIN', platformAreas: auth.areas },
    memberships: [],
  }),
}));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
function mount(
  element: React.ReactNode,
  path = '/superadmin/billing?tab=subscriptions',
  route = '/superadmin/billing',
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <FeedbackProvider>
          <Routes>
            <Route path={route} element={element} />
          </Routes>
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return client;
}
const plan = {
  id: 'p2',
  code: 'NEW',
  name: 'Plano comercial',
  isActive: true,
  prices: [{ cycle: 'MONTHLY', value: '199.00' }],
};
const quote = {
  current: { planCode: 'OLD', planName: 'Atual', cycle: 'MONTHLY', price: '77.00' },
  next: { planCode: 'NEW', planName: 'Novo', cycle: 'MONTHLY', price: '77.00' },
  when: 'NEXT_RENEWAL',
  effectiveAt: '2026-12-03',
  renewalAt: '2026-12-03',
  prorationAmount: '0.00',
  quoteToken: 'a'.repeat(64),
  excess: [{ key: 'monitoredLawsuits', label: 'Processos monitorados', used: 10, max: 3 }],
};

it('F03/F09: acordo é preservado, tabela é uma escolha explícita e monitoramentos suspensos são antecipados', async () => {
  vi.spyOn(api, 'get').mockResolvedValue([plan]);
  const post = vi
    .spyOn(api, 'post')
    .mockImplementation(
      async (_path, body: any) =>
        ({ ...quote, next: { ...quote.next, price: body.customPrice ?? '199.00' } }) as never,
    );
  const client = mount(
    <ChangePlanModal
      endpoint="/superadmin/subscriptions/s1/change-plan"
      current={{ tenantId: 't1', planCode: 'NEW', cycle: 'MONTHLY', customPrice: '77.00' }}
      onClose={vi.fn()}
      onDone={vi.fn()}
    />,
  );
  await screen.findByText('Os mais antigos continuam ativos.', { exact: false });
  expect(screen.getByRole('radio', { name: 'Manter o acordo atual' }).getAttribute('aria-checked')).toBe(
    'true',
  );
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/superadmin/subscriptions/s1/change-plan/preview',
      expect.objectContaining({ customPrice: '77.00' }),
    ),
  );
  expect(screen.getByText('7 monitoramentos ficarão suspensos: os mais recentes.', { exact: false })).toBeTruthy();
  fireEvent.click(screen.getByRole('radio', { name: 'Usar o novo preço de tabela (remover acordo)' }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/superadmin/subscriptions/s1/change-plan/preview',
      expect.objectContaining({ customPrice: null }),
    ),
  );
  client.clear();
});

it('F07: conta somente de cobrança vê escritório como texto e não recebe ação para página bloqueada', async () => {
  const row = {
    id: 's1',
    tenant: { id: 't1', name: 'Escritório autorizado' },
    plan: { code: 'NEW', name: 'Comercial' },
    cycle: 'MONTHLY',
    status: 'ACTIVE',
    customPrice: '77.00',
    value: '77.00',
  };
  vi.spyOn(api, 'get').mockImplementation(
    async (path) =>
      (path === '/superadmin/subscriptions'
        ? { data: [row], page: 1, pageSize: 30, total: 1 }
        : [plan]) as never,
  );
  const client = mount(<SubscriptionsTab />);
  await screen.findByText('Escritório autorizado');
  expect(screen.queryByRole('link', { name: 'Escritório autorizado' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Ações para Escritório autorizado' }));
  expect(screen.queryByRole('menuitem', { name: 'Abrir escritório' })).toBeNull();
  client.clear();
});

it('F07/F11: cobrança sem confirmação oferece verificação e mantém o escritório como resumo autorizado', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    invoice: {
      id: 'i1',
      tenant: { id: 't1', name: 'Escritório autorizado' },
      kind: 'MANUAL',
      status: 'PENDING',
      value: '50.00',
      dueDate: '2026-12-03',
      asaasPaymentId: null,
      failureReason: 'Aguardando confirmação do provedor.',
      issuanceStatus: 'VERIFYING',
    },
    subscription: null,
    timeline: [],
    mode: 'SIMULATED',
  });
  const client = mount(
    <InvoiceDetailPage />,
    '/superadmin/billing/invoices/i1',
    '/superadmin/billing/invoices/:id',
  );
  await screen.findByText('Aguardando confirmação do provedor.');
  expect(screen.queryByRole('link', { name: 'Escritório autorizado' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Verificar emissão' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Reenviar link' })).toBeNull();
  client.clear();
});

it('F12: confirmação usa o cancelamento agendado efetivamente retornado pela API', async () => {
  const done = vi.fn();
  vi.spyOn(api, 'post').mockResolvedValue({
    subscription: { status: 'ACTIVE', cancelAt: '2026-12-03T03:00:00.000Z' },
  });
  const client = mount(
    <CancelSubscriptionModal
      endpoint="/superadmin/tenants/t1/cancel"
      name="Escritório"
      periodEnd="2026-12-03T03:00:00.000Z"
      onClose={vi.fn()}
      onDone={done}
    />,
  );
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).queryByLabelText(/senha/i)).toBeNull();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Agendar cancelamento' }));
  await screen.findByText('Cancelamento agendado para 03/12/2026.');
  expect(done).toHaveBeenCalledOnce();
  client.clear();
});
