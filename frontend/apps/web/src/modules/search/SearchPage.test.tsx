import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import SearchPage from './SearchPage';

const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

const hit = (id: string, title: string) => ({
  id,
  title,
  type: 'lawsuit',
  typeLabel: 'Processo judicial',
  subtitle: null,
  link: `/app/matters/${id}`,
});

function renderAt(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <SearchPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

it('conta todos os resultados e leva à aba do tipo que passou do corte', async () => {
  const get = vi.spyOn(api, 'get').mockImplementation((async (_url: string, params?: { type?: string }) =>
    params?.type === 'all'
      ? {
          items: [hit('m1', 'Ana x Banco')],
          nextCursor: null,
          total: 1835,
          totals: { lawsuit: 1829, contact: 6 },
        }
      : {
          items: [hit('m2', 'Ana x Seguradora')],
          nextCursor: 'x',
          total: 1829,
          totals: { lawsuit: 1829 },
        }) as typeof api.get);
  renderAt('/app/search?q=ana');
  expect(await screen.findByText('Ana x Banco')).toBeTruthy();
  expect(document.body.textContent).toContain('1.835 resultados');
  expect(screen.queryByRole('button', { name: /^Contatos \(/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Judiciais (1.829)' }));
  expect(await screen.findByText('Ana x Seguradora')).toBeTruthy();
  expect(document.body.textContent).toContain('1.829 resultados');
  fireEvent.click(screen.getByRole('button', { name: 'Próxima página' }));
  await waitFor(() =>
    expect(get).toHaveBeenLastCalledWith(
      '/search',
      { q: 'ana', type: 'lawsuit', totals: 1, limit: 30, cursor: expect.any(String) },
      expect.anything(),
    ),
  );
});
