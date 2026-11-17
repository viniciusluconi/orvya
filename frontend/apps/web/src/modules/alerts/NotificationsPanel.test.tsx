import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useRef, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import type { MovementHearingSuggestion } from '@orvya/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { NotificationsPanel, type NotificationsTab } from './NotificationsPanel';
import type { AlertRow } from './types';

vi.mock('@/app/quickAdd', () => ({ useQuickAdd: () => vi.fn() }));
vi.mock('@/lib/auth', () => ({
  usePerms: () => ({ readOnly: false }),
  useMe: () => ({ user: { id: 'u1' }, tenant: { id: 't1' }, membership: { canAccessFinancial: true } }),
}));

const suggestion = {
  event: 'SCHEDULED', action: 'CREATE', title: 'Audiência de conciliação', movementId: 'mv1', date: '2026-12-18', time: '14:30', previousDate: null,
  modality: 'VIRTUAL', location: null, courthouse: null, courtRoom: null, meetingUrl: null, activities: [], canApply: true, rule: 'SCHEDULED/AGENDADA_PARA', confidence: 0.9,
} as MovementHearingSuggestion;
// Relógio parado em 17/11/2026, 12h de Brasília: a primeira notificação chegou há 5 minutos (Hoje); as demais são de
// 13/11/2026 (Anteriores).
const NOW = '2026-11-17T15:00:00Z';
const recent = '2026-11-17T14:55:00Z';
const alert = (over: Partial<AlertRow> = {}): AlertRow => ({
  id: 'a1', category: 'MOVEMENT', title: 'Novo andamento no processo', body: 'Audiência designada para 18/12/2026.', important: false,
  link: '/app/matters/m1', readAt: null, createdAt: '2026-11-13T12:00:00Z', matter: { id: 'm1', title: 'Silva x Banco', cnjNumber: null },
  contextLabel: 'Silva x Banco', ...over,
});

const clients: QueryClient[] = [];
let lists: Record<string, AlertRow[]>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
  lists = {
    unread: [alert({ createdAt: recent, hearingSuggestions: [suggestion] }), alert({ id: 'a2', category: 'PUBLICATION', title: 'Nova publicação', body: null, link: null, matter: null, contextLabel: null })],
    important: [alert({ id: 'a3', important: true, title: 'Prazo importante' }), alert({ id: 'a4', important: true, title: 'Andamento já visto', readAt: '2026-11-13T13:00:00Z' })],
  };
  vi.spyOn(api, 'get').mockImplementation(async (path: string, query?: Record<string, unknown>) => {
    if (path === '/alerts/counts') return { unread: 2, important: 1, byCategory: {} } as never;
    const items = query?.important ? lists.important : lists.unread;
    return { items, nextCursor: null, total: items.length } as never;
  });
  vi.spyOn(api, 'post').mockResolvedValue({} as never);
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

function Host({ onHearing }: { onHearing: (a: AlertRow, s: MovementHearingSuggestion) => void }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<NotificationsTab>('UNREAD');
  const bell = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={bell} type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)}>Sino</button>
      <button type="button">Fora</button>
      <NotificationsPanel open={open} onClose={(opts) => { setOpen(false); if (opts?.restoreFocus) bell.current?.focus(); }} tab={tab} onTab={setTab} anchor={bell} onHearingSuggestion={(a, s) => { setOpen(false); onHearing(a, s); }} />
      <Where />
    </>
  );
}

function renderPanel() {
  const onHearing = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}><FeedbackProvider><MemoryRouter initialEntries={['/app/workspace']}>
      <Routes><Route path="*" element={<Host onHearing={onHearing} />} /></Routes>
    </MemoryRouter></FeedbackProvider></QueryClientProvider>,
  );
  return { onHearing, openPanel: async () => { fireEvent.click(screen.getByRole('button', { name: 'Sino' })); return screen.findByRole('dialog', { name: 'Notificações' }); } };
}

