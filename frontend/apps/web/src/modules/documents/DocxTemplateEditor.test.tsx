import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api, ApiError } from '@/lib/api';
import DocxTemplateEditor from './DocxTemplateEditor';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('mostra o motivo do servidor quando o arquivo Word é recusado, e não só "Revise os campos indicados"', async () => {
  const upload = vi.spyOn(api, 'upload').mockRejectedValue(
    new ApiError(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
      fieldErrors: [{ path: 'file', message: 'Não foi possível ler este arquivo .docx.' }],
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <DocxTemplateEditor template={null} onClose={vi.fn()} />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  const input = (await screen.findByRole('dialog')).querySelector<HTMLInputElement>(
    'input[data-slot="file-drop-input"]',
  )!;
  fireEvent.change(input, {
    target: {
      files: [
        new File(['PK'], 'procuracao.docx', {
          type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        }),
      ],
    },
  });
  await waitFor(() =>
    expect(upload).toHaveBeenCalledWith('/document-templates/validate', expect.any(FormData)),
  );
  // No campo do arquivo e no aviso.
  await waitFor(() =>
    expect(screen.getAllByText('Não foi possível ler este arquivo .docx.').length).toBeGreaterThanOrEqual(2),
  );
  expect(screen.queryByText('Revise os campos indicados')).toBeNull();
  client.clear();
});
