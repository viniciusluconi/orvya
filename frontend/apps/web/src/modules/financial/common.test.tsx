import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { SettleDialog } from './common';

vi.mock('./api', () => ({
  useAccounts: () => ({ data: [{ id: 'account', name: 'Caixa', isActive: true }] }),
}));
const clients: QueryClient[] = [];
beforeEach(() => {
  vi.spyOn(api, 'get').mockResolvedValue({ attachments: [] });
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});
async function setup(confirm = vi.fn().mockResolvedValue(undefined)) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <FeedbackProvider>
          <SettleDialog
            title="Marcar como paga"
            entryId="entry"
            defaultAccountId="account"
            onConfirm={confirm}
            onClose={vi.fn()}
          />
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const zone = await screen.findByRole('button', { name: /Arraste os documentos aqui/ });
  return { confirm, zone, file: new File(['comprovante'], 'comprovante.pdf', { type: 'application/pdf' }) };
}
it('envia documentos imediatamente e bloqueia a baixa enquanto o envio está pendente', async () => {
  let finish!: (value: never) => void;
  const upload = vi.spyOn(api, 'upload').mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const { confirm, zone, file } = await setup();
  fireEvent.drop(zone, { dataTransfer: { files: [file] } });
  await waitFor(() => expect(upload).toHaveBeenCalledTimes(1));
  fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
  expect(confirm).not.toHaveBeenCalled();
  finish({ attachments: [{ id: 'file', index: 0, name: 'comprovante.pdf' }] } as never);
  await waitFor(() =>
    expect((screen.getByRole('button', { name: 'Confirmar' }) as HTMLButtonElement).disabled).toBe(false),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
  await waitFor(() =>
    expect(confirm).toHaveBeenCalledWith({ date: expect.any(String), accountId: 'account' }),
  );
});
it('não reenvia o anexo quando somente a baixa precisa de nova tentativa', async () => {
  const upload = vi
    .spyOn(api, 'upload')
    .mockResolvedValue({ attachments: [{ id: 'file', index: 0, name: 'comprovante.pdf' }] });
  const confirm = vi.fn().mockRejectedValueOnce(new Error('Falha na baixa')).mockResolvedValue(undefined);
  const { zone, file } = await setup(confirm);
  fireEvent.change(zone.querySelector('input[type="file"]')!, { target: { files: [file] } });
  await waitFor(() => expect(upload).toHaveBeenCalledTimes(1));
  await waitFor(() =>
    expect((screen.getByRole('button', { name: 'Confirmar' }) as HTMLButtonElement).disabled).toBe(false),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
  await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
  fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
  await waitFor(() => expect(confirm).toHaveBeenCalledTimes(2));
  expect(upload).toHaveBeenCalledTimes(1);
});
it('avisa quando a data da baixa está no futuro, sem impedir', async () => {
  const { confirm } = await setup();
  const warning = /está no futuro, mas o valor já entra no saldo de hoje/;
  expect(screen.queryByText(warning)).toBeNull();
  const field = screen.getByRole('textbox', { name: 'Data' });
  fireEvent.change(field, { target: { value: '05/01/2062' } });
  fireEvent.blur(field);
  expect(await screen.findByText(warning)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
  await waitFor(() => expect(confirm).toHaveBeenCalledWith({ date: '2062-01-05', accountId: 'account' }));
});
