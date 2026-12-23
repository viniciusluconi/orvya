import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import type { CaptainStatus } from '@/modules/captain/api';
import PublicationsPage from './PublicationsPage';
import type { Publication } from './types';

vi.mock('@/lib/auth', async (original) => ({
  ...(await original<typeof import('@/lib/auth')>()),
  useMe: () => ({ plan: { limits: { publicationNames: 5 } } }),
  usePerms: () => ({ can: () => true, canCreateActivity: () => true, feature: () => true, readOnly: false }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const item: Publication = {
  id: 'p1',
  searchId: null,
  source: 'IMPORT',
  publishedAt: '2026-11-20T03:00:00.000Z',
  journal: 'DJE-SP',
  content: 'Intimação: manifeste-se a parte autora no prazo de 15 dias.',
  cnjNumber: null,
  cnjFormatted: null,
  status: 'RECEIVED',
  matterId: null,
  matter: null,
  matterSuggestion: null,
  treatedByName: null,
  treatedAt: null,
  activitiesCount: 0,
};

function renderList(items: Publication[], status?: CaptainStatus) {
  vi.spyOn(api, 'get').mockImplementation((async (path: string) => {
    if (path === '/publications/counts')
      return { RECEIVED: items.length, ASSIGNED: 0, REJECTED: 0, searches: 1 };
    if (path === '/publications') return { items, nextCursor: null, total: items.length };
    if (path === '/captain/status' && status) return status;
    if (path.startsWith('/captain/publications/triage') && status) return { items: {} };
    throw new Error(`GET inesperado: ${path}`);
  }) as typeof api.get);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(
    [
      { path: '/app/publications', element: <PublicationsPage /> },
      { path: '/app/publications/:id', element: <h1>Página da publicação</h1> },
    ],
    { initialEntries: ['/app/publications?q=intima%C3%A7%C3%A3o'] },
  );
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <RouterProvider router={router} />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  return router;
}
const rowOf = async (text: string) => (await screen.findByText(text)).closest('li')!;

it('clicar na publicação abre a página dela com a situação e a busca da lista (a aba Todas fica fora da URL); a seleção e o texto selecionado não abrem', async () => {
  const router = renderList([item]);
  const row = await rowOf(item.content);
  expect(within(row).getByRole('link', { name: 'Abrir publicação' }).getAttribute('href')).toBe(
    '/app/publications/p1?status=RECEIVED&q=intima%C3%A7%C3%A3o',
  );

  fireEvent.click(within(row).getByRole('checkbox', { name: /Selecionar publicação de 20\/11\/2026/ }));
  expect(await screen.findByText(/1 selecionad/)).toBeTruthy();
  // Quem só selecionou um trecho para copiar continua na lista.
  const selection = vi
    .spyOn(window, 'getSelection')
    .mockReturnValue({ toString: () => 'prazo de 15 dias' } as Selection);
  fireEvent.click(screen.getByText(item.content));
  selection.mockRestore();
  expect(router.state.location.pathname).toBe('/app/publications');

  fireEvent.click(screen.getByText(item.content));
  await waitFor(() => expect(router.state.location.pathname).toBe('/app/publications/p1'));
  expect(router.state.location.search).toBe('?status=RECEIVED&q=intima%C3%A7%C3%A3o');
  expect(router.state.location.state).toEqual({ fromList: true });
  expect(await screen.findByRole('heading', { name: 'Página da publicação' })).toBeTruthy();
});

it('com a triagem automática parada pelos créditos, a lista avisa e diz o que fazer', async () => {
  const features = {
    editor: true,
    publications: true,
    matters: true,
    copilot: true,
    knowledge: true,
    research: true,
    triage: true,
  };
  const status = { available: true, ready: true, canUse: true, features, triagePaused: true };
  renderList([item], status);
  const warning = await screen.findByText(/A triagem automática parou/);
  expect(warning.textContent).toMatch(/Resumir e sugerir prazo/);
  cleanup();
  // Sem crédito nenhum, o botão da publicação também não responde: o aviso não manda usá-lo.
  renderList([item], { ...status, canUse: false });
  expect((await screen.findByText(/A triagem automática parou/)).textContent).not.toMatch(/Resumir/);
  cleanup();
  renderList([item], { ...status, triagePaused: false });
  await rowOf(item.content);
  await waitFor(() => expect(api.get).toHaveBeenCalledWith('/captain/status', undefined, expect.anything()));
  expect(screen.queryByText(/A triagem automática parou/)).toBeNull();
});
