import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { closeDocumentViewer, getCurrentDocument } from '@/components/document-viewer/viewerStore';
import { EntryAttachments } from './EntryAttachments';

const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  closeDocumentViewer();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

async function abrir() {
  const server = { files: ['a.docx', 'b.pdf', 'c.pdf'] };
  const entry = () => ({
    id: 'e1',
    attachments: server.files.map((name, index) => ({ id: `id-${name}`, index, name })),
  });
  vi.spyOn(api, 'get').mockImplementation(async () => entry() as never);
  vi.spyOn(api, 'upload').mockImplementation(async () => entry() as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  const onPendingChange = vi.fn();
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <EntryAttachments entryId="e1" onPendingChange={onPendingChange} />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  await screen.findByRole('button', { name: 'a.docx' });
  return { server, onPendingChange };
}

it('abre, baixa e edita o anexo pela identidade, não pela posição', async () => {
  await abrir();
  const download = vi.spyOn(api, 'download').mockResolvedValue(undefined);
  const file = vi.spyOn(api, 'file').mockResolvedValue({ blob: new Blob() } as never);
  fireEvent.click(screen.getByRole('button', { name: 'Baixar b.pdf' }));
  await waitFor(() =>
    expect(download).toHaveBeenCalledWith('/financial/entries/e1/attachments/id-b.pdf', undefined, 'b.pdf'),
  );
  fireEvent.click(screen.getByRole('button', { name: 'a.docx' }));
  const viewer = getCurrentDocument()!;
  expect(viewer.edit).toEqual({ type: 'entryAttachment', id: 'e1', index: 0, attachmentId: 'id-a.docx' });
  await viewer.load(new AbortController().signal);
  expect(file.mock.calls[0][0]).toBe('/financial/entries/e1/attachments/id-a.docx');
});

it('exclui vários anexos um por vez, com o formulário bloqueado até o fim', async () => {
  const { server, onPendingChange } = await abrir();
  let running = 0;
  let most = 0;
  const remove = vi.spyOn(api, 'del').mockImplementation(async (path) => {
    most = Math.max(most, ++running);
    await new Promise((resolve) => setTimeout(resolve, 5));
    server.files = server.files.filter((name) => !String(path).endsWith(`id-${name}`));
    running--;
    return undefined as never;
  });
  fireEvent.click(screen.getByRole('checkbox', { name: 'Selecionar todos desta página' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Excluir anexos' }));
  const dialog = await screen.findByRole('dialog', { name: /Excluir anexos/ });
  expect(onPendingChange).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Excluir anexos' }));
  await waitFor(() => expect(onPendingChange).toHaveBeenLastCalledWith(false));
  expect(onPendingChange.mock.calls[0]).toEqual([true]);
  expect([remove.mock.calls.length, most]).toEqual([3, 1]);
});

it('avisa o envio com o plural certo', async () => {
  await abrir();
  const files = ['x.pdf', 'y.pdf'].map((name) => new File([name], name, { type: 'application/pdf' }));
  fireEvent.drop(screen.getByRole('button', { name: /Arraste os documentos aqui/ }), {
    dataTransfer: { files },
  });
  await screen.findByText('2 arquivos anexados.');
});