describe('painel de notificações do sino', () => {
  it('abre sem título, só com as abas Importantes e Não lidas e as contagens', async () => {
    const { openPanel } = renderPanel();
    const panel = within(await openPanel());
    expect(panel.queryByRole('heading')).toBeNull();
    expect(panel.getAllByRole('tab').map((t) => t.textContent?.replace(/\d+/g, '').trim())).toEqual(['Importantes', 'Não lidas']);
    expect(panel.getByRole('tab', { name: /Não lidas/ }).getAttribute('aria-selected')).toBe('true');
    expect(await panel.findByText('Novo andamento no processo')).toBeTruthy();
    expect(panel.getByText('Nova publicação')).toBeTruthy();
    fireEvent.click(panel.getByRole('tab', { name: /Importantes/ }));
    expect(await panel.findByText('Prazo importante')).toBeTruthy();
    expect(panel.getByText('Andamento já visto')).toBeTruthy();
    expect(api.get).not.toHaveBeenCalledWith('/alerts', expect.objectContaining({ read: true }), expect.anything());
  });

  it('agrupa por data, com a hora curta ao lado do título e a data completa na dica', async () => {
    const { openPanel } = renderPanel();
    const panel = within(await openPanel());
    const today = await panel.findByRole('list', { name: 'Notificações de hoje' });
    expect(within(today).getByText('Novo andamento no processo')).toBeTruthy();
    expect(within(today).getByText('5 min')).toBeTruthy();
    const older = panel.getByRole('list', { name: 'Notificações anteriores' });
    expect(within(older).getByText('Nova publicação')).toBeTruthy();
    expect(within(older).getByText('13/11').getAttribute('datetime')).toBe('2026-11-13T12:00:00Z');
    expect(panel.getByText('Hoje')).toBeTruthy();
    expect(panel.getByText('Anteriores')).toBeTruthy();
  });

  it('a bolinha alterna entre lida e não lida, e a notificação fica no lugar até fechar o painel', async () => {
    vi.mocked(api.post).mockImplementation(async (path: string) => {
      if (path === '/alerts/a2/read') lists.unread = lists.unread.filter((a) => a.id !== 'a2');
      return {} as never;
    });
    const { openPanel } = renderPanel();
    const panel = within(await openPanel());
    const item = (await panel.findByText('Nova publicação')).closest('li')!;
    fireEvent.click(within(item).getByRole('button', { name: 'Marcar como lida' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/alerts/a2/read', { createdAt: '2026-11-13T12:00:00Z' }));
    // A lista do servidor já veio sem ela, mas a notificação continua no painel, agora como lida.
    await waitFor(() => expect(clients[0].getQueryData<{ pages: { items: AlertRow[] }[] }>(['alerts', 'panel', 'UNREAD'])?.pages[0].items.map((a) => a.id)).toEqual(['a1']));
    expect(item.isConnected).toBe(true);
    expect(within(item).getByRole('button', { name: 'Marcar como não lida' })).toBeTruthy();
    expect(item.hasAttribute('data-unread')).toBe(false);
    fireEvent.click(within(item).getByRole('button', { name: 'Marcar como não lida' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/alerts/a2/unread', { createdAt: '2026-11-13T12:00:00Z' }));
    fireEvent.click(within(item).getByRole('button', { name: 'Marcar como lida' }));
    await waitFor(() => expect(within(item).getByRole('button', { name: 'Marcar como não lida' })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Sino' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Notificações' })).toBeNull());
    const reopened = within(await openPanel());
    await reopened.findByText('Novo andamento no processo');
    await waitFor(() => expect(reopened.queryByText('Nova publicação')).toBeNull());
  });

  it('mostra as sugestões de audiência e abre a ação fora do painel, que fecha antes', async () => {
    const { openPanel, onHearing } = renderPanel();
    const panel = within(await openPanel());
    fireEvent.click(await panel.findByRole('button', { name: 'Sugestão: Criar audiência · 18/12/2026 · 14:30 · Virtual' }));
    expect(onHearing).toHaveBeenCalledWith(expect.objectContaining({ id: 'a1' }), suggestion);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Notificações' })).toBeNull());
  });

  it('abrir uma notificação marca como lida, leva ao vínculo e fecha o painel', async () => {
    const { openPanel } = renderPanel();
    const panel = within(await openPanel());
    fireEvent.click(await panel.findByText('Novo andamento no processo'));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/alerts/a1/read', { createdAt: recent }));
    expect(screen.getByTestId('where').textContent).toBe('/app/matters/m1');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Notificações' })).toBeNull());
  });

  it('marca todas como lidas na aba aberta, marca uma como importante e leva à página completa', async () => {
    const { openPanel } = renderPanel();
    const panel = within(await openPanel());
    await panel.findByText('Novo andamento no processo');
    fireEvent.click(panel.getByRole('button', { name: 'Marcar todas como lidas' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/alerts/read-all', {}));
    fireEvent.click(panel.getAllByRole('button', { name: 'Marcar como importante' })[0]);
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/alerts/a1/important', { important: true }));
    fireEvent.click(panel.getByRole('tab', { name: /Importantes/ }));
    await panel.findByText('Prazo importante');
    await waitFor(() => expect((panel.getByRole('button', { name: 'Marcar todas como lidas' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(panel.getByRole('button', { name: 'Marcar todas como lidas' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/alerts/read-all', { important: true }));
    fireEvent.click(panel.getByRole('button', { name: 'Ver todas as notificações' }));
    expect(screen.getByTestId('where').textContent).toBe('/app/alerts');
  });

  it('fecha com Esc (o foco volta ao sino), com o clique fora e pelo próprio sino', async () => {
    const { openPanel } = renderPanel();
    await openPanel();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Notificações' })).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Sino' }));
    await openPanel();
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Fora' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Notificações' })).toBeNull());
    await openPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Sino' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Notificações' })).toBeNull());
  });

  it('mostra o vazio de cada aba', async () => {
    lists.unread = [];
    const { openPanel } = renderPanel();
    const panel = within(await openPanel());
    expect(await panel.findByText('Tudo em dia')).toBeTruthy();
    expect((panel.getByRole('button', { name: 'Marcar todas como lidas' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
