import { cleanup, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import OfficeDetailPage from '../pages/accounts/OfficeDetailPage';
import { TenantActionModal, type TenantDetail } from './TenantActionModal';

vi.mock('@/lib/auth', () => ({
  useMe: () => ({
    user: {
      id: 'op',
      platformRole: 'SUPER_ADMIN',
      platformAreas: ['BILLING', 'CLIENTS'],
      isPrimarySuperAdmin: true,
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

const office = (status: string, subscription: Partial<NonNullable<TenantDetail['subscription']>>) =>
  ({
    id: 'office',
    name: 'Silva Advocacia',
    status,
    createdAt: '2026-01-05T12:00:00.000Z',
    activeMembers: 1,
    usage: {},
    limits: {},
    limitSources: {},
    recentAudit: [],
    subscription: {
      id: 'sub',
      cycle: 'MONTHLY',
      isComplimentary: false,
      cancelAt: null,
      plan: { id: 'p', code: 'PROFISSIONAL', name: 'Escritório' },
      ...subscription,
    },
  }) as unknown as TenantDetail;

function show(element: React.ReactElement, path = '/') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <MemoryRouter initialEntries={[path]}>{element}</MemoryRouter>
      </FeedbackProvider>
    </QueryClientProvider>,
  );
}

it('reativar diz o que acontece com o teste grátis, a fatura e o cancelamento agendado', () => {
  vi.spyOn(api, 'get').mockResolvedValue([] as never);
  const text = (t: TenantDetail) => {
    show(<TenantActionModal t={t} modal="reactivate" onClose={vi.fn()} />);
    const content = within(screen.getByRole('dialog')).getByText(/escritório/, { selector: 'p' }).textContent;
    cleanup();
    return content;
  };
  expect(text(office('SUSPENDED', { status: 'TRIAL' }))).toContain(
    'volta ao teste grátis com o prazo que já tinha',
  );
  expect(text(office('CANCELED', { status: 'CANCELED' }))).toContain(
    'Uma nova fatura do plano escolhido é emitida',
  );
  show(
    <TenantActionModal
      t={office('SUSPENDED', { status: 'ACTIVE', cancelAt: '2027-02-10T00:00:00.000Z' })}
      modal="reactivate"
      onClose={vi.fn()}
    />,
  );
  expect(screen.getByText(/O cancelamento agendado para 10\/02\/2027 continua valendo/)).toBeTruthy();
});

it('o escritório cancelado pode receber a contratação de novo', async () => {
  vi.spyOn(api, 'get').mockImplementation(async (url) =>
    url === '/superadmin/tenants/office'
      ? (office('CANCELED', { status: 'CANCELED' }) as never)
      : ({ data: [], page: 1, pageSize: 30, total: 0 } as never),
  );
  show(
    <Routes>
      <Route path="/superadmin/accounts/offices/:id" element={<OfficeDetailPage />} />
    </Routes>,
    '/superadmin/accounts/offices/office',
  );
  expect(await screen.findByRole('button', { name: 'Enviar contratação' })).toBeTruthy();
});
