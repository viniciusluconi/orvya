import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import AlertsPage from './AlertsPage';
import type { AlertRow } from './types';

vi.mock('./live', () => ({ useLiveEvents: () => undefined }));
vi.mock('@/app/quickAdd', () => ({ useQuickAdd: () => vi.fn() }));
vi.mock('@/lib/auth', () => ({
  usePerms: () => ({ readOnly: false }),
  useMe: () => ({ user: { id: 'u1' }, tenant: { id: 't1' }, membership: { canAccessFinancial: true } }),
}));

// Relógio parado em 17/11/2026, 12h de Brasília: a primeira notificação chegou há 5 minutos (Hoje); as demais são de
// 13/11/2026 (Anteriores).
const NOW = '2026-11-17T15:00:00Z';
const recent = '2026-11-17T14:55:00Z';
const alert = (over: Partial<AlertRow> = {}): AlertRow => ({
  id: 'a1',
  category: 'MOVEMENT',
  title: 'Novo andamento no processo',
  body: 'Audiência designada para 18/12/2026.',
  important: false,
  link: '/app/matters/m1',
  readAt: null,
  createdAt: '2026-11-13T12:00:00Z',
  matter: { id: 'm1', title: 'Silva x Banco', cnjNumber: null },
  contextLabel: 'Silva x Banco',
  ...over,
});

const clients: QueryClient[] = [];
let alerts: AlertRow[];
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
  alerts = [
    alert({ createdAt: recent }),
    alert({
      id: 'a2',
      category: 'PUBLICATION',
      title: 'Nova publicação',
      body: null,
      link: null,
      matter: null,
      contextLabel: null,
    }),
    alert({ id: 'a3', title: 'Andamento já visto', important: true, readAt: '2026-11-13T13:00:00Z' }),
  ];
  // Servidor simulado: filtra como a API e guarda as marcações de lida.
  vi.spyOn(api, 'get').mockImplementation(async (path: string, query?: Record<string, unknown>) => {
    if (path === '/alerts/counts')
      return { unread: 2, important: 0, byCategory: { MOVEMENT: 1, PUBLICATION: 1 } } as never;
    const items = alerts.filter(
      (a) =>
        (!query?.unread || !a.readAt) &&
        (!query?.read || !!a.readAt) &&
        (!query?.important || a.important) &&
        (!query?.category || a.category === query.category),
    );
    return { items, nextCursor: null, total: items.length } as never;
  });
  vi.spyOn(api, 'post').mockImplementation(async (path: string) => {
    const [, , id, action] = path.split('/');
    if (action === 'read' || action === 'unread')
      alerts = alerts.map((a) => (a.id === id ? { ...a, readAt: action === 'read' ? NOW : null } : a));
    return {} as never;
  });
  vi.spyOn(api, 'patch').mockResolvedValue({} as never);
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function Where() {
  return <span data-testid="where">{useLocation().pathname}</span>;
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <MemoryRouter initialEntries={['/app/alerts']}>
          <Routes>
            <Route
              path="*"
              element={
                <>
                  <AlertsPage />
                  <Where />
                </>
              }
            />
          </Routes>
        </MemoryRouter>
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  return client;
}

/** Ids da lista que o servidor devolveu por último (a aba e o filtro abertos). */
const listed = (client: QueryClient) =>
  client
    .getQueriesData<{ items: AlertRow[] }>({ queryKey: ['alerts', 'list'] })
    .flatMap(([, data]) => data?.items.map((a) => a.id) ?? []);

describe('página de notificações', () => {
  it('mostra a lista do painel do sino: grupos por data e hora curta ao lado do título, com a data completa', async () => {
    renderPage();
    const today = await screen.findByRole('list', { name: 'Notificações de hoje' });
    expect(within(today).getByText('Novo andamento no processo')).toBeTruthy();
    expect(within(today).getByText('5 min')).toBeTruthy();
    expect(within(today).getByRole('button', { name: 'Marcar como lida' })).toBeTruthy();
    expect(within(today).getByRole('button', { name: 'Marcar como importante' })).toBeTruthy();
    const older = screen.getByRole('list', { name: 'Notificações anteriores' });
    expect(within(older).getByText('Nova publicação')).toBeTruthy();
    expect(within(older).getByText('13/11').getAttribute('datetime')).toBe('2026-11-13T12:00:00Z');
    expect(screen.getByText('Hoje')).toBeTruthy();
    expect(screen.getByText('Anteriores')).toBeTruthy();
  });

  it('a bolinha alterna entre lida e não lida, e a notificação fica no lugar até trocar de filtro', async () => {
    const client = renderPage();
    const item = (await screen.findByText('Nova publicação')).closest('li')!;
    fireEvent.click(within(item).getByRole('button', { name: 'Marcar como lida' }));
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/alerts/a2/read', { createdAt: '2026-11-13T12:00:00Z' }),
    );
    // A lista do servidor já veio sem ela, mas a notificação continua na página, agora como lida.
    await waitFor(() => expect(listed(client)).toEqual(['a1']));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(item.isConnected).toBe(true);
    expect(item.hasAttribute('data-unread')).toBe(false);
    expect(within(item).getByRole('button', { name: 'Marcar como não lida' })).toBeTruthy();
    expect(api.post).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Lidas' }));
    const read = await screen.findByRole('list', { name: 'Notificações anteriores' });
    await within(read).findByText('Andamento já visto');
    expect(within(read).getByText('Nova publicação')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Não lidas' }));
    await screen.findByText('Novo andamento no processo');
    await waitFor(() => expect(screen.queryByText('Nova publicação')).toBeNull());
  });

  it('marca como importante e abre a notificação, marcando como lida e levando ao vínculo', async () => {
    renderPage();
    const item = (await screen.findByText('Novo andamento no processo')).closest('li')!;
    fireEvent.click(within(item).getByRole('button', { name: 'Marcar como importante' }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/alerts/a1/important', { important: true }));
    expect(within(item).getByRole('button', { name: 'Remover dos importantes' })).toBeTruthy();
    fireEvent.click(within(item).getByText('Novo andamento no processo'));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/alerts/a1/read', { createdAt: recent }));
    expect(screen.getByTestId('where').textContent).toBe('/app/matters/m1');
  });

  it('seleciona a notificação pela caixa antes do ícone para as ações em lote', async () => {
    renderPage();
    const item = (await screen.findByText('Nova publicação')).closest('li')!;
    fireEvent.click(within(item).getByRole('checkbox', { name: 'Selecionar Nova publicação' }));
    expect(await screen.findByText('1 selecionado')).toBeTruthy();
    expect(item.hasAttribute('data-selected')).toBe(true);
  });

  it('marca todas como lidas só na aba aberta', async () => {
    renderPage();
    await screen.findByText('Novo andamento no processo');
    fireEvent.click(screen.getByRole('tab', { name: /Publicações/ }));
    await screen.findByText('Nova publicação');
    await waitFor(() => expect(screen.queryByText('Novo andamento no processo')).toBeNull());
    await waitFor(() =>
      expect(
        (screen.getByRole('button', { name: 'Marcar todas como lidas' }) as HTMLButtonElement).disabled,
      ).toBe(false),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Marcar todas como lidas' }));
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/alerts/read-all', { category: 'PUBLICATION' }),
    );
  });
});
