import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import ContactDetailPage from './ContactDetailPage';

vi.mock('@/lib/auth', () => ({ usePerms: () => ({ readOnly: false, can: () => true }) }));
vi.mock('@/app/quickAdd', () => ({ useQuickAdd: () => vi.fn() }));
vi.mock('@/modules/odsign/api', () => ({ useOdsignEnabled: () => false }));
vi.mock('@/modules/odsign/ContactSignaturesTab', () => ({ ContactSignaturesTab: () => null }));
vi.mock('@/modules/charges/api', () => ({ useContactChargesEnabled: () => false }));
vi.mock('@/modules/charges/ContactChargesTab', () => ({ ContactChargesTab: () => null }));
vi.mock('@/modules/captain/CaptainCards', () => ({ ContactCaptainCard: () => null }));
vi.mock('../tags/TagPicker', () => ({ TagPicker: () => null }));

const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

const contact = {
  id: 'c1',
  name: 'Ana',
  kind: 'PERSON',
  isClient: true,
  phones: [],
  emails: [],
  websites: [],
};

function renderTab(tab: string, related: (url: string, params?: Record<string, unknown>) => unknown) {
  const get = vi.spyOn(api, 'get').mockImplementation((async (
    url: string,
    params?: Record<string, unknown>,
  ) => {
    if (url === '/contacts/c1') return contact;
    if (url === '/contacts/c1/summary')
      return { counts: { matters: 1829 }, expenses: null, honoraries: null };
    return related(url, params);
  }) as typeof api.get);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <MemoryRouter initialEntries={[`/app/contacts/c1/${tab}`]}>
          <Routes>
            <Route path="/app/contacts/:id/:tab" element={<ContactDetailPage />} />
          </Routes>
        </MemoryRouter>
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  return get;
}

it('a aba Processos pagina e informa o total, sem parar em 200', async () => {
  const get = renderTab('matters', (_url, params) => ({
    items: [
      { id: 'm', title: params?.cursor ? 'Da página 2' : 'Da página 1', type: 'CASE', status: 'ACTIVE' },
    ],
    nextCursor: params?.cursor ? null : 'x',
    total: 1829,
  }));
  expect(await screen.findByText('Da página 1')).toBeTruthy();
  expect(document.body.textContent).toContain('1.829');
  fireEvent.click(screen.getByRole('button', { name: 'Próxima página' }));
  expect(await screen.findByText('Da página 2')).toBeTruthy();
  expect(get).toHaveBeenLastCalledWith(
    '/contacts/c1/related/matters',
    { limit: 30, cursor: expect.any(String), kind: undefined },
    expect.anything(),
  );
});

it('adiantamentos e despesas são recortados no servidor', async () => {
  const get = renderTab('expenses', () => ({ items: [], nextCursor: null, total: 0 }));
  expect(await screen.findByText('Nenhum adiantamento encontrado')).toBeTruthy();
  fireEvent.click(screen.getByRole('tab', { name: 'Despesas' }));
  await waitFor(() =>
    expect(get).toHaveBeenLastCalledWith(
      '/contacts/c1/related/expenses',
      { limit: 30, cursor: undefined, kind: 'CLIENT_EXPENSE' },
      expect.anything(),
    ),
  );
});
