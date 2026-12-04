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
  // Cartão no padrão do Chatwoot: sem telefone nem e-mail, a linha de dados mostra só o que existe.
  const card = screen.getByRole('listitem', { name: 'Maria' });
  expect(card.textContent).toContain('Pessoa física');
  expect(card.textContent).not.toContain('—');
  expect(screen.queryByText('Nenhum telefone')).toBeNull();
  expect(screen.queryByText('Nenhum email')).toBeNull();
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

it('expande o cartão com os dados e a exclusão, e seleciona todos os contatos da página', async () => {
  const del = vi.spyOn(api, 'del').mockResolvedValue(undefined);
  const { client } = setup();
  fireEvent.click(await screen.findByRole('button', { name: 'Expandir Maria' }));
  expect(screen.getByRole('button', { name: 'Recolher Maria' }).getAttribute('aria-expanded')).toBe('true');
  expect(screen.getByRole('link', { name: 'Abrir cadastro' }).getAttribute('href')).toBe('/app/contacts/contact/data');
  fireEvent.click(screen.getByRole('button', { name: 'Excluir' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Excluir' }));
  await waitFor(() => expect(del).toHaveBeenCalledWith('/contacts/contact'));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Selecionar todos os contatos desta página' }));
  expect(screen.getByRole('checkbox', { name: 'Selecionar Maria' }).getAttribute('aria-checked')).toBe('true');
  client.clear();
});

it('reúne os filtros num único botão, aplica-os juntos e mostra os aplicados como etiquetas removíveis', async () => {
  const { client } = setup();
  await screen.findByRole('checkbox', { name: 'Selecionar Maria' });
  // Os filtros não ficam mais soltos na barra.
  expect(screen.queryByRole('button', { name: /^Tipo:/ })).toBeNull();
  expect(screen.queryByRole('button', { name: /^Notificações:/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Filtrar' }));
  fireEvent.click(await screen.findByRole('radio', { name: 'Cliente' }));
  fireEvent.click(screen.getByRole('radio', { name: 'Com notificação' }));
  // Nada é aplicado antes de confirmar.
  expect(api.get).not.toHaveBeenCalledWith('/contacts', expect.objectContaining({ isClient: 'true' }), expect.anything());
  fireEvent.click(screen.getByRole('button', { name: 'Aplicar' }));
  await waitFor(() => expect(api.get).toHaveBeenCalledWith('/contacts', expect.objectContaining({ isClient: 'true', notifications: 'WITH' }), expect.anything()));
  expect(screen.getByRole('button', { name: 'Filtrar (2)' })).toBeTruthy();
  expect(screen.getByText('Tipo: Cliente')).toBeTruthy();
  expect(screen.getByText('Notificações: Com notificação')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /Remover.*Tipo: Cliente|Tipo: Cliente.*remover/i }));
  await waitFor(() => expect(screen.queryByText('Tipo: Cliente')).toBeNull());
  expect(screen.getByRole('button', { name: 'Filtrar (1)' })).toBeTruthy();
  client.clear();
});
