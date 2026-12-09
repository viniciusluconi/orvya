import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api, ApiError } from '@/lib/api';
import { BulkPublicationActivities } from './BulkPublicationActivities';

vi.mock('./AssignModal', () => ({
  AssignModal: ({ publication, title, onDone }: any) => (
    <div>
      <h2>{title}</h2>
      <p>{publication.matter.id}</p>
      <button onClick={onDone}>Concluir revisão</button>
    </div>
  ),
}));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('carrega publicações de todas as páginas, mantém o processo próprio e permite pular as que falham', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.spyOn(api, 'get').mockImplementation((async (path: string) => {
    if (path === '/publications/b') throw new ApiError(404, 'NOT_FOUND', 'Publicação indisponível.');
    const id = path.split('/').pop();
    return { id, matter: { id: `matter-${id}` } };
  }) as typeof api.get);
  const processed = vi.fn(),
    close = vi.fn();
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <BulkPublicationActivities ids={['a', 'b', 'c']} onProcessed={processed} onClose={close} />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  await screen.findByText('matter-a');
  fireEvent.click(screen.getByRole('button', { name: 'Concluir revisão' }));
  await screen.findByRole('button', { name: 'Pular publicação' });
  expect(processed).toHaveBeenCalledWith('a');
  fireEvent.click(screen.getByRole('button', { name: 'Pular publicação' }));
  await screen.findByText('matter-c');
  fireEvent.click(screen.getByRole('button', { name: 'Concluir revisão' }));
  await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
  expect(processed.mock.calls.map(([id]) => id)).toEqual(['a', 'c']);
  client.clear();
});
