import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import type { Activity, TaskList } from '@/modules/activities/api';
import { QueuePanel, QueueShortcuts } from './TeamQueues';

vi.mock('@/lib/auth', () => ({
  useMe: () => ({ user: { id: 'u1' } }),
  usePerms: () => ({ can: () => true, readOnly: false }),
}));

const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

const QUEUE: TaskList = {
  id: 'q1',
  name: 'Fila da triagem',
  isDefault: false,
  sortOrder: 1,
  openCount: 3,
  teamId: 't1',
  isQueue: true,
  teamName: 'Triagem',
  unassignedCount: 2,
  canManage: true,
};
const MEMBERS = [
  {
    userId: 'u1',
    name: 'Ana Lima',
    email: 'a@x.test',
    profile: 'COORDINATOR',
    isAdmin: false,
    status: 'ACTIVE',
  },
  {
    userId: 'u2',
    name: 'Bia Souza',
    email: 'b@x.test',
    profile: 'COORDINATOR',
    isAdmin: false,
    status: 'ACTIVE',
  },
];

function mount(node: React.ReactNode) {
  vi.spyOn(api, 'get').mockImplementation(((path: string) =>
    Promise.resolve(
      path === '/task-lists'
        ? [{ ...QUEUE, isQueue: false, teamId: null, id: 'd1', name: 'Minha lista', isDefault: true }, QUEUE]
        : path === '/lookups/teams'
          ? [{ id: 't1', name: 'Triagem', memberIds: ['u1', 'u2'] }]
          : MEMBERS,
    )) as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <FeedbackProvider>{node}</FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

it('mostra os atalhos das filas em Tarefas com o que está sem responsável', async () => {
  mount(<QueueShortcuts />);
  const link = await screen.findByRole('link', { name: /Fila da triagem/ });
  expect(link.getAttribute('href')).toBe('/app/workspace?list=q1');
  expect(screen.getByText('2 sem responsável')).toBeTruthy();
  expect(screen.queryByText('Minha lista')).toBeNull();
});

it('membro pega a tarefa e o gestor atribui e distribui em rodízio', async () => {
  const items = [
    { id: 'a1', title: 'Responder cliente', status: 'OPEN', responsibleId: null, dueDate: '2027-01-10' },
    { id: 'a2', title: 'Já pega', status: 'OPEN', responsibleId: 'u2', dueDate: null },
  ] as unknown as Activity[];
  mount(<QueuePanel list={QUEUE} items={items} />);
  expect(screen.getByText('Responder cliente')).toBeTruthy();
  expect(screen.queryByText('Já pega')).toBeNull();
  const post = vi.spyOn(api, 'post').mockResolvedValue({ assigned: 1 } as never);
  fireEvent.click(await screen.findByRole('button', { name: 'Pegar' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/activities/a1/claim'));

  fireEvent.click(screen.getByRole('button', { name: 'Atribuir' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Bia Souza' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/activities/a1/assign', { userId: 'u2' }));

  fireEvent.click(screen.getByRole('button', { name: 'Distribuir em rodízio' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/task-lists/q1/distribute'));
});

it('o rodízio fica disponível pela contagem da fila, mesmo sem tarefa sem responsável nesta página', async () => {
  mount(<QueuePanel list={QUEUE} items={[]} />);
  expect(screen.getByText('2 sem responsável em outras páginas da lista.')).toBeTruthy();
  expect((screen.getByRole('button', { name: 'Distribuir em rodízio' }) as HTMLButtonElement).disabled).toBe(
    false,
  );
});
