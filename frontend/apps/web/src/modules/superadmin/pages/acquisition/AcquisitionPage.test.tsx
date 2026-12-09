import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import AcquisitionPage, { type AcquisitionReport } from './AcquisitionPage';

vi.mock('@/lib/auth', () => ({
  useMe: () => ({
    user: { id: 'sa', platformRole: 'SUPER_ADMIN', platformAreas: ['CLIENTS'], isPrimarySuperAdmin: true },
    features: {},
  }),
}));
const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((c) => c.clear());
  vi.restoreAllMocks();
});

const row = (key: string, label: string, extra: Partial<AcquisitionReport['rows'][number]> = {}) => ({
  key,
  label,
  visits: 340,
  clicks: 25,
  signups: 4,
  trials: 4,
  imported: 3,
  treated: 2,
  paid: 1,
  mrrCents: 21900,
  firstPaidCents: 21900,
  trialExpired: 1,
  canceled: 0,
  spendCents: null,
  costPerCustomerCents: null,
  ...extra,
});

function open() {
  const get = vi.spyOn(api, 'get').mockImplementation(async (path, query) => {
    if (path === '/superadmin/partners')
      return {
        items: [
          {
            id: 'p1',
            code: 'CAA-PR',
            name: 'CAA do Paraná',
            kind: 'CAA',
            couponCode: 'CAAPR20',
            contactName: null,
            contactEmail: null,
            contactPhone: null,
            conditions: null,
            isActive: true,
          },
        ],
      } as never;
    if (path === '/superadmin/acquisition/spend')
      return {
        items: [
          {
            month: '2026-11',
            channel: 'GOOGLE_ADS',
            label: 'Google Ads',
            amountCents: 50050,
            notes: null,
            updatedAt: '',
          },
        ],
        channels: [{ value: 'GOOGLE_ADS', label: 'Google Ads' }],
      } as never;
    const dimension = (query as { dimension: string }).dimension;
    const rows =
      dimension === 'channel'
        ? [row('GOOGLE_ADS', 'Google Ads', { spendCents: 50050, costPerCustomerCents: 50050 })]
        : [row('google', 'google')];
    return {
      from: '2026-10-20',
      to: '2026-11-18',
      dimension,
      rows,
      totals: row('', 'Total', { spendCents: 50050, costPerCustomerCents: 50050 }),
    } as never;
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <FeedbackProvider>
          <AcquisitionPage />
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return get;
}

it('mostra o funil por origem e, por canal, o gasto e o custo por cliente', async () => {
  const get = open();
  const table = await screen.findByRole('table', { name: 'Funil de aquisição' });
  expect(await within(table).findByText('google')).toBeTruthy();
  expect(within(table).getByText('25%')).toBeTruthy();
  expect(within(table).queryByText('Custo por cliente')).toBeNull();
  fireEvent.change(screen.getByLabelText('Agrupar por'), { target: { value: 'channel' } });
  await waitFor(() =>
    expect(get).toHaveBeenCalledWith(
      '/superadmin/acquisition',
      expect.objectContaining({ dimension: 'channel' }),
      expect.anything(),
    ),
  );
  const byChannel = await screen.findByRole('table', { name: 'Funil de aquisição' });
  expect(await within(byChannel).findByText('Google Ads')).toBeTruthy();
  expect(within(byChannel).getByText('Custo por cliente')).toBeTruthy();
  // Gasto mensal por canal e Convênios saíram da página (Convênios virou aba de Planos).
  expect(screen.queryByRole('table', { name: 'Gastos' })).toBeNull();
  expect(screen.queryByRole('table', { name: 'Convênios' })).toBeNull();
});
