import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import ActivityOverlayHost from './ActivityOverlay';
import { deadlineRun, runPath, startDeadlineRun, type DeadlineRun } from './deadlineRun';

vi.mock('@/modules/alerts/live', () => ({ useLiveEvents: () => undefined }));
vi.mock('@/app/quickAdd', () => ({ useQuickAdd: () => vi.fn() }));
vi.mock('@/lib/auth', () => ({
  useMe: () => ({ user: { id: 'u1', name: 'Usuária' } }),
  usePerms: () => ({ readOnly: false, can: () => true, canCreateActivity: () => true, feature: () => true }),
}));

const clients: QueryClient[] = [];
beforeEach(() => deadlineRun.set(null));
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  deadlineRun.set(null);
  vi.restoreAllMocks();
});

function Where() {
  const loc = useLocation();
  return <output data-testid="where">{loc.pathname + loc.search}</output>;
}
const where = () => screen.getByTestId('where').textContent;
const runBar = () => screen.findByRole('toolbar', { name: 'Modo prazo: Atrasados' });

const detail = (id: string, title: string) => ({
  id,
  type: 'DEADLINE',
  title,
  status: 'OPEN',
  priority: 0,
  participantIds: [],
  responsibleId: 'u1',
  responsibleTeamId: null,
  createdById: 'u1',
  matter: null,
  consultation: null,
  dueDate: '2026-12-10',
  startAt: null,
  endAt: null,
  allDay: true,
  overdue: true,
  description: '',
  attachments: [],
  version: 1,
  recurrenceRule: null,
  recurrenceParentId: null,
  permissions: { canEdit: true, canDelete: true, canComplete: true },
});

const RUN: DeadlineRun = {
  label: 'Atrasados',
  returnTo: '/app/workspace',
  index: 0,
  items: [
    { id: 'a1', type: 'DEADLINE', title: 'Contestação', matterId: 'm1', consultationId: null },
    { id: 'a2', type: 'DEADLINE', title: 'Réplica', matterId: null, consultationId: null },
  ],
};

function renderAt(path: string) {
  vi.spyOn(api, 'get').mockImplementation((async (url: string) => {
    if (url === '/activities/a1') return detail('a1', 'Contestação');
    if (url === '/activities/a2') return detail('a2', 'Réplica');
    if (url.startsWith('/lookups/') || url.includes('/notes')) return [];
    return { items: [], total: 0, nextCursor: null };
  }) as typeof api.get);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <MemoryRouter initialEntries={[path]}>
          <ActivityOverlayHost />
          <Where />
        </MemoryRouter>
      </FeedbackProvider>
    </QueryClientProvider>,
  );
}

it('monta o caminho com a ficha do processo atrás e, sem vínculo, a página de onde a fila começou', () => {
  expect(runPath(RUN, 0)).toBe('/app/matters/m1?activity=a1');
  expect(runPath(RUN, 1)).toBe('/app/workspace?activity=a2');
  expect(runPath({ ...RUN, items: [{ ...RUN.items[1], consultationId: 'c9' }] }, 0)).toBe(
    '/app/consultations/c9?activity=a2',
  );
});

it('busca a fila dos cartões e começa pela primeira; sem atividades, não começa', async () => {
  const get = vi
    .spyOn(api, 'get')
    .mockResolvedValueOnce({ items: RUN.items, total: 2 } as never)
    .mockResolvedValueOnce({ items: [], total: 0 } as never);
  const run = await startDeadlineRun('overdue', '/app/workspace');
  expect(get).toHaveBeenCalledWith('/workspace/run', { scope: 'overdue' });
  expect(run?.label).toBe('Atrasados');
  expect(deadlineRun.get()?.items.map((item) => item.id)).toEqual(['a1', 'a2']);
  deadlineRun.set(null);
  expect(await startDeadlineRun('today', '/app/workspace')).toBeNull();
  expect(deadlineRun.get()).toBeNull();
});

it('percorre a fila: próxima, anterior, concluir avança e a última encerra o modo', async () => {
  deadlineRun.set(RUN);
  const post = vi.spyOn(api, 'post').mockResolvedValue({} as never);
  renderAt('/app/matters/m1?activity=a1');
  const bar = await screen.findByRole('toolbar', { name: 'Modo prazo: Atrasados' });
  expect(bar.textContent).toContain('Prazo 1 de 2');
  expect(screen.getByRole('button', { name: 'Anterior' })).toHaveProperty('disabled', true);

  fireEvent.click(screen.getByRole('button', { name: 'Próxima' }));
  await waitFor(() => expect(where()).toBe('/app/workspace?activity=a2'));
  expect((await screen.findByRole('toolbar', { name: 'Modo prazo: Atrasados' })).textContent).toContain(
    'Prazo 2 de 2',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Anterior' }));
  await waitFor(() => expect(where()).toBe('/app/matters/m1?activity=a1'));

  // Concluir (sem o diálogo de resultado nos testes) grava e avança.
  await screen.findByText('Contestação', { selector: '.activity-title' });
  fireEvent.click(within(await runBar()).getByRole('button', { name: 'Concluir' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/activities/a1/complete', {}));
  await waitFor(() => expect(where()).toBe('/app/workspace?activity=a2'));
  await screen.findByText('Réplica', { selector: '.activity-title' });
  // O Concluir do rodapé do painel também avança durante o modo prazo.
  fireEvent.click(
    within(screen.getByRole('toolbar', { name: 'Ações da atividade' })).getByRole('button', {
      name: 'Concluir',
    }),
  );
  await waitFor(() => expect(post).toHaveBeenCalledWith('/activities/a2/complete', {}));
  await waitFor(() => expect(where()).toBe('/app/workspace'));
  expect(deadlineRun.get()).toBeNull();
});

it('o X sai do modo e volta para onde a fila começou', async () => {
  deadlineRun.set(RUN);
  renderAt('/app/matters/m1?activity=a1');
  await screen.findByRole('toolbar', { name: 'Modo prazo: Atrasados' });
  fireEvent.click(screen.getByRole('button', { name: 'Sair do modo prazo' }));
  await waitFor(() => expect(where()).toBe('/app/workspace'));
  expect(deadlineRun.get()).toBeNull();
});

it('fora do modo prazo, o painel da atividade não mostra a barra', async () => {
  renderAt('/app/matters/m1?activity=a1');
  await screen.findByText('Contestação', { selector: '.activity-title' });
  expect(screen.queryByRole('toolbar', { name: /Modo prazo/ })).toBeNull();
});
