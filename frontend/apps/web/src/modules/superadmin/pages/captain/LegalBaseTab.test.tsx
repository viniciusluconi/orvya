import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api, ApiError } from '@/lib/api';
import fixtures from '@/test/fixtures/superadmin.json';
import { LegalBaseTab } from './LegalBaseTab';

vi.mock('@/lib/auth', () => ({ useMe: () => fixtures.me }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('arquivo da base jurídica recusado mostra o motivo', async () => {
  const settings = { budget: 8000, deepBudget: 20000, deepFull: false, triageBudget: 3000 };
  vi.spyOn(api, 'get').mockResolvedValue({ versions: [], settings, defaults: settings } as never);
  vi.spyOn(api, 'upload').mockRejectedValue(
    new ApiError(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
      fieldErrors: [{ path: 'file', message: 'O arquivo precisa estar em UTF-8.' }],
    }),
  );
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <FeedbackProvider>
          <LegalBaseTab />
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  fireEvent.change(await screen.findByLabelText('Arquivo da base jurídica'), {
    target: { files: [new File(['# PARTE 0'], 'base.md', { type: 'text/markdown' })] },
  });
  expect(await screen.findByText('O arquivo precisa estar em UTF-8.')).toBeTruthy();
});
