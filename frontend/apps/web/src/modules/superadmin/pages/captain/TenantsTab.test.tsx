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
  models: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'],
  efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
  routes: {
    standard: { model: 'claude-sonnet-5-5', effort: 'medium' },
    strong: { model: 'claude-opus-5-5', effort: 'high' },
    light: { model: 'claude-haiku-5-5', effort: 'low' },
    fallback: null,
  },
  prices: {},
  credit: { valueCents: 10, marginPct: 30, usdBrl: 5.5, minPerQuestion: 1 },
  defaultCredits: 500,
  defaultDocuments: 50,
  defaultAssistants: 3,
  plans: [
    {
      id: 'p1',
      code: 'essencial',
      name: 'Essencial',
      isActive: true,
      enabled: true,
      credits: 500,
      documents: 50,
      assistants: 3,
    },
  ],
};

const route = (name: string, answers: number, credits: number) => ({
  route: name,
  answers,
  failed: 0,
  inputTokens: 1_250_000,
  outputTokens: 42_000,
  costUsd: 1.5,
  costBrl: 8.25,
  credits,
});

const OFFICES = {
  month: '2026-11',
  usdBrl: 5.5,
  offices: [
    {
      tenantId: 't1',
      name: 'Souza Advogados',
      plan: 'Essencial',
      members: 'ALL',
      monthlyCreditLimit: null,
      actions: 150,
      credits: 512.5,
      totalCredits: 500,
      costUsd: 12.3456,
      costBrl: 67.9,
    },
  ],
  routes: [
    route('standard', 120, 300),
    route('strong', 30, 212.5),
    route('light', 300, 3),
    route('fallback', 0, 0),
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

it('salva os créditos de cada plano, sem tocar nas demais opções', async () => {
  open();
  const input = await screen.findByLabelText('Créditos por mês no plano Essencial');
  const put = vi.spyOn(api, 'put').mockResolvedValue({ policy: POLICY } as never);
  fireEvent.change(input, { target: { value: '800' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/superadmin/captain/offices/policy', {
      plans: [{ id: 'p1', enabled: true, credits: 800, documents: 50, assistants: 3 }],
    }),
  );
});

it('mostra o gasto do mês por rota e os créditos de cada escritório', async () => {
  open();
  expect(await screen.findByText('Souza Advogados')).toBeTruthy();
  expect(screen.getByText('512,5 / 500')).toBeTruthy();
  expect(screen.getByText('Toda a equipe')).toBeTruthy();
  const routes = screen.getByRole('region', { name: 'Gasto por rota' });
  expect(within(routes).getByText('Forte')).toBeTruthy();
  expect(within(routes).getByText('212,5')).toBeTruthy();
  expect(within(routes).getAllByText('1,3 mi / 42 mil')).toHaveLength(4);
  // A cobrança de respostas extras saiu: o Assistente para quando os créditos acabam.
  expect(screen.queryByRole('button', { name: 'Emitir cobrança' })).toBeNull();
});
