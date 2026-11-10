import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import UserDetailPage from './UserDetailPage';

vi.mock('../ui', async importOriginal => ({ ...await importOriginal<object>(), useSaPerms: () => ({ canWrite: true, canManageAdmins: true }) }));
const clients: QueryClient[] = [];
afterEach(() => { cleanup(); clients.splice(0).forEach(client => client.clear()); vi.restoreAllMocks(); });

function open(isPrimary = false) {
  vi.spyOn(api, 'get').mockResolvedValue({ user: { id: 'target', name: 'Ana', email: 'ana@example.test', platformRole: 'NONE', isPrimary, isActive: true, createdAt: '2026-11-03T12:00:00Z' }, memberships: [], sessions: [] });
  const remove = vi.spyOn(api, 'del').mockResolvedValue(undefined);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); clients.push(client);
  render(<MemoryRouter initialEntries={['/superadmin/users/target']}><QueryClientProvider client={client}><FeedbackProvider><Routes><Route path="/superadmin/users/:id" element={<UserDetailPage />} /><Route path="/superadmin/users" element={<p>Lista de usuários</p>} /></Routes></FeedbackProvider></QueryClientProvider></MemoryRouter>);
  return remove;
}

it('confirma a exclusão global imediata e retorna para a lista após sucesso', async () => {
  const remove = open();
  fireEvent.click(await screen.findByRole('button', { name: 'Ações' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Excluir usuário' }));
  expect(remove).not.toHaveBeenCalled();
  const dialog = await screen.findByRole('dialog', { name: /Excluir/ });
  expect(dialog.textContent).toContain('plataforma inteira agora');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Excluir conta' }));
  await waitFor(() => expect(remove).toHaveBeenCalledExactlyOnceWith('/superadmin/users/target'));
  await screen.findByText('Lista de usuários');
});

it('não oferece exclusão do administrador padrão', async () => {
  open(true);
  fireEvent.click(await screen.findByRole('button', { name: 'Ações' }));
  expect(screen.queryByRole('menuitem', { name: 'Excluir usuário' })).toBeNull();
});
