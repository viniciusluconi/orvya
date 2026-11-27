import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import { AuthCtx } from '@/lib/authContext';
import PublicationsPage from './PublicationsPage';
import type { Publication } from './types';

vi.mock('@/lib/auth', async (original) => ({
  ...(await original<typeof import('@/lib/auth')>()),
  useMe: () => ({ plan: { limits: { publicationNames: 5 } } }),
  usePerms: () => ({ can: () => true, canCreateActivity: () => true, feature: () => true, readOnly: false }),
}));

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const item: Publication = {
  id: 'p1', searchId: null, source: 'IMPORT', publishedAt: '2026-11-20T03:00:00.000Z', journal: 'DJE-SP',
  content: 'Intimação: manifeste-se a parte autora no prazo de 15 dias.', cnjNumber: null, cnjFormatted: null, status: 'RECEIVED',
  matterId: null, matter: null, matterSuggestion: null, treatedByName: null, treatedAt: null, activitiesCount: 0,
};
const analyzed: Publication = { ...item, id: 'p2', content: 'Segunda intimação, já analisada com IA.', hasAiAnalysis: true };

function renderList(items: Publication[]) {
  vi.spyOn(api, 'get').mockImplementation((async (path: string) => {
    if (path === '/publications/counts') return { RECEIVED: items.length, ASSIGNED: 0, REJECTED: 0, searches: 1 };
    if (path === '/publications') return { items, nextCursor: null, total: items.length };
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
    <AuthCtx.Provider value={{ features: { aiAnalysis: true } } as never}>
      <QueryClientProvider client={client}><FeedbackProvider><RouterProvider router={router} /></FeedbackProvider></QueryClientProvider>
    </AuthCtx.Provider>,
  );
  return router;
}
const rowOf = async (text: string) => (await screen.findByText(text)).closest('li')!;

it('clicar na publicação abre a página dela com a aba e a busca da lista; a seleção e o texto selecionado não abrem', async () => {
  const router = renderList([item]);
  const row = await rowOf(item.content);
  expect(within(row).getByRole('link', { name: 'Abrir publicação' }).getAttribute('href')).toBe('/app/publications/p1?status=RECEIVED&q=intima%C3%A7%C3%A3o');

  fireEvent.click(within(row).getByRole('checkbox', { name: /Selecionar publicação de 20\/11\/2026/ }));
  expect(await screen.findByText(/1 selecionad/)).toBeTruthy();
  // Quem só selecionou um trecho para copiar continua na lista.
  const selection = vi.spyOn(window, 'getSelection').mockReturnValue({ toString: () => 'prazo de 15 dias' } as Selection);
  fireEvent.click(screen.getByText(item.content));
  selection.mockRestore();
  expect(router.state.location.pathname).toBe('/app/publications');

  fireEvent.click(screen.getByText(item.content));
  await waitFor(() => expect(router.state.location.pathname).toBe('/app/publications/p1'));
  expect(router.state.location.search).toBe('?status=RECEIVED&q=intima%C3%A7%C3%A3o');
  expect(router.state.location.state).toEqual({ fromList: true });
  expect(await screen.findByRole('heading', { name: 'Página da publicação' })).toBeTruthy();
});

it('os botões da IA levam à página: "Analisar com IA" pede a análise ao chegar, só daquela publicação; "Ver análise da IA" só abre', async () => {
  const router = renderList([item, analyzed]);
  const first = await rowOf(item.content);
  expect(within(first).queryByRole('button', { name: 'Ver análise da IA' })).toBeNull();
  fireEvent.click(within(await rowOf(analyzed.content)).getByRole('button', { name: 'Ver análise da IA' }));
  await waitFor(() => expect(router.state.location.pathname).toBe('/app/publications/p2'));
  expect(router.state.location.state).toEqual({ fromList: true });

  await act(() => router.navigate(-1));
  fireEvent.click(within(await rowOf(item.content)).getByRole('button', { name: 'Analisar com IA' }));
  await waitFor(() => expect(router.state.location.pathname).toBe('/app/publications/p1'));
  expect(router.state.location.state).toEqual({ fromList: true, runAi: 'p1' });
});
