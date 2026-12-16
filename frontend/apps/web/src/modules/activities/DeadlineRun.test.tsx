import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
    if (url === '/activities/a9') return detail('a9', 'Avulsa');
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

it('no modo prazo, o cabeçalho mostra a posição e as setas, e Concluir do rodapé avança até o fim', async () => {
  deadlineRun.set(RUN);
  const post = vi.spyOn(api, 'post').mockResolvedValue({} as never);
  renderAt('/app/matters/m1?activity=a1');
  expect(await screen.findByText('Prazo 1 de 2 · Atrasados')).toBeTruthy();
  // Sem faixa nem botões repetidos: o painel continua com um só Concluir.
  expect(screen.queryByRole('toolbar', { name: /Modo prazo/ })).toBeNull();
  await screen.findByText('Contestação', { selector: '.activity-title' });
  expect(screen.getAllByRole('button', { name: 'Concluir' })).toHaveLength(1);
  expect(screen.getByRole('button', { name: 'Anterior' })).toHaveProperty('disabled', true);

  fireEvent.click(screen.getByRole('button', { name: 'Próxima' }));
  await waitFor(() => expect(where()).toBe('/app/workspace?activity=a2'));
  expect(await screen.findByText('Prazo 2 de 2 · Atrasados')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Anterior' }));
  await waitFor(() => expect(where()).toBe('/app/matters/m1?activity=a1'));

  // Concluir (sem o diálogo de resultado nos testes) grava e avança.
  await screen.findByText('Contestação', { selector: '.activity-title' });
  fireEvent.click(screen.getByRole('button', { name: 'Concluir' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/activities/a1/complete', {}));
  await waitFor(() => expect(where()).toBe('/app/workspace?activity=a2'));
  await screen.findByText('Réplica', { selector: '.activity-title' });
  fireEvent.click(screen.getByRole('button', { name: 'Concluir' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/activities/a2/complete', {}));
  await waitFor(() => expect(where()).toBe('/app/workspace'));
  expect(deadlineRun.get()).toBeNull();
});

it('reagendar pela data do painel é o Reprogramar: grava e passa à próxima', async () => {
  deadlineRun.set(RUN);
  const post = vi.spyOn(api, 'post').mockResolvedValue({} as never);
  renderAt('/app/matters/m1?activity=a1');
  await screen.findByText('Contestação', { selector: '.activity-title' });
  fireEvent.click(screen.getByRole('button', { name: /^Reagendar:/ }));
  fireEvent.click(await screen.findByRole('button', { name: 'Amanhã' }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/activities/a1/reschedule',
      expect.objectContaining({ preset: 'DATE' }),
    ),
  );
  await waitFor(() => expect(where()).toBe('/app/workspace?activity=a2'));
});

it('o X do painel sai do modo e volta para onde a fila começou', async () => {
  deadlineRun.set(RUN);
  renderAt('/app/matters/m1?activity=a1');
  await screen.findByText('Prazo 1 de 2 · Atrasados');
  fireEvent.click(screen.getByRole('button', { name: 'Fechar' }));
  await waitFor(() => expect(where()).toBe('/app/workspace'));
  expect(deadlineRun.get()).toBeNull();
});

it('atividade de fora da fila fecha no lugar e encerra a fila esquecida', async () => {
  // A pessoa saiu da fila pelo Voltar do navegador e abriu outra atividade em outra página.
  deadlineRun.set(RUN);
  renderAt('/app/contacts/c1?activity=a9');
  await screen.findByText('Avulsa', { selector: '.activity-title' });
  expect(screen.queryByText(/Prazo \d+ de/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Fechar' }));
  await waitFor(() => expect(where()).toBe('/app/contacts/c1'));
  expect(deadlineRun.get()).toBeNull();
});

it('fora do modo prazo, o painel não mostra posição nem setas', async () => {
  renderAt('/app/matters/m1?activity=a1');
  await screen.findByText('Contestação', { selector: '.activity-title' });
  expect(screen.queryByText(/Prazo \d+ de/)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Próxima' })).toBeNull();
});
