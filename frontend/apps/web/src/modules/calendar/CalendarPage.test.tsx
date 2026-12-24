import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import CalendarPage from './CalendarPage';

vi.mock('@/lib/auth', () => ({
  useMe: () => ({ user: { id: 'owner' }, preferences: null }),
  usePerms: () => ({ can: () => false, canCreateActivity: () => false, readOnly: false, member: null }),
}));
vi.mock('@/app/quickAdd', () => ({ useQuickAdd: () => vi.fn() }));
vi.mock('@/modules/activities/ActivityList', () => ({ ActivityList: () => <p>Lista de compromissos</p> }));
const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

function open(
  query: string,
  status = 'OPEN',
  count = 1,
  activityAt?: (index: number) => Record<string, unknown>,
) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  vi.spyOn(api, 'get').mockImplementation((async (path: string) =>
    path === '/activities'
      ? {
          items: Array.from({ length: count }, (_, i) => ({
            id: `activity-${i}`,
            title: count === 1 ? 'Tarefa de teste' : `Tarefa ${i + 1}`,
            type: 'TASK',
            status,
            dueDate: '2026-11-03',
            startAt: null,
            endAt: null,
            allDay: true,
            participantIds: [],
            responsibleId: 'owner',
            createdById: 'owner',
            ...activityAt?.(i),
          })),
          total: count,
        }
      : []) as typeof api.get);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[`/app/calendar?${query}`]}>
        <FeedbackProvider>
          <CalendarPage />
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

it.each([
  ['view=list&date=2026-11-02&from=2026-11-02&to=2026-11-02', '2026-11-02', '2026-11-02', 'OPEN'],
  ['view=list&date=2026-11-03&from=2026-11-03&to=2026-11-09', '2026-11-03', '2026-11-09', 'OPEN'],
  ['view=list&status=OVERDUE', undefined, undefined, 'OVERDUE'],
])('abre o atalho em lista e preserva seu período ou situação: %s', async (query, from, to, status) => {
  open(query);
  await screen.findByText('Lista de compromissos');
  expect(screen.getByRole('button', { name: 'Lista', pressed: true })).toBeTruthy();
  expect(api.get).toHaveBeenCalledWith('/activities', expect.objectContaining({ from, to, status }), {
    signal: expect.any(AbortSignal),
  });
});

it('libera o período do atalho quando o usuário muda a visão da agenda', async () => {
  open('view=list&date=2026-11-03&from=2026-11-03&to=2026-11-09');
  await screen.findByText('Lista de compromissos');
  fireEvent.click(screen.getByRole('button', { name: 'Semana' }));
  expect(screen.getByRole('button', { name: 'Semana', pressed: true })).toBeTruthy();
  await waitFor(() =>
    expect(api.get).toHaveBeenCalledWith(
      '/activities',
      expect.objectContaining({ from: '2026-11-01', to: '2026-11-07' }),
      { signal: expect.any(AbortSignal) },
    ),
  );
});

it.each(['week', 'month'])(
  'informa a situação da atividade concluída na grade (%s), não só pelo risco',
  async (view) => {
    open(`view=${view}&date=2026-11-03`, 'DONE');
    expect(await screen.findByRole('button', { name: /Tarefa de teste \(Concluída\)/ })).toBeTruthy();
  },
);

