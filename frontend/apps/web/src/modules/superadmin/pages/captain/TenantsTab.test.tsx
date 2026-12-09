import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import fixtures from '@/test/fixtures/superadmin.json';
import { TenantsTab } from './TenantsTab';

const me = vi.hoisted(() => ({ current: null as unknown }));
vi.mock('@/lib/auth', () => ({ useMe: () => me.current }));
me.current = fixtures.me;
const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
  me.current = fixtures.me;
});

const POLICY = {
  enabled: true,
  model: 'claude-sonnet-5-5',
  models: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'],
  effort: 'medium',
  efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
  extraActionCents: 20,
  defaultIncludedActions: 100,
  defaultDocuments: 50,
  defaultAssistants: 3,
  plans: [
    {
      id: 'p1',
      code: 'essencial',
      name: 'Essencial',
      isActive: true,
      enabled: true,
      includedActions: 100,
      documents: 50,
      assistants: 3,
    },
  ],
};

const OFFICES = {
  month: '2026-11',
  closed: true,
  extraActionCents: 20,
  offices: [
    {
      tenantId: 't1',
      name: 'Souza Advogados',
      plan: 'Essencial',
      members: 'ALL',
      monthlyActionLimit: null,
      actions: 150,
      includedActions: 100,
      extraActions: 50,
      extraCents: 1000,
      invoice: null,
      canInvoice: true,
    },
  ],
};

function open() {
  vi.spyOn(api, 'get').mockImplementation(
    async (path: string) => (path.endsWith('/policy') ? { policy: POLICY } : OFFICES) as never,
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <FeedbackProvider>
          <TenantsTab />
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

it('salva a franquia de respostas de cada plano, sem tocar nas demais opções', async () => {
  open();
  const input = await screen.findByLabelText('Respostas incluídas no plano Essencial');
  const put = vi.spyOn(api, 'put').mockResolvedValue({ policy: POLICY } as never);
  fireEvent.change(input, { target: { value: '250' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/superadmin/captain/offices/policy', {
      plans: [{ id: 'p1', enabled: true, includedActions: 250, documents: 50, assistants: 3 }],
    }),
  );
});

it('mostra o consumo do mês e emite a cobrança das respostas extras', async () => {
  open();
  expect(await screen.findByText('Souza Advogados')).toBeTruthy();
  expect(screen.getByText('150 / 100')).toBeTruthy();
  expect(screen.getByText('Toda a equipe')).toBeTruthy();
  const post = vi.spyOn(api, 'post').mockResolvedValue({ invoice: { id: 'i1' } } as never);
  fireEvent.click(screen.getByRole('button', { name: 'Emitir cobrança' }));
  const dialog = await screen.findByRole('dialog', { name: 'Emitir cobrança do Captain' });
  expect(within(dialog).getByText(/50 respostas além da franquia/)).toBeTruthy();
  fireEvent.change(within(dialog).getByLabelText('Forma de pagamento'), { target: { value: 'BOLETO' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Emitir' }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/superadmin/captain/offices/t1/invoice',
      expect.objectContaining({ month: '2026-11', billingType: 'BOLETO' }),
    ),
  );
});
