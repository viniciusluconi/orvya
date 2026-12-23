import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import TeamsTab from './TeamsTab';

const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

const civel = { id: 'civel', name: 'Cível', members: [{ userId: 'a', name: 'Ana' }] };
const familia = {
  id: 'familia',
  name: 'Família',
  members: [
    { userId: 'a', name: 'Ana' },
    { userId: 'b', name: 'Bia' },
  ],
};
const usage: Record<string, object> = {
  civel: { restrictedMatters: 5, queues: 1, sharedViews: 2 },
  familia: { restrictedMatters: 1, queues: 0, sharedViews: 0 },
};
function open(fail = false) {
  vi.spyOn(api, 'get').mockImplementation(async (path) => {
    if (path === '/office/teams') return [civel, familia] as never;
    if (fail) throw new Error('falhou');
    const id = path.split('/').pop()!;
    return { ...(id === 'civel' ? civel : familia), usage: usage[id] } as never;
  });
  const remove = vi.spyOn(api, 'del').mockResolvedValue(undefined);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <TeamsTab />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  return remove;
}
const rowOf = async (name: string) => (await screen.findByText(name)).closest('tr')!;

it('excluir a equipe diz quem perde o acesso e a quê', async () => {
  const remove = open();
  fireEvent.click(within(await rowOf('Cível')).getByRole('button', { name: 'Excluir equipe' }));
  const dialog = await screen.findByRole('dialog', { name: /Excluir equipe/ });
  for (const text of [
    'Ana deixará de ver',
    '5 processos ativos',
    '1 fila de tarefas',
    '2 visões compartilhadas',
  ])
    expect(dialog.textContent).toContain(text);
  expect(remove).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Excluir' }));
  await waitFor(() => expect(remove).toHaveBeenCalledExactlyOnceWith('/office/teams/civel'));
});

it('no lote, a confirmação soma o que as equipes escolhidas davam a ver', async () => {
  const remove = open();
  await rowOf('Cível');
  fireEvent.click(screen.getAllByRole('checkbox', { name: 'Selecionar todos desta página' })[0]);
  fireEvent.click(await screen.findByRole('button', { name: 'Excluir equipes' }));
  const dialog = await screen.findByRole('dialog', { name: /Excluir 2 equipes/ });
  expect(dialog.textContent).toContain('Ana e Bia deixarão de ver');
  expect(dialog.textContent).toContain('6 processos ativos');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Excluir equipes' }));
  await waitFor(() => expect(remove).toHaveBeenCalledTimes(2));
});

it('sem conseguir conferir o que muda, avisa e não exclui', async () => {
  const remove = open(true);
  fireEvent.click(within(await rowOf('Cível')).getByRole('button', { name: 'Excluir equipe' }));
  await waitFor(() => expect(document.querySelector('[data-sonner-toast]')).not.toBeNull());
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(remove).not.toHaveBeenCalled();
});
