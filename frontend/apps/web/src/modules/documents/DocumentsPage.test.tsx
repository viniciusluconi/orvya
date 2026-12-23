import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import DocumentsPage from './DocumentsPage';

vi.mock('@/lib/auth', () => ({ usePerms: () => ({ readOnly: false, can: () => false }) }));
vi.mock('@/app/quickAdd', () => ({ useQuickAdd: () => vi.fn() }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('baixa também os documentos selecionados manualmente em uma página anterior', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const doc = (id: string) => ({
    id,
    kind: 'FILE',
    description: `Documento ${id.toUpperCase()}`,
    fileName: `${id}.pdf`,
    updatedAt: '2026-11-02T12:00:00Z',
    canEdit: true,
  });
  const get = vi.spyOn(api, 'get').mockImplementation((async (path: string, query: any) => {
    if (path === '/documents')
      return {
        items: [doc(query?.cursor ? 'b' : 'a')],
        total: 31,
        nextCursor: query?.cursor ? null : 'next',
      };
    if (path === '/documents/a') return doc('a');
    return [];
  }) as typeof api.get);
  const download = vi.spyOn(api, 'download').mockResolvedValue(undefined);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <FeedbackProvider>
          <DocumentsPage />
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Selecionar a' }));
  fireEvent.click(screen.getByRole('button', { name: 'Próxima página' }));
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Selecionar b' }));
  // As ações do lote ficam em linha na barra, sem o menu "Ações".
  const bar = screen.getByRole('region', { name: 'Ações em lote' });
  for (const name of [
    'Baixar arquivos',
    'Alterar responsável',
    'Compartilhar com clientes',
    'Ocultar dos clientes',
    'Excluir',
  ])
    expect(within(bar).getByRole('button', { name })).toBeTruthy();
  fireEvent.click(within(bar).getByRole('button', { name: 'Baixar arquivos' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Baixar arquivos' }));
  await waitFor(() => expect(download).toHaveBeenCalledTimes(2));
  expect(get).toHaveBeenCalledWith('/documents/a');
  expect(download).toHaveBeenCalledWith('/documents/a/download', undefined, 'a.pdf');
  expect(download).toHaveBeenCalledWith('/documents/b/download', undefined, 'b.pdf');
  client.clear();
});

it('abre o processo vinculado pela coluna sem baixar o documento', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.spyOn(api, 'get').mockImplementation((async (path: string) =>
    path === '/documents'
      ? {
          items: [
            {
              id: 'doc',
              kind: 'FILE',
              description: 'Petição de teste',
              fileName: 'peticao.pdf',
              updatedAt: '2026-11-02T12:00:00Z',
              canEdit: false,
              matter: { id: 'matter-1', title: 'Processo de teste' },
              contact: { name: 'Cliente de teste' },
            },
          ],
          total: 1,
          nextCursor: null,
        }
      : []) as typeof api.get);
  const download = vi.spyOn(api, 'download').mockResolvedValue(undefined);
  function Location() {
    return <output aria-label="Rota atual">{useLocation().pathname}</output>;
  }
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/app/documents']}>
        <FeedbackProvider>
          <DocumentsPage />
          <Location />
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const link = await screen.findByRole('link', { name: 'Processo de teste' });
  expect(link.getAttribute('href')).toBe('/app/matters/matter-1');
  expect(screen.getByText('Cliente de teste')).toBeTruthy();
  fireEvent.click(link);
  expect(screen.getByLabelText('Rota atual').textContent).toBe('/app/matters/matter-1');
  expect(download).not.toHaveBeenCalled();
  client.clear();
});

it('a lixeira de documentos abre pelo cabeçalho', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.spyOn(api, 'get').mockImplementation((async (path: string) =>
    path === '/documents' ? { items: [], total: 0, nextCursor: null } : []) as typeof api.get);
  function Location() {
    const { pathname, search } = useLocation();
    return <output aria-label="Rota atual">{pathname + search}</output>;
  }
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/app/documents']}>
        <FeedbackProvider>
          <DocumentsPage />
          <Location />
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Mais ações dos documentos' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Lixeira' }));
  expect(screen.getByLabelText('Rota atual').textContent).toBe('/app/trash?type=DOCUMENT');
  client.clear();
});

