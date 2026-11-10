import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import { OperationModal } from './components';

vi.mock('@/lib/api', async (original) => ({ ...(await original<object>()), api: { get: vi.fn() } }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it.each([
  ['SUCCEEDED', 'success', 'Operação concluída.'],
  ['REJECTED', 'warning', 'A operação foi recusada. Revise os avisos.'],
  ['FAILED', 'error', 'Não foi possível concluir a operação.'],
] as const)('anuncia %s uma vez, mesmo após atualizar os dados', async (status, tone, message) => {
  const op = {
    id: 'operation-1',
    status: 'QUEUED',
    kind: 'DOCKER_PULL',
    target: 'image',
    actor: null,
    createdAt: new Date().toISOString(),
    durationMs: null,
    output: null,
    error: null,
  };
  vi.mocked(api.get).mockResolvedValue(op);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const done = vi.fn();
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <OperationModal id={op.id} onClose={() => {}} onDone={done} />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  await screen.findByText('Em execução...');
  // Enquanto a operação roda, o aviso "processando" fica aberto; o desfecho substitui o mesmo aviso.
  await waitFor(() => expect(document.querySelector('[data-sonner-toast][data-type="loading"]')?.textContent).toContain('em execução'));
  vi.mocked(api.get).mockResolvedValue({ ...op, status });
  await act(async () => {
    client.setQueryData(['ops', 'operation', op.id], { ...op, status });
  });
  await screen.findByText(message);
  expect(document.querySelector(`[data-sonner-toast][data-type="${tone}"]`)?.textContent).toContain(message);
  await act(async () => {
    await client.refetchQueries({ queryKey: ['ops', 'operation', op.id] });
  });
  await waitFor(() => expect(done).toHaveBeenCalledOnce());
  expect(document.querySelectorAll(`[data-sonner-toast][data-type="${tone}"]`)).toHaveLength(1);
  expect(document.querySelector('[data-sonner-toast][data-type="loading"]')).toBeNull();
  client.clear();
});

it('fechar o acompanhamento com a operação em execução encerra o aviso "processando"', async () => {
  const op = { id: 'operation-2', status: 'RUNNING', kind: 'DOCKER_PULL', target: 'image', actor: null, createdAt: new Date().toISOString(), durationMs: null, output: null, error: null };
  vi.mocked(api.get).mockResolvedValue(op);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const view = (id: string | null) => (
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <OperationModal id={id} onClose={() => {}} />
      </FeedbackProvider>
    </QueryClientProvider>
  );
  const { rerender } = render(view(op.id));
  await screen.findByText('Em execução...');
  await waitFor(() => expect(document.querySelector('[data-sonner-toast][data-type="loading"]')).not.toBeNull());
  rerender(view(null));
  await screen.findByText('A operação continua em execução. Acompanhe pelo histórico de operações.');
  expect(document.querySelector('[data-sonner-toast][data-type="loading"]')).toBeNull();
  client.clear();
});
