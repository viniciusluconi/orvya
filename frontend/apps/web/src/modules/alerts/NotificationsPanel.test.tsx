import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useRef, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import type { MovementHearingSuggestion } from '@orvya/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { NotificationsPanel } from './NotificationsPanel';
import type { AlertRow } from './types';

vi.mock('@/app/quickAdd', () => ({ useQuickAdd: () => vi.fn() }));
vi.mock('@/lib/auth', () => ({
  usePerms: () => ({ readOnly: false }),
  useMe: () => ({ user: { id: 'u1' }, tenant: { id: 't1' }, membership: { canAccessFinancial: true } }),
}));

const suggestion = {
  event: 'SCHEDULED',
  action: 'CREATE',
  title: 'Audiência de conciliação',
  movementId: 'mv1',
  date: '2026-12-18',
  time: '14:30',
  previousDate: null,
  modality: 'VIRTUAL',
  location: null,
  meetingUrl: null,
  activities: [],
  canApply: true,
  rule: 'SCHEDULED/AGENDADA_PARA',
  confidence: 0.9,
} as MovementHearingSuggestion;
// Relógio parado em 17/11/2026, 12h de Brasília: a primeira notificação chegou há 5 minutos; as demais, em 13/11/2026.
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
let rows: AlertRow[];
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
  rows = [
    alert({ createdAt: recent, hearingSuggestions: [suggestion] }),
    alert({
      id: 'a2',
      category: 'PUBLICATION',
      title: 'Nova publicação',
      body: 'Linha 1\nLinha 2',
      link: null,
      matter: null,
      contextLabel: null,
    }),
    alert({ id: 'a4', title: 'Andamento já visto', readAt: '2026-11-13T13:00:00Z' }),
  ];
  vi.spyOn(api, 'get').mockImplementation(async (path: string) => {
    if (path === '/alerts/counts')
      return { unread: rows.filter((a) => !a.readAt).length, important: 0, byCategory: {} } as never;
    return { items: rows, nextCursor: null, total: rows.length } as never;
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
  const bell = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={bell} type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        Sino
      </button>
      <button type="button">Fora</button>
      <NotificationsPanel
        open={open}
        onClose={(opts) => {
          setOpen(false);
          if (opts?.restoreFocus) bell.current?.focus();
        }}
        anchor={bell}
        onHearingSuggestion={(a, s) => {
          setOpen(false);
          onHearing(a, s);
        }}
      />
      <Where />
    </>
  );
}

function renderPanel() {
  const onHearing = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <MemoryRouter initialEntries={['/app/workspace']}>
          <Routes>
            <Route path="*" element={<Host onHearing={onHearing} />} />
          </Routes>
        </MemoryRouter>
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  return {
    onHearing,
    openPanel: async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sino' }));
      return screen.findByRole('dialog', { name: 'Notificações' });
    },
  };
}