it.each([false, true])(
  'confirma exclusão em lote e mantém selecionados apenas os documentos com falha (%s)',
  async (partial) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    vi.spyOn(api, 'get').mockImplementation((async (path: string) =>
      path === '/documents'
        ? {
            items: ['a', 'b'].map((id) => ({
              id,
              kind: 'FILE',
              description: `Documento ${id}`,
              fileName: `${id}.pdf`,
              updatedAt: '2026-11-02T12:00:00Z',
              canEdit: true,
            })),
            total: 2,
            nextCursor: null,
          }
        : []) as typeof api.get);
    const post = vi
      .spyOn(api, 'post')
      .mockResolvedValue({ updated: partial ? ['a'] : ['a', 'b'], failed: partial ? ['b'] : [] });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <FeedbackProvider>
            <DocumentsPage />
          </FeedbackProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Selecionar a' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Selecionar b' }));
    fireEvent.click(
      within(screen.getByRole('region', { name: 'Ações em lote' })).getByRole('button', { name: 'Excluir' }),
    );
    await screen.findByText('Os documentos selecionados ficarão na lixeira por 30 dias e poderão ser restaurados.');
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Excluir' }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        '/documents/batch',
        expect.objectContaining({ ids: ['a', 'b'], action: 'DELETE' }),
      ),
    );
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['documents'] }));
    await waitFor(() =>
      expect(screen.getByRole('checkbox', { name: 'Selecionar a' }).getAttribute('aria-checked')).toBe(
        'false',
      ),
    );
    expect(screen.getByRole('checkbox', { name: 'Selecionar b' }).getAttribute('aria-checked')).toBe(
      String(partial),
    );
    client.clear();
  },
);

it.each([
  [['b'], '1 dos 2 documentos compartilhados não aparece para nenhum cliente.'],
  [['a', 'b'], 'Nenhum cliente vê os 2 documentos compartilhados.'],
  [[], '2 documentos compartilhados com sucesso.'],
])('compartilhar diz quando nenhum cliente vê o documento (%s)', async (unseen, message) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const doc = (id: string, shareWithClient: boolean, clientCanView: boolean) => ({
    id,
    kind: 'FILE',
    description: `Documento ${id}`,
    fileName: `${id}.pdf`,
    updatedAt: '2026-11-02T12:00:00Z',
    canEdit: true,
    shareWithClient,
    clientCanView,
  });
  vi.spyOn(api, 'get').mockImplementation((async (path: string) =>
    path === '/documents'
      ? { items: [doc('a', true, true), doc('b', true, false), doc('c', false, false)], total: 3, nextCursor: null }
      : []) as typeof api.get);
  vi.spyOn(api, 'post').mockResolvedValue({ updated: ['a', 'b'], failed: [], unseen });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <FeedbackProvider>
          <DocumentsPage />
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  // A lista mostra o que está compartilhado e o que está marcado sem cliente que veja.
  const row = async (name: string) => (await screen.findByText(name)).closest('tr')!;
  expect(within(await row('Documento a')).getByText('Compartilhado com o cliente')).toBeTruthy();
  expect(within(await row('Documento b')).getByText('Compartilhado, mas nenhum cliente vê')).toBeTruthy();
  expect((await row('Documento c')).textContent).not.toContain('Compartilhado');
  fireEvent.click(screen.getByRole('checkbox', { name: 'Selecionar a' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Selecionar b' }));
  fireEvent.click(screen.getByRole('button', { name: 'Compartilhar com clientes' }));
  expect(await screen.findByText(message)).toBeTruthy();
  client.clear();
});
