import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api, ApiError } from '@/lib/api';
import type { Entry } from './api';
import EntryFormModal from './EntryFormModal';
import { closeDocumentViewer, getCurrentDocument } from '@/components/document-viewer/viewerStore';

const clients: QueryClient[] = [];
let entry: Entry;
beforeEach(() => {
  entry = {
    id: 'entry',
    direction: 'IN',
    kind: 'STANDALONE',
    settled: false,
    dueDate: '2026-11-03',
    settledAt: null,
    counterpartId: 'contact',
    counterpart: { id: 'contact', name: 'Contato' },
    description: 'Lançamento',
    value: '100.00',
    documentNumber: null,
    attachments: [{ id: 'old-file', index: 0, name: 'anterior.pdf' }],
    categoryId: 'category',
    category: { id: 'category', name: 'Categoria', color: 'var(--primary)', parentId: null },
    costCenterId: null,
    costCenter: null,
    accountId: 'account',
    account: { id: 'account', name: 'Caixa', chargeProvider: null, chargeEnabled: false },
    matterId: null,
    matter: null,
    recurringMonthly: false,
    recurrenceGroupId: null,
    transferId: null,
    billId: null,
    status: 'pending',
    isTransfer: false,
    chargeExternalId: null,
    chargeStatus: null,
    chargeUrl: null,
    boletoUrl: null,
    identificationField: null,
    pixPayload: null,
  };
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/financial/entries/entry') return entry as never;
    if (url === '/financial/accounts') return [{ ...entry.account, isActive: true }] as never;
    if (url === '/financial/categories')
      return { items: [{ ...entry.category, allowsEntries: true, status: 'ACTIVE' }] } as never;
    return [] as never;
  });
  vi.spyOn(api, 'upload').mockImplementation(async () => {
    entry = {
      ...entry,
      attachments: [...entry.attachments!, { id: 'new-file', index: 1, name: 'comprovante.pdf' }],
    };
    return entry as never;
  });
  vi.spyOn(api, 'put').mockImplementation(async () => entry as never);
});
afterEach(() => {
  cleanup();
  closeDocumentViewer();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

async function setup(direction: 'IN' | 'OUT' = 'IN') {
  entry.direction = direction;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  const onClose = vi.fn();
  const onSaved = vi.fn();
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <FeedbackProvider>
          <EntryFormModal
            kind={direction === 'IN' ? 'FINANCIAL_IN' : 'FINANCIAL_OUT'}
            context={{ editId: 'entry', onSaved }}
            onClose={onClose}
          />
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const zone = await screen.findByRole('button', { name: /Arraste os documentos aqui/ });
  await waitFor(() =>
    expect((screen.getByRole('textbox', { name: 'Descrição' }) as HTMLInputElement).value).toBe('Lançamento'),
  );
  return {
    zone,
    file: new File(['comprovante'], 'comprovante.pdf', { type: 'application/pdf' }),
    onClose,
    onSaved,
  };
}

it.each(['IN', 'OUT'] as const)(
  'envia anexos imediatamente ao editar %s, sem salvar os demais campos',
  async (direction) => {
    const { zone, file, onClose, onSaved } = await setup(direction);
    if (direction === 'IN')
      fireEvent.change(zone.querySelector('input[type="file"]')!, { target: { files: [file] } });
    else fireEvent.drop(zone, { dataTransfer: { files: [file] } });
    await screen.findByRole('button', { name: 'comprovante.pdf' });
    expect(api.upload).toHaveBeenCalledWith('/financial/entries/entry/attachments', expect.any(FormData));
    expect((vi.mocked(api.upload).mock.calls[0][1] as FormData).getAll('files')).toEqual([file]);
    expect(api.put).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'anterior.pdf' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(onSaved).toHaveBeenCalledWith(
      expect.objectContaining({
        attachments: expect.arrayContaining([expect.objectContaining({ name: 'comprovante.pdf' })]),
      }),
    );
  },
);

it('permite reenviar após falha sem perder alterações do lançamento', async () => {
  const { zone, file, onClose } = await setup();
  vi.mocked(api.upload).mockRejectedValueOnce(new ApiError(503, 'UPLOAD_FAILED', 'Falha no envio'));
  fireEvent.change(screen.getByRole('textbox', { name: 'Descrição' }), {
    target: { value: 'Descrição alterada' },
  });
  fireEvent.drop(zone, { dataTransfer: { files: [file] } });
  await screen.findByText('Falha no envio');
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.drop(await screen.findByRole('button', { name: /Arraste os documentos aqui/ }), {
    dataTransfer: { files: [file] },
  });
  await screen.findByRole('button', { name: 'comprovante.pdf' });
  expect((screen.getByRole('textbox', { name: 'Descrição' }) as HTMLInputElement).value).toBe(
    'Descrição alterada',
  );
  expect(api.upload).toHaveBeenCalledTimes(2);
});

it('não reenvia documentos ao tentar salvar novamente os outros campos', async () => {
  const { zone, file, onClose } = await setup();
  vi.mocked(api.put).mockRejectedValueOnce(new ApiError(503, 'SAVE_FAILED', 'Falha na edição'));
  fireEvent.drop(zone, { dataTransfer: { files: [file] } });
  await screen.findByRole('button', { name: 'comprovante.pdf' });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await screen.findByText('Falha na edição');
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  expect(api.upload).toHaveBeenCalledTimes(1);
  expect(api.put).toHaveBeenCalledTimes(2);
});

it('exige confirmação para excluir e mantém o download', async () => {
  const { onClose } = await setup();
  const download = vi.spyOn(api, 'download').mockResolvedValue(undefined);
  const remove = vi.spyOn(api, 'del').mockImplementation(async () => {
    entry = { ...entry, attachments: [] };
    return entry as never;
  });
  // O nome abre o PDF no visualizador do app; o download fica no botão Baixar da linha.
  fireEvent.click(screen.getByRole('button', { name: 'anterior.pdf' }));
  expect(getCurrentDocument()?.name).toBe('anterior.pdf');
  expect(download).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Baixar anterior.pdf' }));
  await waitFor(() =>
    expect(download).toHaveBeenCalledWith(
      '/financial/entries/entry/attachments/old-file',
      undefined,
      'anterior.pdf',
    ),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Excluir anterior.pdf' }));
  const dialog = await screen.findByRole('dialog', { name: 'Excluir documento?' });
  expect(remove).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Excluir mesmo assim' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: 'anterior.pdf' })).toBeNull());
  expect(remove).toHaveBeenCalledWith('/financial/entries/entry/attachments/old-file');
  expect(onClose).not.toHaveBeenCalled();
  expect(api.put).not.toHaveBeenCalled();
});

it('bloqueia salvar e fechar enquanto o documento está sendo enviado', async () => {
  const { zone, file, onClose } = await setup();
  let finish!: (value: never) => void;
  vi.mocked(api.upload).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  fireEvent.drop(zone, { dataTransfer: { files: [file] } });
  await waitFor(() =>
    expect((screen.getByRole('button', { name: 'Salvar' }) as HTMLButtonElement).disabled).toBe(true),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
  expect(onClose).not.toHaveBeenCalled();
  finish(entry as never);
  await waitFor(() =>
    expect((screen.getByRole('button', { name: 'Salvar' }) as HTMLButtonElement).disabled).toBe(false),
  );
});
