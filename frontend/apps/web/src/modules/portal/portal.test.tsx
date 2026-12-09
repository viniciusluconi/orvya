import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { PortalShell } from '@/layouts/PortalShell';
import PortalMattersPage from './PortalMattersPage';

vi.mock('@/lib/auth', async (original) => ({
  ...(await original<typeof import('@/lib/auth')>()),
  useMe: () => ({
    sessionKind: 'PORTAL',
    user: { id: 'u1', name: 'Cliente Portal', platformRole: 'NONE' },
    tenant: null,
    memberships: [],
    features: {},
  }),
  useSignOut: () => vi.fn(),
}));
const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

function portal({ news = [] as unknown[], version = '1.1.4', documents = [] as unknown[] } = {}) {
  vi.spyOn(api, 'get').mockImplementation(
    async (path) =>
      (
        ({
          '/portal/me': { office: { name: 'Silva Advogados' }, contact: { name: 'Cliente' } },
          '/portal/news': news,
          '/portal/matters': [],
          '/portal/documents': documents,
          '/version': { version },
        }) as Record<string, unknown>
      )[path] as never,
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <MemoryRouter initialEntries={['/portal']}>
          <Routes>
            <Route path="/portal" element={<PortalShell />}>
              <Route index element={<PortalMattersPage />} />
            </Route>
          </Routes>
        </MemoryRouter>
      </FeedbackProvider>
    </QueryClientProvider>,
  );
}

it('Novidades só entra no menu do portal quando há comunicado publicado', async () => {
  portal();
  const nav = await screen.findByRole('navigation', { name: 'Portal do cliente' });
  await waitFor(() =>
    expect(api.get).toHaveBeenCalledWith('/portal/news', undefined, { signal: expect.any(AbortSignal) }),
  );
  expect(within(nav).queryByRole('link', { name: 'Novidades' })).toBeNull();
  expect(within(nav).getByRole('link', { name: 'Meu perfil' })).toBeTruthy();
  cleanup();
  portal({
    news: [
      {
        id: 'n1',
        title: 'Recesso de fim de ano',
        body: 'O escritório fecha de 24/12 a 02/01.',
        date: '2026-12-01',
      },
    ],
  });
  expect(
    await within(await screen.findByRole('navigation', { name: 'Portal do cliente' })).findByRole('link', {
      name: 'Novidades',
    }),
  ).toBeTruthy();
});

it('mostra os documentos compartilhados fora dos processos, com a API que traz a lista', async () => {
  portal({
    documents: [
      {
        id: 'd1',
        kind: 'FILE',
        description: 'Contrato de honorários assinado',
        createdAt: '2026-11-10T12:00:00.000Z',
      },
    ],
  });
  const link = await screen.findByRole('link', { name: 'Contrato de honorários assinado' });
  expect(link.getAttribute('href')).toBe('/api/v1/portal/documents/d1/download');
  expect(screen.getByText('Outros documentos')).toBeTruthy();
});

it('com a API anterior, não pede a lista e não mostra o cartão', async () => {
  portal({
    version: '1.1.3',
    documents: [{ id: 'd1', kind: 'FILE', description: 'Contrato', createdAt: '2026-11-10T12:00:00.000Z' }],
  });
  await screen.findByText('Nenhum processo disponível');
  await waitFor(() =>
    expect(api.get).toHaveBeenCalledWith('/version', undefined, { signal: expect.any(AbortSignal) }),
  );
  expect(api.get).not.toHaveBeenCalledWith('/portal/documents', undefined, expect.anything());
  expect(screen.queryByText('Outros documentos')).toBeNull();
});
