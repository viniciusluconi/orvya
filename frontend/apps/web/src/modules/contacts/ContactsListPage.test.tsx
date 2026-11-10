import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import ContactsListPage from './ContactsListPage';

const permissions = vi.hoisted(() => ({ readOnly: false, can: () => false }));
vi.mock('@/lib/auth', () => ({ usePerms: () => permissions }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); permissions.readOnly = false; });

function setup(canEdit = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });

  vi.spyOn(api, 'get').mockImplementation((async (path: string) => {
    if (path === '/contacts') return {
      items: [{ id: 'contact', kind: 'PERSON', name: 'Maria', isClient: true, nickname: null, phones: [], emails: [], notificationsCount: 0, canEdit, canDelete: canEdit }],
      total: 1, totalAll: 1, nextCursor: null,
    };
    throw new Error(`Requisição inesperada: ${path}`);
  }) as typeof api.get);
  render(<QueryClientProvider client={client}><MemoryRouter><FeedbackProvider><ContactsListPage /></FeedbackProvider></MemoryRouter></QueryClientProvider>);
  return { client };
}

it('oferece as ações em lote e preserva contatos que não puderam ser excluídos', async () => {
  const batch = vi.spyOn(api, 'post').mockResolvedValue({ updated: [], failed: [{ id: 'contact', message: 'Contato vinculado a processo ativo.' }] });
  const { client } = setup();
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Selecionar Maria' }));
  fireEvent.click(screen.getByRole('button', { name: 'Ações' }));
  for (const name of ['Definir como clientes', 'Definir como contatos', 'Excluir selecionados'])
    expect(screen.getByRole('menuitem', { name })).toBeTruthy();
  expect(screen.queryByRole('menuitem', { name: 'Exportar selecionados (XLSX)' })).toBeNull();
  fireEvent.click(screen.getByRole('menuitem', { name: 'Excluir selecionados' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Excluir' }));
  await waitFor(() => expect(batch).toHaveBeenCalledWith('/contacts/batch', { ids: ['contact'], action: 'DELETE' }));
  await screen.findByText(/Contato vinculado a processo ativo/);
  expect(screen.getByRole('checkbox', { name: 'Selecionar Maria' }).getAttribute('aria-checked')).toBe('true');
  client.clear();
});