// O mês mostra três atividades por dia (desde 29/11/2026; antes, quatro); a linha do dia todo da semana, quatro.
it.each(['month', 'week'].flatMap((view) => [3, 4, 5, 7].map((count) => [view, count] as const)))(
  'limita o dia e abre as restantes na lista (%s, %i)',
  async (view, count) => {
    const max = view === 'month' ? 3 : 4;
    const filters = JSON.stringify({
      people: ['owner'],
      roles: ['RESPONSIBLE'],
      types: ['TASK'],
      status: 'OPEN',
    });
    open(
      `view=${view}&date=2026-11-03&calendar.page=3&filters=${encodeURIComponent(filters)}`,
      'OPEN',
      count,
    );
    await screen.findByRole('button', { name: 'Tarefa 1' });
    expect(screen.getAllByRole('button', { name: /^Tarefa \d+$/ })).toHaveLength(Math.min(count, max));
    expect(screen.queryByRole('button', { name: `Tarefa ${max + 1}` })).toBeNull();
    if (count <= max) {
      expect(screen.queryByRole('link', { name: /Ver mais/ })).toBeNull();
      return;
    }
    const link = screen.getByRole('link', { name: /Ver mais/ });
    expect(link.textContent).toBe(`+ ${count - max} ${count === max + 1 ? 'atividade' : 'atividades'}`);
    const target = new URL(link.getAttribute('href')!, 'http://localhost');
    expect(target.searchParams.get('filters')).toBe(filters);
    expect(target.searchParams.has('calendar.page')).toBe(false);
    fireEvent.click(link);
    await screen.findByText('Lista de compromissos');
    expect(screen.getByRole('button', { name: 'Lista', pressed: true })).toBeTruthy();
    expect(api.get).toHaveBeenCalledWith(
      '/activities',
      expect.objectContaining({
        from: '2026-11-03',
        to: '2026-11-03',
        people: 'owner',
        types: 'TASK',
        roles: 'RESPONSIBLE',
      }),
      { signal: expect.any(AbortSignal) },
    );
  },
);

it.each([4, 5, 7])(
  'limita quatro atividades por hora, preservando a próxima faixa semanal (%i)',
  async (count) => {
    const filters = JSON.stringify({
      people: ['owner'],
      roles: ['RESPONSIBLE'],
      types: ['EVENT'],
      status: 'OPEN',
    });
    open(
      `view=week&date=2026-11-03&calendar.page=3&filters=${encodeURIComponent(filters)}`,
      'OPEN',
      count + 1,
      (i) => ({
        type: 'EVENT',
        allDay: false,
        startAt: `2026-11-03T${i < count ? '17' : '18'}:00:00Z`,
        endAt: `2026-11-03T${i < count ? '18' : '19'}:00:00Z`,
      }),
    );
    await screen.findByRole('button', { name: /^\d{2}:\d{2} Tarefa 1$/ });
    expect(screen.getAllByRole('button', { name: /^\d{2}:\d{2} Tarefa \d+$/ })).toHaveLength(5);
    expect(
      screen.getByRole('button', { name: new RegExp(`^\\d{2}:\\d{2} Tarefa ${count + 1}$`) }),
    ).toBeTruthy();
    if (count === 4) {
      expect(screen.queryByRole('link', { name: /Ver mais/ })).toBeNull();
      return;
    }
    expect(screen.queryByRole('button', { name: /^\d{2}:\d{2} Tarefa 5$/ })).toBeNull();
    const link = screen.getByRole('link', { name: /Ver mais.*às 14:00/ });
    expect(link.textContent?.trim()).toBe(`+ ${count - 4} ${count === 5 ? 'atividade' : 'atividades'}`);
    const target = new URL(link.getAttribute('href')!, 'http://localhost');
    expect(target.searchParams.get('filters')).toBe(filters);
    expect(target.searchParams.has('calendar.page')).toBe(false);
    fireEvent.click(link);
    await screen.findByText('Lista de compromissos');
    expect(api.get).toHaveBeenCalledWith(
      '/activities',
      expect.objectContaining({
        from: '2026-11-03',
        to: '2026-11-03',
        people: 'owner',
        types: 'EVENT',
        roles: 'RESPONSIBLE',
      }),
      { signal: expect.any(AbortSignal) },
    );
  },
);

it('filtra as atrasadas pelo painel, em lista e sem período, e volta ao tirar o selo', async () => {
  open('view=week&date=2026-11-03');
  fireEvent.click(await screen.findByRole('button', { name: 'Filtrar' }));
  fireEvent.click(await screen.findByRole('radio', { name: 'Atrasadas' }));
  fireEvent.click(screen.getByRole('button', { name: 'Aplicar' }));
  await waitFor(() =>
    expect(api.get).toHaveBeenCalledWith(
      '/activities',
      expect.objectContaining({ status: 'OVERDUE', from: undefined, to: undefined }),
      { signal: expect.any(AbortSignal) },
    ),
  );
  expect(screen.getByRole('button', { name: 'Lista', pressed: true })).toBeTruthy();
  expect(screen.getByText('Situação: Atrasadas')).toBeTruthy();
  expect(screen.queryByText('Situação: A concluir')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /Situação: Atrasadas/ }));
  expect(await screen.findByText('Situação: A concluir')).toBeTruthy();
});
