import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import AccessTab from './AccessTab';

vi.mock('@/lib/auth', () => ({ useMe: () => ({ user: { id: 'actor' } }), useRefreshMe: () => vi.fn() }));
const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

const member = (id: string, name: string, extra: object = {}) => ({
  id,
  userId: `u-${id}`,
  name,
  email: `${id}@example.test`,
  profile: 'COLLABORATOR',
  isAdmin: false,
  canAccessFinancial: false,
  canAccessHonoraries: false,
  status: 'ACTIVE',
  isMe: false,
  ...extra,
});

function open(rows: object[], result: object = { transferredActivities: 2, keptActivities: 1 }) {
  vi.spyOn(api, 'get').mockImplementation(async (path) => {
    if (path === '/office/usage') return { seats: { used: 2, max: 5, available: 3 } } as never;
    if (path === '/suggest')
      return [
        { id: 'u-ana', label: 'Ana' },
        { id: 'u-bia', label: 'Bia' },
      ] as never;
    return rows as never;
  });
  const patch = vi.spyOn(api, 'patch').mockResolvedValue(result as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <FeedbackProvider>
          <AccessTab />
        </FeedbackProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
  return patch;
}
const choose = async (dialog: HTMLElement, name: string) => {
  const box = within(dialog).getByRole('combobox', { name: 'Quem recebe as atividades' });
  fireEvent.focus(box);
  fireEvent.click(box);
  fireEvent.change(box, { target: { value: name } });
  // Quem está sendo desativado não aparece entre as opções.
  const option = await screen.findByRole('option', { name });
  expect(screen.queryByRole('option', { name: 'Ana' })).toBeNull();
  fireEvent.click(option);
};

it('desativar diz quantas atividades em aberto a pessoa tem e as passa a quem for escolhido', async () => {
  const patch = open([member('ana', 'Ana', { openActivities: 3 })]);
  fireEvent.click(await screen.findByRole('button', { name: 'Desativar' }));
  const dialog = await screen.findByRole('dialog', { name: 'Desativar usuário' });
  expect(dialog.textContent).toContain('3 atividades em aberto dependem de Ana');
  await choose(dialog, 'Bia');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Desativar' }));
  await waitFor(() =>
    expect(patch).toHaveBeenCalledExactlyOnceWith('/office/members/ana', {
      status: 'INACTIVE',
      transferTo: 'u-bia',
    }),
  );
  await screen.findByText(/2 atividades passaram para Bia/);
  await screen.findByText(/1 atividade continua com Ana/);
});

it('desativar sem escolher ninguém não transfere, e sem atividades não pergunta', async () => {
  const patch = open([
    member('ana', 'Ana', { openActivities: 1 }),
    member('caio', 'Caio', { openActivities: 0 }),
  ]);
  const row = (name: string) => screen.getByText(name).closest('tr')!;
  await screen.findByText('Ana');
  fireEvent.click(within(row('Ana')).getByRole('button', { name: 'Desativar' }));
  let dialog = await screen.findByRole('dialog', { name: 'Desativar usuário' });
  expect(dialog.textContent).toContain('1 atividade em aberto depende de Ana');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Desativar' }));
  await waitFor(() => expect(patch).toHaveBeenLastCalledWith('/office/members/ana', { status: 'INACTIVE' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  fireEvent.click(within(row('Caio')).getByRole('button', { name: 'Desativar' }));
  dialog = await screen.findByRole('dialog', { name: 'Desativar usuário' });
  expect(within(dialog).queryByRole('combobox')).toBeNull();
});

it('desativar em lote soma as atividades e passa todas à pessoa escolhida', async () => {
  const patch = open([
    member('ana', 'Ana', { openActivities: 3 }),
    member('caio', 'Caio', { openActivities: 2 }),
  ]);
  await screen.findByText('Ana');
  fireEvent.click(screen.getAllByRole('checkbox', { name: 'Selecionar todos desta página' })[0]);
  fireEvent.click(await screen.findByRole('button', { name: 'Desativar usuários' }));
  const dialog = await screen.findByRole('dialog', { name: 'Desativar 2 usuários' });
  expect(dialog.textContent).toContain('5 atividades em aberto dependem dessas pessoas');
  await choose(dialog, 'Bia');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Desativar' }));
  await waitFor(() => expect(patch).toHaveBeenCalledTimes(2));
  for (const id of ['ana', 'caio'])
    expect(patch).toHaveBeenCalledWith(`/office/members/${id}`, { status: 'INACTIVE', transferTo: 'u-bia' });
});

it('quem já está desativado mostra as atividades que ficaram e dá para transferir depois', async () => {
  const patch = open([member('ana', 'Ana', { status: 'INACTIVE', openActivities: 2 })]);
  await screen.findByText('2 atividades em aberto');
  fireEvent.click(screen.getByRole('button', { name: 'Transferir atividades' }));
  const dialog = await screen.findByRole('dialog', { name: 'Transferir atividades' });
  expect(within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Transferir' }).disabled).toBe(true);
  await choose(dialog, 'Bia');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Transferir' }));
  await waitFor(() =>
    expect(patch).toHaveBeenCalledExactlyOnceWith('/office/members/ana', {
      status: 'INACTIVE',
      transferTo: 'u-bia',
    }),
  );
});

it('desativar diz antes que a pessoa entra nas equipes e, no fim, quais ficaram sem ninguém', async () => {
  open([member('ana', 'Ana', { openActivities: 3 })], {
    transferredActivities: 1,
    keptActivities: 0,
    keptTeams: [{ id: 't1', name: 'Sigilosos' }],
  });
  fireEvent.click(await screen.findByRole('button', { name: 'Desativar' }));
  const dialog = await screen.findByRole('dialog', { name: 'Desativar usuário' });
  expect(dialog.textContent).toContain(
    'A pessoa escolhida entra nas equipes que ficariam sem ninguém ativo.',
  );
  await choose(dialog, 'Bia');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Desativar' }));
  await screen.findByText(
    /A equipe Sigilosos continua sem ninguém ativo: ao entrar, Bia veria os processos restritos dela\./,
  );
});

it('o aviso final diz as equipes em que a pessoa entrou, e não "0 atividades passaram"', async () => {
  open([member('ana', 'Ana', { openActivities: 2 })], {
    transferredActivities: 0,
    keptActivities: 0,
    joinedTeams: [{ id: 't1', name: 'Prazos', openActivities: 2 }],
    keptTeams: [],
  });
  fireEvent.click(await screen.findByRole('button', { name: 'Desativar' }));
  const dialog = await screen.findByRole('dialog', { name: 'Desativar usuário' });
  await choose(dialog, 'Bia');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Desativar' }));
  await screen.findByText('Bia entrou na equipe Prazos, que responde por 2 atividades em aberto.');
  expect(screen.queryByText(/0 atividades/)).toBeNull();
});

it('desativar em lote também diz o que passou e o que ficou', async () => {
  open([member('ana', 'Ana', { openActivities: 1 }), member('caio', 'Caio', { openActivities: 2 })], {
    transferredActivities: 1,
    keptActivities: 1,
    joinedTeams: [{ id: 't1', name: 'Prazos', openActivities: 3 }],
    keptTeams: [{ id: 't2', name: 'Sigilosos' }],
  });
  await screen.findByText('Ana');
  fireEvent.click(screen.getAllByRole('checkbox', { name: 'Selecionar todos desta página' })[0]);
  fireEvent.click(await screen.findByRole('button', { name: 'Desativar usuários' }));
  const dialog = await screen.findByRole('dialog', { name: 'Desativar 2 usuários' });
  await choose(dialog, 'Bia');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Desativar' }));
  await screen.findByText(
    '2 atividades passaram para Bia. Bia entrou na equipe Prazos, que responde por 3 atividades em aberto.',
  );
  await screen.findByText(
    '2 atividades continuam com quem foi desativado: Bia não vê os processos restritos delas. A equipe Sigilosos continua sem ninguém ativo: ao entrar, Bia veria os processos restritos dela.',
  );
});

it('desativar em lote todos os ativos da equipe conta as atividades dela uma vez e oferece passá-las', async () => {
  const openTeams = [{ id: 't1', openActivities: 3, activeUserIds: ['u-ana', 'u-caio'] }];
  const patch = open([
    member('ana', 'Ana', { openActivities: 1, ownOpenActivities: 1, openTeams }),
    member('caio', 'Caio', { openActivities: 0, ownOpenActivities: 0, openTeams }),
    member('davi', 'Davi', { openActivities: 0, ownOpenActivities: 0, openTeams: [] }),
  ]);
  await screen.findByText('Ana');
  const pick = (name: string) =>
    fireEvent.click(within(screen.getByText(name).closest('tr')!).getByRole('checkbox'));
  pick('Caio');
  pick('Davi');
  fireEvent.click(await screen.findByRole('button', { name: 'Desativar usuários' }));
  let dialog = await screen.findByRole('dialog', { name: 'Desativar 2 usuários' });
  // Ana continua na equipe.
  expect(within(dialog).queryByRole('combobox')).toBeNull();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  pick('Ana');
  fireEvent.click(screen.getByRole('button', { name: 'Desativar usuários' }));
  dialog = await screen.findByRole('dialog', { name: 'Desativar 3 usuários' });
  expect(dialog.textContent).toContain('4 atividades em aberto dependem dessas pessoas');
  expect(patch).not.toHaveBeenCalled();
});
