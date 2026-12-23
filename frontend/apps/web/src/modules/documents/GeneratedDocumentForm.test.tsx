import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api, ApiError } from '@/lib/api';
import GeneratedDocumentForm from './GeneratedDocumentForm';

vi.mock('../billing/shared', async (original) => ({
  ...(await original<typeof import('../billing/shared')>()),
  useContextLinks: () => ({ link: null, client: null, responsible: { id: 'u1', label: 'Ana' } }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const MISSING = [
  { name: 'Email_pessoa', group: 'Pessoa — informações pessoais', label: 'Email' },
  { name: 'RG_pessoa', group: 'Pessoa — documentação', label: 'RG' },
];

function renderForm(missing: typeof MISSING | ApiError) {
  vi.spyOn(api, 'get').mockImplementation((async (path: string) =>
    path === '/document-templates'
      ? [{ id: 't1', title: 'Procuração', fileName: 'Procuração', storageKey: 'k', customVariables: [] }]
      : { pdfAvailable: true }) as typeof api.get);
  vi.spyOn(api, 'download').mockResolvedValue(undefined);
  const post = vi.spyOn(api, 'post').mockImplementation((async (path: string) => {
    if (path !== '/document-templates/generated-missing') return { id: 'd1', fileName: 'Procuração.docx' };
    if (missing instanceof ApiError) throw missing;
    return { missing };
  }) as typeof api.post);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <FeedbackProvider>
          <GeneratedDocumentForm kind="DOCUMENT_STANDARD" context={{}} onClose={vi.fn()} />
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return post;
}
const saved = (post: { mock: { calls: unknown[][] } }) =>
  post.mock.calls.filter(([path]) => path === '/documents/generated').length;

it('lista os campos sem dados antes de salvar e só gera depois da confirmação', async () => {
  const post = renderForm(MISSING);
  fireEvent.change(await screen.findByLabelText(/^Modelo/), { target: { value: 't1' } });
  fireEvent.click(screen.getByRole('button', { name: 'Gerar documento' }));
  expect(await screen.findByText('2 campos do modelo estão sem dados e vão sair em branco')).toBeTruthy();
  expect(screen.getByText('Pessoa — documentação: RG')).toBeTruthy();
  expect(saved(post)).toBe(0);
  fireEvent.click(screen.getByRole('button', { name: 'Gerar documento' }));
  await waitFor(() => expect(saved(post)).toBe(1));
});

it('sem campo vazio nem variável própria, gera direto', async () => {
  const post = renderForm([]);
  fireEvent.change(await screen.findByLabelText(/^Modelo/), { target: { value: 't1' } });
  fireEvent.click(screen.getByRole('button', { name: 'Gerar documento' }));
  await waitFor(() => expect(saved(post)).toBe(1));
});

it('gera mesmo quando a API ainda não tem a conferência dos campos', async () => {
  const post = renderForm(new ApiError(404, 'NOT_FOUND', 'Recurso não encontrado.'));
  fireEvent.change(await screen.findByLabelText(/^Modelo/), { target: { value: 't1' } });
  fireEvent.click(screen.getByRole('button', { name: 'Gerar documento' }));
  await waitFor(() => expect(saved(post)).toBe(1));
});

it('não gera sem avisar quando a conferência dos campos falha', async () => {
  const post = renderForm(new ApiError(500, 'INTERNAL', 'Não foi possível conferir os campos.'));
  fireEvent.change(await screen.findByLabelText(/^Modelo/), { target: { value: 't1' } });
  fireEvent.click(screen.getByRole('button', { name: 'Gerar documento' }));
  expect(await screen.findByText('Não foi possível conferir os campos.')).toBeTruthy();
  expect(saved(post)).toBe(0);
});
