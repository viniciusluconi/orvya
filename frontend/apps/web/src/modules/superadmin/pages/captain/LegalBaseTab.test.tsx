import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api, ApiError } from '@/lib/api';
import fixtures from '@/test/fixtures/superadmin.json';
import { LegalBaseTab } from './LegalBaseTab';

vi.mock('@/lib/auth', () => ({ useMe: () => fixtures.me }));
const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

const version = (n: number, extra: object = {}) => ({
  id: `v${n}`,
  version: n,
  label: null,
  baseDate: '2026-12-23',
  isActive: false,
  fileName: `base-v${n}.md`,
  sectionCount: 139,
  verifyCount: 0,
  verifySections: 0,
  tokens: 100000,
  coreTokens: 9000,
  warnings: [],
  activatedAt: null,
  createdAt: '2026-12-23T12:00:00.000Z',
  leftOut: [],
  ...extra,
});
const settings = { budget: 6000, deepBudget: 24000, deepFull: false, triageBudget: 2000 };

it('antes de ativar, diz as seções que não cabem e o orçamento que resolve', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    versions: [
      version(2, {
        leftOut: [
          {
            use: 'Triagem de publicações (automática e pelo botão)',
            setting: 'triageBudget',
            budget: 2000,
            needed: 4441,
            sections: ['4.1 Contagem de prazos'],
          },
          {
            use: 'Conversa: Calcular prazo',
            setting: 'budget',
            budget: 6000,
            needed: 6813,
            sections: ['4.2 Prazos em espécie'],
          },
        ],
      }),
      version(1, { isActive: true }),
    ],
    settings,
    defaults: settings,
  });
  const post = vi.spyOn(api, 'post');
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <FeedbackProvider>
          <LegalBaseTab />
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Ativar' }));
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByText(/4\.1 Contagem de prazos/)).toBeTruthy();
  expect(
    within(dialog).getByText(
      /deixe Pergunta comum em pelo menos 6\.813 e Triagem de publicações em pelo menos 4\.441/,
    ),
  ).toBeTruthy();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(post).not.toHaveBeenCalled();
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
