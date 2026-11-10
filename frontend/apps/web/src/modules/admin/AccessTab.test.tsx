import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import AccessTab from './AccessTab';

vi.mock('@/lib/auth', () => ({ useMe: () => ({ user: { id: 'actor' } }), useRefreshMe: () => vi.fn() }));
const clients: QueryClient[] = [];
afterEach(() => { cleanup(); clients.splice(0).forEach(client => client.clear()); vi.restoreAllMocks(); });

function open() {
  const member = { id: 'membership', userId: 'other', name: 'Ana', email: 'ana@example.test', profile: 'COORDINATOR', isAdmin: false, canAccessFinancial: false, canAccessHonoraries: false, status: 'ACTIVE', isMe: false };
  vi.spyOn(api, 'get').mockImplementation(async path => path === '/office/usage' ? { seats: { used: 2, max: 5, available: 3 } } as never : [member] as never);
  const remove = vi.spyOn(api, 'del').mockResolvedValue(undefined);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); clients.push(client);
  render(<MemoryRouter><QueryClientProvider client={client}><FeedbackProvider><AccessTab /></FeedbackProvider></QueryClientProvider></MemoryRouter>);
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

it('cancelar a confirmação mantém o usuário', async () => {
  const remove = open();
  fireEvent.click(await screen.findByRole('button', { name: 'Excluir usuário' }));
  fireEvent.click(within(await screen.findByRole('dialog', { name: /Excluir/ })).getByRole('button', { name: 'Cancelar' }));
  expect(remove).not.toHaveBeenCalled();
});
