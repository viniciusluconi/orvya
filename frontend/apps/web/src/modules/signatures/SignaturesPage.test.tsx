import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import SignaturesPage from './SignaturesPage';

const permissions = vi.hoisted(() => ({ readOnly: false }));
vi.mock('@/lib/auth', () => ({ usePerms: () => permissions }));
const clients: QueryClient[] = [];
afterEach(() => { cleanup(); clients.splice(0).forEach(client => client.clear()); vi.restoreAllMocks(); permissions.readOnly = false; });
function open() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); clients.push(client);
  vi.spyOn(api, 'get').mockResolvedValue({ items: [{ id: 'a', title: 'Contrato A', status: 'DRAFT', signers: [], documents: [{ position: 0 }], createdAt: '2026-11-02T12:00:00Z' }], total: 1, nextCursor: null });
  render(<QueryClientProvider client={client}><MemoryRouter><FeedbackProvider><SignaturesPage /></FeedbackProvider></MemoryRouter></QueryClientProvider>);
}

it('oferece as ações do envelope em lote e mantém selecionados os que falham ao enviar', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({ succeeded: 0, failed: [{ id: 'a', message: 'Posicione os campos.' }] });
  open();
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Selecionar a' }));
  fireEvent.click(screen.getByRole('button', { name: 'Ações' }));
  for (const name of ['Enviar para assinatura', 'Reenviar convites por e-mail', 'Tentar gerar o selo novamente', 'Baixar documentos', 'Baixar comprovantes', 'Cancelar selecionados', 'Excluir selecionados'])
    expect(screen.getByRole('menuitem', { name })).toBeTruthy();
  fireEvent.click(screen.getByRole('menuitem', { name: 'Enviar para assinatura' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Enviar' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/signatures/batch', { action: 'SEND', ids: ['a'], reason: '' }));
  // Um único aviso: o "processando" vira o erro agregado, com o motivo do primeiro envelope.
  await screen.findByText('O envelope não pôde ser alterado.');
  expect(screen.getByText('Posicione os campos.')).toBeTruthy();
  expect(screen.queryByText(/Enviando 1 envelope/)).toBeNull();
  expect(screen.getByRole('checkbox', { name: 'Selecionar a' }).getAttribute('aria-checked')).toBe('true');
});

it('bloqueia a seleção e as ações de escrita em modo somente leitura', async () => {
  permissions.readOnly = true;
  open();
  await screen.findByRole('button', { name: 'Contrato A' });
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect((screen.getByRole('button', { name: 'Enviar documento' }) as HTMLButtonElement).disabled).toBe(true);
});
