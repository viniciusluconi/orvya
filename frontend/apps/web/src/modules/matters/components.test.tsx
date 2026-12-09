import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useJobPolling, type JobStatus } from './components';
const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@/lib/api', () => ({ api: { get } }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
const updating = {
  running: 'Atualizando processos',
  done: ['processo atualizado', 'processos atualizados'] as [string, string],
};
const status = (id: string, state = 'completed'): JobStatus => ({
  id,
  state,
  progress: 100,
  failedReason: state === 'failed' ? 'Falha no lote' : null,
  result:
    state === 'failed'
      ? null
      : { total: 500, done: 499, failed: 1, errors: [{ id: `${id}-failed`, message: 'Sem permissão' }] },
});

it('aguarda todos os lotes e soma os resultados sem concluir a ação após o primeiro', async () => {
  get.mockResolvedValueOnce(status('a')).mockResolvedValueOnce(status('b'));
  const onDone = vi.fn();
  const { result } = renderHook(() => useJobPolling(onDone));
  act(() => result.current.start(['a', 'b'], updating));
  await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
  expect(get.mock.calls.map(([path]) => path)).toEqual(['/jobs/a', '/jobs/b']);
  expect(onDone.mock.calls[0][0].result).toEqual({
    total: 1000,
    done: 998,
    failed: 2,
    errors: [status('a').result!.errors[0], status('b').result!.errors[0]],
  });
  expect(result.current.running).toBeNull();
});

it('preserva o erro de um lote anterior e acompanha os lotes restantes', async () => {
  get.mockResolvedValueOnce(status('a', 'failed')).mockResolvedValueOnce(status('b'));
  const onDone = vi.fn();
  const { result } = renderHook(() => useJobPolling(onDone));
  act(() => result.current.start(['a', 'b'], updating));
  await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
  expect(onDone.mock.calls[0][0]).toMatchObject({ state: 'failed', failedReason: 'Falha no lote' });
  expect(get).toHaveBeenCalledTimes(2);
});

it('preserva os campos adicionais do resultado dos jobs individuais', async () => {
  const job = status('import');
  const full = { ...job, result: { ...job.result!, pendingMovements: 4 } };
  get.mockResolvedValue(full);
  const onDone = vi.fn();
  const { result } = renderHook(() => useJobPolling(onDone));
  act(() =>
    result.current.start('import', {
      running: 'Importando processos',
      done: ['processo importado', 'processos importados'],
    }),
  );
  await waitFor(() => expect(onDone).toHaveBeenCalledWith(full));
});
