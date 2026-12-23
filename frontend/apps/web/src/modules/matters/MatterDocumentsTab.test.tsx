import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import { closeDocumentViewer, getCurrentDocument } from '@/components/document-viewer/viewerStore';
import { MatterDocumentsTab } from './MatterDocumentsTab';

const { quickAdd } = vi.hoisted(() => ({ quickAdd: vi.fn() }));
vi.mock('@/app/quickAdd', () => ({ useQuickAdd: () => quickAdd }));
const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  closeDocumentViewer();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
  quickAdd.mockReset();
});

function open(canAdd = true, canEdit = true, kind = 'FILE') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  vi.spyOn(api, 'get').mockImplementation((async (path: string) => {
    if (path === '/documents')
      return {
        items: [
          {
            id: 'doc',
            kind,
            description: 'Petição de teste',
            fileName: kind === 'FILE' ? 'peticao.pdf' : null,
            mimeType: kind === 'FILE' ? 'application/pdf' : null,
            sizeBytes: 2048,
            url: 'https://example.test/documento',
            matterId: 'matter',
            matter: { id: 'matter', title: 'Processo de teste' },
            responsibleId: 'owner',
            createdAt: '2026-10-01T12:00:00Z',
            updatedAt: '2026-11-02T12:00:00Z',
            canEdit,
          },
        ],
        total: 1,
        nextCursor: null,
      };
    if (path === '/lookups/members') return [{ userId: 'owner', name: 'Responsável de teste' }];
    return [];
  }) as typeof api.get);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <FeedbackProvider>
          <MatterDocumentsTab matterId="matter" canAdd={canAdd} onAdd={vi.fn()} />
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

it('usa as colunas, metadados e ações por ícone da lista de documentos, mantendo a prévia e a edição vinculada', async () => {
  const file = vi.spyOn(api, 'file').mockResolvedValue({ blob: new Blob(), name: 'peticao.pdf', type: null });
  const download = vi.spyOn(api, 'download').mockResolvedValue(undefined);
  open();
  const title = await screen.findByText('Petição de teste');
  for (const name of ['Tipo', 'Descrição', 'Processo/cliente', 'Responsável', 'Última edição'])
    expect(screen.getByRole('columnheader', { name })).toBeTruthy();
  expect(screen.queryByRole('columnheader', { name: 'Adicionado em' })).toBeNull();
  expect(screen.getByRole('img', { name: 'Arquivo' })).toBeTruthy();
  expect(await screen.findByText('Responsável de teste')).toBeTruthy();
  expect(screen.getByText(/peticao.pdf ·/)).toBeTruthy();
  // O PDF abre no visualizador do app (em tela cheia), lido pela API, sem baixar.
  fireEvent.click(title);
  const viewed = getCurrentDocument();
  expect(viewed?.name).toBe('peticao.pdf');
  await viewed!.load(new AbortController().signal);
  expect(file).toHaveBeenCalledWith('/documents/doc/download', undefined, 'peticao.pdf', expect.anything());
  expect(download).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Baixar' }));
  await waitFor(() =>
    expect(download).toHaveBeenCalledWith('/documents/doc/download', undefined, 'peticao.pdf'),
  );
  expect(file).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Editar' }));
  expect(quickAdd).toHaveBeenCalledWith('DOCUMENT_FILE', { editId: 'doc', matterId: 'matter' });
});

it.each([
  [false, true],
  [true, false],
])('mantém as permissões de edição (%s, %s)', async (canAdd, canEdit) => {
  open(canAdd, canEdit);
  await screen.findByText('Petição de teste');
  expect(screen.queryByRole('button', { name: 'Editar' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Baixar' })).toBeTruthy();
});

it('abre links sem tentar baixar ou pré-visualizar um arquivo', async () => {
  const external = vi.spyOn(window, 'open').mockReturnValue(null);
  const download = vi.spyOn(api, 'download').mockResolvedValue(undefined);
  open(true, true, 'LINK');
  fireEvent.click(await screen.findByRole('button', { name: 'Abrir link' }));
  expect(external).toHaveBeenCalledWith('https://example.test/documento', '_blank', 'noopener');
  expect(download).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Editar' }));
  expect(quickAdd).toHaveBeenCalledWith('DOCUMENT_LINK', { editId: 'doc', matterId: 'matter' });
});

it.each(['FILE', 'LINK'])(
  'exclui documentos selecionados após confirmação e atualiza a lista (%s)',
  async (kind) => {
    const remove = vi.spyOn(api, 'del').mockResolvedValue(undefined);
    open(true, true, kind);
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Selecionar doc' }));
    fireEvent.click(within(screen.getByRole('region', { name: 'Ações em lote' })).getByRole('button', { name: 'Excluir' }));
    await screen.findByText('Os documentos selecionados ficarão na lixeira por 30 dias e poderão ser restaurados.');
    expect(remove).not.toHaveBeenCalled();
    const invalidate = vi.spyOn(clients[0], 'invalidateQueries');
    fireEvent.click(screen.getByRole('button', { name: 'Excluir' }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith('/documents/doc'));
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['documents'] }));
    expect(
      (screen.getByRole('checkbox', { name: 'Selecionar doc' }) as HTMLInputElement).getAttribute(
        'aria-checked',
      ),
    ).not.toBe('true');
  },
);

it('não disponibiliza exclusão em lote no modo somente leitura', async () => {
  open(false);
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Selecionar doc' }));
  const bar = screen.getByRole('region', { name: 'Ações em lote' });
  expect(within(bar).getByRole('button', { name: 'Baixar documentos' })).toBeTruthy();
  expect(within(bar).queryByRole('button', { name: 'Excluir' })).toBeNull();
});

it('desabilita excluir em lote para documentos sem permissão de edição', async () => {
  open(true, false);
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Selecionar doc' }));
  const bar = screen.getByRole('region', { name: 'Ações em lote' });
  expect((within(bar).getByRole('button', { name: 'Excluir' }) as HTMLButtonElement).disabled).toBe(true);
  expect((within(bar).getByRole('button', { name: 'Baixar documentos' }) as HTMLButtonElement).disabled).toBe(
    false,
  );
});
