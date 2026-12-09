import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import type { ChargeRow } from './api';
import { ChargesList, EMPTY_LIST_FILTERS } from './ChargesList';

vi.mock('@/lib/auth', async (original) => ({
  ...(await original<typeof import('@/lib/auth')>()),
  usePerms: () => ({
    can: () => true,
    canCreateActivity: () => true,
    feature: () => true,
    planFeature: () => true,
    readOnly: false,
  }),
}));

const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

const row = {
  id: 'pay_1',
  kind: 'CHARGE',
  customerName: 'Maria Souza',
  customerEmail: null,
  value: '150.00',
  description: 'Acordo',
  billingType: 'PIX',
  billingTypeLabel: 'Pix',
  status: 'PENDING',
  statusLabel: 'Aguardando pagamento',
  group: 'PENDING',
  dueDate: '2026-12-01',
  paymentDate: null,
  dateCreated: '2026-11-10',
  origin: null,
} as unknown as ChargeRow;

/** API da conta Asaas; `listSorts` ausente é a API publicada antes da ordenação por emissão. */
function mockApi(listSorts?: string[], contactLinks?: boolean) {
  return vi.spyOn(api, 'get').mockImplementation(async (path) => {
    if (path === '/financial/accounts/acc/charge-provider') {
      return {
        provider: 'ASAAS',
        settings: {},
        capabilities: {
          customers: true,
          invoices: false,
          installments: true,
          webhookAutoSetup: true,
          billingTypes: ['BOLETO', 'PIX'],
          installmentBillingTypes: null,
          editableFields: [],
        },
        listSorts,
        contactLinks,
      } as never;
    }
    if (path === '/financial/charges')
      return { items: [row], total: 1, totalValue: '150.00', existing: 1, page: 1, pageSize: 30 } as never;
    return {} as never;
  });
}
const listQueries = (get: ReturnType<typeof mockApi>) =>
  get.mock.calls
    .filter(([path]) => path === '/financial/charges')
    .map(([, query]) => query as Record<string, unknown>);

function open() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <MemoryRouter>
          <ChargesList
            accountId="acc"
            filters={EMPTY_LIST_FILTERS}
            onFilters={vi.fn()}
            creating={false}
            setCreating={vi.fn()}
          />
        </MemoryRouter>
      </FeedbackProvider>
    </QueryClientProvider>,
  );
}

it('ordena pela emissão, da mais recente para a mais antiga, e a coluna Emissão alterna a ordem', async () => {
  const get = mockApi(['name', 'value', 'description', 'billingType', 'dueDate', 'created']);
  open();
  await screen.findByText('Maria Souza');
  expect(listQueries(get)).toHaveLength(1);
  expect(listQueries(get)[0]).toMatchObject({ sort: 'created', dir: 'desc' });
  expect(screen.getByRole('columnheader', { name: /Emissão/ }).getAttribute('aria-sort')).toBe('descending');
  fireEvent.click(screen.getByRole('button', { name: /Emissão/ }));
  await waitFor(() => expect(listQueries(get).at(-1)).toMatchObject({ sort: 'created', dir: 'asc' }));
});

it('com a API anterior segue pelo vencimento, sem ordenar a emissão e sem buscar a lista duas vezes', async () => {
  const get = mockApi();
  open();
  await screen.findByText('Maria Souza');
  expect(listQueries(get)).toHaveLength(1);
  expect(listQueries(get)[0]).toMatchObject({ sort: 'dueDate', dir: 'desc' });
  expect(screen.getByRole('columnheader', { name: 'Emissão' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Emissão/ })).toBeNull();
});

it('com o vínculo de contatos na API, marca a cobrança sem contato e oferece vincular', async () => {
  mockApi(undefined, true);
  open();
  await screen.findByText('Maria Souza');
  expect(screen.getByText('Sem contato vinculado')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Vincular ao cadastro de contatos' })).toBeTruthy();
});

it('sem o vínculo de contatos na API publicada, não mostra a ação nem o aviso', async () => {
  mockApi();
  open();
  await screen.findByText('Maria Souza');
  expect(screen.queryByText('Sem contato vinculado')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Vincular ao cadastro de contatos' })).toBeNull();
});
