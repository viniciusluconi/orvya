import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { ActivityBulkScope } from './ActivityBulk';
import { ActivityList } from './ActivityList';
import type { Activity } from './api';

vi.mock('@/lib/auth', () => ({
  useMe: () => ({ user: { id: 'pessoa' } }),
  usePerms: () => ({ member: { userId: 'pessoa' }, readOnly: false }),
}));
vi.mock('@/lib/lookups', () => ({
  useMembers: () => ({ name: () => 'Pessoa sintética', members: [] }),
  useTeams: () => ({ teams: [] }),
}));
vi.mock('@/app/quickAdd', () => ({ useQuickAdd: () => vi.fn() }));
vi.mock('./ActivityOverlay', () => ({ ResponsibleEditor: () => null, ScheduleButton: () => null }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const activity = (id: string) =>
  ({
    id,
    type: 'TASK',
    title: `Tarefa ${id}`,
    status: 'OPEN',
    priority: 0,
    participantIds: [],
    responsibleId: 'pessoa',
    createdById: 'pessoa',
    matter: null,
    dueDate: null,
    startAt: null,
    endAt: null,
    permissions: { canEdit: true, canDelete: true, canComplete: true },
  }) as unknown as Activity;
const items = ['a', 'b', 'c'].map(activity);

const open = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <FeedbackProvider>
          <ActivityBulkScope items={items}>
            <ActivityList header items={items} onOpen={vi.fn()} />
          </ActivityBulkScope>
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );

const box = (name: string) => screen.getByRole('checkbox', { name });
const PAGE = 'Selecionar todas as atividades da página';

it('o primeiro clique no cabeçalho abre as caixas sem marcar; depois marca todas e, por fim, fecha', () => {
  open();
  expect(screen.getAllByRole('checkbox')).toHaveLength(1);
  fireEvent.click(box('Selecionar atividades'));
  expect(screen.getAllByRole('checkbox')).toHaveLength(4);
  expect(screen.queryByRole('checkbox', { checked: true })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Concluir tarefa' })).toBeNull();
  fireEvent.click(box(PAGE));
  expect(screen.getByRole('region', { name: 'Ações em lote' }).textContent).toContain('3 selecionados');
  fireEvent.click(box('Cancelar seleção'));
  expect(screen.getAllByRole('checkbox')).toHaveLength(1);
  expect(screen.queryByRole('region', { name: 'Ações em lote' })).toBeNull();
});

it('marca a página inteira e conclui cada atividade pela rota individual', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({});
  open();
  fireEvent.click(box('Selecionar atividades'));
  fireEvent.click(box(PAGE));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Selecionar Tarefa b' }));
  fireEvent.click(screen.getByRole('button', { name: 'Concluir' }));
  await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
  // Deu tudo certo: as caixas das linhas fecham.
  await waitFor(() => expect(screen.getAllByRole('checkbox')).toHaveLength(1));
  expect(post.mock.calls.map(([path]) => path)).toEqual(['/activities/a/complete', '/activities/c/complete']);
});

it('pede confirmação antes de excluir', async () => {
  const del = vi.spyOn(api, 'del').mockResolvedValue({});
  open();
  fireEvent.click(box('Selecionar atividades'));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Selecionar Tarefa a' }));
  fireEvent.click(screen.getByRole('button', { name: 'Excluir' }));
  expect(del).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole('button', { name: 'Excluir mesmo assim' }));
  await waitFor(() => expect(del).toHaveBeenCalledExactlyOnceWith('/activities/a'));
});
