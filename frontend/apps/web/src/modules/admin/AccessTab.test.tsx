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

function open(path = '/') {
  const member = {
    id: 'membership',
    userId: 'other',
    name: 'Ana',
    email: 'ana@example.test',
    profile: 'COORDINATOR',
    isAdmin: false,
    canAccessFinancial: false,
    canAccessHonoraries: false,
    status: 'ACTIVE',
    isMe: false,
  };
  vi.spyOn(api, 'get').mockImplementation(async (path) =>
    path === '/office/usage' ? ({ seats: { used: 2, max: 5, available: 3 } } as never) : ([member] as never),
  );
  const remove = vi.spyOn(api, 'del').mockResolvedValue(undefined);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <MemoryRouter initialEntries={[path]}>
      <QueryClientProvider client={client}>
        <FeedbackProvider>
          <AccessTab />
        </FeedbackProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
  return remove;
}

it('confirma e exclui somente o vínculo do usuário, sem desativar sua conta global', async () => {
  const remove = open();
  fireEvent.click(await screen.findByRole('button', { name: 'Excluir usuário' }));
  expect(remove).not.toHaveBeenCalled();
  const dialog = await screen.findByRole('dialog', { name: /Excluir/ });
  expect(dialog.textContent).toContain('O acesso a outros escritórios será preservado');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Excluir usuário' }));
  await waitFor(() => expect(remove).toHaveBeenCalledExactlyOnceWith('/office/members/membership'));
});

it('mostra os acessos extras embaixo do perfil, sem colunas de Sim/Não espremendo o e-mail', async () => {
  const member = {
    id: 'm1',
    userId: 'other',
    name: 'Ana',
    email: 'ana@example.test',
    profile: 'COORDINATOR',
    isAdmin: true,
    canAccessFinancial: true,
    canAccessHonoraries: false,
    status: 'ACTIVE',
    isMe: false,
  };
  vi.spyOn(api, 'get').mockImplementation(async (path) =>
    path === '/office/usage' ? ({ seats: { used: 2, max: 5, available: 3 } } as never) : ([member] as never),
  );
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
  const row = (await screen.findByText('ana@example.test')).closest('tr')!;
  expect(within(row).getByText('Coordenador')).toBeTruthy();
  // O financeiro inclui os honorários.
  expect(within(row).getByText('Admin · Financeiro · Honorários')).toBeTruthy();
  expect(screen.queryByRole('columnheader', { name: 'Financeiro' })).toBeNull();
  expect(await screen.findByText('2 de 5 usuários')).toBeTruthy();
});

it('cancelar a confirmação mantém o usuário', async () => {
  const remove = open();
  fireEvent.click(await screen.findByRole('button', { name: 'Excluir usuário' }));
  fireEvent.click(
    within(await screen.findByRole('dialog', { name: /Excluir/ })).getByRole('button', { name: 'Cancelar' }),
  );
  expect(remove).not.toHaveBeenCalled();
});

it('no portal, o convite cancelado volta só pelo reenvio e o acesso desativado depois do aceite é reativado', async () => {
  const base = {
    userId: 'u',
    profile: 'COLLABORATOR',
    isAdmin: false,
    canAccessFinancial: false,
    canAccessHonoraries: false,
    status: 'INACTIVE',
    inviteExpiresAt: null,
    createdAt: '2026-11-01T10:00:00.000Z',
    isMe: false,
  };
  vi.spyOn(api, 'get').mockResolvedValue([
    {
      ...base,
      id: 'cancelado',
      name: 'Ana',
      email: 'ana@example.test',
      contactName: 'Ana Cliente',
      inviteCancelled: true,
      lastLoginAt: null,
    },
    {
      ...base,
      id: 'desativado',
      name: 'Bia',
      email: 'bia@example.test',
      contactName: 'Bia Cliente',
      inviteCancelled: false,
      lastLoginAt: '2026-11-02T10:00:00.000Z',
    },
  ] as never);
  const patch = vi.spyOn(api, 'patch').mockResolvedValue(undefined);
  const resend = vi.spyOn(api, 'post').mockResolvedValue({ ok: true });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <MemoryRouter initialEntries={['/?section=clients']}>
      <QueryClientProvider client={client}>
        <FeedbackProvider>
          <AccessTab />
        </FeedbackProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
  const cancelled = (await screen.findByText('Ana Cliente')).closest('tr')!;
  expect(within(cancelled).queryByRole('button', { name: 'Reativar acesso' })).toBeNull();
  fireEvent.click(within(cancelled).getByRole('button', { name: 'Reenviar convite' }));
  await waitFor(() =>
    expect(resend).toHaveBeenCalledExactlyOnceWith('/office/portal-clients/cancelado/resend-invite'),
  );
  fireEvent.click(
    within(screen.getByText('Bia Cliente').closest('tr')!).getByRole('button', { name: 'Reativar acesso' }),
  );
  await waitFor(() =>
    expect(patch).toHaveBeenCalledExactlyOnceWith('/office/portal-clients/desativado', { status: 'ACTIVE' }),
  );
});

it('o convite ao portal diz o que o cliente vai ver sem liberação', async () => {
  open('/?section=clients');
  fireEvent.click(await screen.findByRole('button', { name: 'Adicionar cliente' }));
  const dialog = await screen.findByRole('dialog', { name: 'Adicionar cliente ao portal' });
  expect(dialog.textContent).toContain('as próximas audiências desses processos e as faturas em nome dele');
  expect(dialog.textContent).toContain('Andamentos recebidos do tribunal não aparecem');
});
