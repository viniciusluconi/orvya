import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import ResponsesPanel from './ResponsesPanel';

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
afterEach(() => {
  cleanup();
  client.clear();
  vi.restoreAllMocks();
});

it('02-2-21: aprovar a última pergunta da última página volta para a que ainda existe', async () => {
  let total = 51;
  vi.spyOn(api, 'get').mockImplementation((async (_path: string, query: { page: number }) => ({
    items: Array.from({ length: Math.min(25, Math.max(0, total - (query.page - 1) * 25)) }, (_, i) => ({
      id: `${query.page}-${i}`,
      question: `Pergunta ${query.page}-${i}`,
      answer: 'Resposta',
      status: 'PENDING',
    })),
    total,
    counts: { pending: total, approved: 0, rejected: 0 },
  })) as unknown as typeof api.get);
  vi.spyOn(api, 'post').mockImplementation((async () => void (total = 50)) as never);
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <ResponsesPanel assistantId="a1" />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  await screen.findByText('Pergunta 1-0');
  fireEvent.click(screen.getAllByRole('button', { name: /Página 3/i })[0]);
  await screen.findByText('Pergunta 3-0');
  fireEvent.click(screen.getByRole('button', { name: 'Aprovar' }));
  expect(await screen.findByText('Pergunta 2-0')).toBeTruthy();
  expect(screen.queryByText('Nada a revisar')).toBeNull();
});
