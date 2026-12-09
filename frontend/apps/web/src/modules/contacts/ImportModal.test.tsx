import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api, ApiError } from '@/lib/api';
import { ImportModal } from './ImportModal';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('mostra o motivo quando a planilha inteira é recusada', async () => {
  const message = 'Cabeçalho inválido. Use: nome,tipo,cliente,cpf_cnpj,email,telefone';
  const upload = vi.spyOn(api, 'upload').mockRejectedValue(
    new ApiError(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
      fieldErrors: [{ path: 'file', message }],
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <ImportModal onClose={vi.fn()} />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  const input = (await screen.findByRole('dialog')).querySelector<HTMLInputElement>(
    'input[data-slot="file-drop-input"]',
  )!;
  fireEvent.change(input, {
    target: {
      files: [new File(['name,email\nMaria,maria@teste.local\n'], 'contatos.csv', { type: 'text/csv' })],
    },
  });
  fireEvent.click(await screen.findByRole('button', { name: 'Importar' }));
  await waitFor(() => expect(upload).toHaveBeenCalledWith('/contacts/import', expect.any(FormData)));
  expect(await screen.findByText(message)).toBeTruthy();
  expect(screen.queryByText('Revise os campos indicados')).toBeNull();
  client.clear();
});