describe('painel de notificações do sino (padrão do Efí)', () => {
  it('abre com o título, "Marcar todas como lidas" e todas as notificações, as não lidas em destaque', async () => {
    const { openPanel } = renderPanel();
    const panel = within(await openPanel());
    expect(panel.getByRole('heading', { name: 'Notificações' })).toBeTruthy();
    expect(panel.queryByRole('tab')).toBeNull();
    const unread = (await panel.findByText('Novo andamento no processo')).closest('li')!;
    const read = panel.getByText('Andamento já visto').closest('li')!;
    expect(unread.hasAttribute('data-unread')).toBe(true);
    expect(read.hasAttribute('data-unread')).toBe(false);
    expect(api.get).toHaveBeenCalledWith('/alerts', { limit: 20 }, expect.anything());
  });

  it('mostra o texto com as quebras, o tempo relativo e "Visualizar" só com vínculo', async () => {
    const { openPanel } = renderPanel();
    const panel = within(await openPanel());
    const first = (await panel.findByText('Novo andamento no processo')).closest('li')!;
    expect(within(first).getByText('Há 5 min')).toBeTruthy();
    expect(within(first).getByRole('button', { name: 'Visualizar' })).toBeTruthy();
    const publication = panel.getByText('Nova publicação').closest('li')!;
    expect(within(publication).getByText('Há 4 dias').getAttribute('datetime')).toBe('2026-11-13T12:00:00Z');
    expect(within(publication).getByText(/Linha 1/).className).toContain('whitespace-pre-line');
    expect(within(publication).queryByRole('button', { name: 'Visualizar' })).toBeNull();
  });

  it('o botão de leitura alterna entre lida e não lida, e a notificação fica no lugar até fechar o painel', async () => {
    const { openPanel } = renderPanel();
    const panel = within(await openPanel());
    const item = (await panel.findByText('Nova publicação')).closest('li')!;
    fireEvent.click(within(item).getByRole('button', { name: 'Marcar como lida: Nova publicação' }));
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/alerts/a2/read', { createdAt: '2026-11-13T12:00:00Z' }),
    );
    await waitFor(() => expect(item.hasAttribute('data-unread')).toBe(false));
    expect(item.isConnected).toBe(true);
    fireEvent.click(within(item).getByRole('button', { name: 'Marcar como não lida: Nova publicação' }));
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/alerts/a2/unread', { createdAt: '2026-11-13T12:00:00Z' }),
    );
  });

  it('mostra as sugestões de audiência e abre a ação fora do painel, que fecha antes', async () => {
    const { openPanel, onHearing } = renderPanel();
    const panel = within(await openPanel());
    fireEvent.click(
      await panel.findByRole('button', { name: 'Sugestão: Criar audiência · 18/12/2026 · 14:30 · Virtual' }),
    );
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

  it('marca todas como lidas e leva à página completa', async () => {
    const { openPanel } = renderPanel();
    const panel = within(await openPanel());
    await panel.findByText('Novo andamento no processo');
    fireEvent.click(panel.getByRole('button', { name: 'Marcar todas como lidas' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/alerts/read-all', {}));
    fireEvent.click(panel.getByRole('button', { name: 'Ver todas' }));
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

  it('mostra o vazio e desliga "Marcar todas como lidas"', async () => {
    rows = [];
    const { openPanel } = renderPanel();
    const panel = within(await openPanel());
    expect(await panel.findByText('Tudo em dia')).toBeTruthy();
    await waitFor(() =>
      expect(
        (panel.getByRole('button', { name: 'Marcar todas como lidas' }) as HTMLButtonElement).disabled,
      ).toBe(true),
    );
  });
});

it('preserva as notificações ao falhar a próxima página e repete só essa página pelo botão', async () => {
  let fail = true;
  const nextPage = vi.fn(() => {
    if (fail) throw new Error('Sem conexão');
    return { items: [alert({ id: 'b1', title: 'Notificação antiga' })], nextCursor: null, total: 4 };
  });
  vi.mocked(api.get).mockImplementation(async (path, params) => {
    if (path === '/alerts/counts') return { unread: 0, important: 0, byCategory: {} } as never;
    return (params?.cursor === 'p2' ? nextPage() : { items: rows, nextCursor: 'p2', total: 4 }) as never;
  });
  const { openPanel } = renderPanel();
  const panel = within(await openPanel());
  const retry = await panel.findByRole('button', { name: 'Tentar novamente' });
  const item = panel.getByText('Novo andamento no processo');
  fireEvent.scroll(item.closest('ul')!.parentElement!);
  expect(nextPage).toHaveBeenCalledTimes(1);
  fail = false;
  fireEvent.click(retry);
  expect(await panel.findByText('Notificação antiga')).toBeTruthy();
  expect(item.isConnected).toBe(true);
  expect(nextPage).toHaveBeenCalledTimes(2);
});

it('carrega a página seguinte só quando a rolagem chega ao fim da lista, sem botão "Mostrar mais"', async () => {
  vi.mocked(api.get).mockImplementation(async (path: string, params?: unknown) => {
    if (path === '/alerts/counts') return { unread: 0, important: 0, byCategory: {} } as never;
    const cursor = (params as { cursor?: string } | undefined)?.cursor;
    return (
      cursor === 'p2'
        ? {
            items: [alert({ id: 'b1', title: 'Notificação antiga', readAt: '2026-11-10T12:00:00Z' })],
            nextCursor: null,
            total: 4,
          }
        : { items: rows, nextCursor: 'p2', total: 4 }
    ) as never;
  });
  // A lista transborda o painel: 1.000 px de conteúdo em 400 px visíveis.
  const proto = HTMLElement.prototype;
  const original = {
    scrollHeight: Object.getOwnPropertyDescriptor(proto, 'scrollHeight'),
    clientHeight: Object.getOwnPropertyDescriptor(proto, 'clientHeight'),
  };
  Object.defineProperty(proto, 'scrollHeight', { configurable: true, get: () => 1000 });
  Object.defineProperty(proto, 'clientHeight', { configurable: true, get: () => 400 });
  try {
    const { openPanel } = renderPanel();
    const panel = within(await openPanel());
    await panel.findByText('Novo andamento no processo');
    expect(panel.queryByRole('button', { name: 'Mostrar mais' })).toBeNull();
    const scroller = panel.getByText('Novo andamento no processo').closest('ul')!.parentElement!;
    const nextPageCalls = () =>
      vi
        .mocked(api.get)
        .mock.calls.filter(
          ([path, params]) => path === '/alerts' && (params as { cursor?: string }).cursor === 'p2',
        );
    Object.defineProperty(scroller, 'scrollTop', { configurable: true, value: 300 });
    fireEvent.scroll(scroller);
    expect(nextPageCalls()).toHaveLength(0);
    Object.defineProperty(scroller, 'scrollTop', { configurable: true, value: 600 });
    fireEvent.scroll(scroller);
    expect(await panel.findByText('Notificação antiga')).toBeTruthy();
    expect(nextPageCalls()).toHaveLength(1);
  } finally {
    for (const [key, descriptor] of Object.entries(original)) {
      if (descriptor) Object.defineProperty(proto, key, descriptor);
      else delete (proto as unknown as Record<string, unknown>)[key];
    }
  }
});
