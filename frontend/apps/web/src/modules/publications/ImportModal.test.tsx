import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api, ApiError } from '@/lib/api';
import { ImportModal, importLineErrors } from './ImportModal';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const clients: QueryClient[] = [];
afterEach(() => clients.splice(0).forEach((client) => client.clear()));

function open() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <ImportModal onClose={vi.fn()} onDone={vi.fn()} />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByText('Colar conteúdo'));
  return (value: string) =>
    fireEvent.change(screen.getByLabelText('Conteúdo (CSV ou JSON)'), { target: { value } });
}

const invalidItems = (fieldErrors: { path: string; message: string }[]) =>
  new ApiError(422, 'VALIDATION_ERROR', 'Revise os campos indicados', { fieldErrors });

it('agrupa por linha os erros da lista JSON recusada inteira', () => {
  expect(
    importLineErrors(
      invalidItems([
        { path: 'items.2.content', message: 'Conteúdo muito curto' },
        { path: 'items.0.publishedAt', message: 'Obrigatório' },
        { path: 'items.2.cnjNumber', message: 'Número CNJ inválido' },
      ]),
    ),
  ).toEqual([
    { line: 1, message: 'publishedAt: Obrigatório' },
    { line: 3, message: 'content: Conteúdo muito curto; cnjNumber: Número CNJ inválido' },
  ]);
  expect(
    importLineErrors(
      new ApiError(422, 'IMPORT_INVALID', 'Nenhuma publicação válida para importar.', {
        errors: [{ line: 4, message: 'publishedAt: Data inválida' }],
      }),
    ),
  ).toEqual([{ line: 4, message: 'publishedAt: Data inválida' }]);
  expect(
    importLineErrors(invalidItems([{ path: 'csv', message: 'Informe o arquivo ou as publicações' }])),
  ).toBeNull();
});

it('lista o item inválido do JSON sem dizer que as demais foram salvas', async () => {
  const post = vi
    .spyOn(api, 'post')
    .mockRejectedValue(invalidItems([{ path: 'items.1.content', message: 'Conteúdo muito curto' }]));
  const type = open();
  type(
    JSON.stringify([
      { publishedAt: '2026-10-20', content: 'Publicação válida para importar.' },
      { publishedAt: '2026-10-21', content: 'curto' },
    ]),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Importar' }));
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
  expect(await screen.findByText('Linha 2: content: Conteúdo muito curto')).toBeTruthy();
  expect(
    screen.getByText('Nenhuma publicação foi importada. Corrija as linhas indicadas e importe de novo.'),
  ).toBeTruthy();
  expect(screen.queryByText(/As demais já foram salvas/)).toBeNull();
  expect(screen.getByRole('button', { name: 'Importar' })).toBeTruthy();
});

it('depois da importação parcial, a nova recusa troca a lista de linhas em vez de manter a anterior', async () => {
  const rejected = {
    publishedAt: '31/02/2026',
    journal: 'DJE',
    content: 'Publicação com data que não existe.',
    cnjNumber: null,
  };
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValueOnce({
      imported: 1,
      rejected: 1,
      errors: [{ line: 2, message: 'publishedAt: Data inválida (use AAAA-MM-DD ou DD/MM/AAAA)' }],
      rejectedItems: [rejected],
    })
    .mockRejectedValueOnce(
      invalidItems([
        { path: 'items.0.publishedAt', message: 'Data inválida (use AAAA-MM-DD ou DD/MM/AAAA)' },
      ]),
    );
  const type = open();
  type(
    'data;diario;conteudo;cnj\n20/10/2026;DJE;Publicação válida para importar.;\n31/02/2026;DJE;Publicação com data que não existe.;',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Importar' }));
  expect(
    await screen.findByText('Linha 2: publishedAt: Data inválida (use AAAA-MM-DD ou DD/MM/AAAA)'),
  ).toBeTruthy();
  expect(screen.getByText(/As demais já foram salvas/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Reimportar somente rejeitadas' }));
  await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
  expect(post.mock.calls[1][1]).toEqual({ items: [rejected] });
  expect(
    await screen.findByText('Linha 1: publishedAt: Data inválida (use AAAA-MM-DD ou DD/MM/AAAA)'),
  ).toBeTruthy();
  expect(screen.queryByText(/^Linha 2:/)).toBeNull();
});
