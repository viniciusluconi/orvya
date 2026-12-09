import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { usePagedQuery } from './usePagedQuery';
afterEach(cleanup);
it('não oferece linhas do filtro anterior durante a próxima carga', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let resolveNext!: (value: { items: string[]; total: number }) => void;
  const next = new Promise<{ items: string[]; total: number }>((resolve) => {
    resolveNext = resolve;
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MemoryRouter>
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    </MemoryRouter>
  );
  const { result, rerender, unmount } = renderHook(
    ({ filter }) =>
      usePagedQuery({
        queryKey: ['synthetic', filter],
        queryFn: async () => (filter === 'a' ? { items: ['A'], total: 1 } : next),
      }),
    { wrapper, initialProps: { filter: 'a' } },
  );
  await waitFor(() => expect(result.current.rows).toEqual(['A']));
  rerender({ filter: 'b' });
  expect(result.current.rows).toEqual([]);
  expect(result.current.query.isLoading).toBe(true);
  await act(async () => resolveNext({ items: ['B'], total: 1 }));
  await waitFor(() => expect(result.current.rows).toEqual(['B']));
  unmount();
  client.clear();
});
it('recupera página e tamanho da URL e reinicia ao mudar filtro local', async () => {
  const client = new QueryClient();
  const load = vi.fn(async () => ({ items: ['exemplo'], total: 200 }));
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MemoryRouter initialEntries={['/?synthetic.page=3&synthetic.size=60']}>
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    </MemoryRouter>
  );
  const { result, rerender, unmount } = renderHook(
    ({ filter }) => usePagedQuery({ queryKey: ['synthetic', filter], queryFn: load }),
    { wrapper, initialProps: { filter: 'a' } },
  );
  await waitFor(() => expect(result.current.rows).toEqual(['exemplo']));
  expect(result.current.pagination.page).toBe(3);
  expect(result.current.pagination.pageSize).toBe(60);
  rerender({ filter: 'b' });
  await waitFor(() => expect(result.current.pagination.page).toBe(1));
  unmount();
  client.clear();
});
