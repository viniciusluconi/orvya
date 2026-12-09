import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  jobRunningText,
  jobSummary,
  setBackgroundJobNotifier,
  useBackgroundJobs,
  useJobPolling,
  type BackgroundJobNotifier,
  type JobStatus,
} from './backgroundJobs';
const { get, ApiError } = vi.hoisted(() => ({
  get: vi.fn(),
  ApiError: class extends Error {
    constructor(public status: number) {
      super(`HTTP ${status}`);
    }
  },
}));
vi.mock('@/lib/api', () => ({ api: { get }, ApiError }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
  setBackgroundJobNotifier(null);
});
const status = (state: string, progress = 100): JobStatus => ({
  id: 'bulk',
  state,
  progress,
  failedReason: null,
  result: { total: 3, done: 3, failed: 0, errors: [] },
});
const closing = {
  running: 'Encerrando 3 processos',
  done: ['processo encerrado', 'processos encerrados'] as [string, string],
};
const notifier = () => ({ progress: vi.fn(), done: vi.fn() }) satisfies BackgroundJobNotifier;

it('a ação continua depois de sair da página e conclui no mesmo aviso', async () => {
  get.mockResolvedValueOnce(status('active', 40)).mockResolvedValue(status('completed'));
  const onDone = vi.fn();
  const host = notifier();
  setBackgroundJobNotifier(host);
  const page = renderHook(() => useJobPolling(onDone, { key: 'test.bulk', invalidate: [['matters']] }));
  act(() => page.result.current.start('bulk', closing, [3]));
  await waitFor(() => expect(page.result.current.progress).toBe(40));
  expect(jobRunningText(host.progress.mock.calls.at(-1)![0])).toBe('Encerrando 3 processos… 1 de 3');
  page.unmount();
  const shell = renderHook(() => useBackgroundJobs());
  expect(shell.result.current.map((job) => job.key)).toEqual(['test.bulk']);
  await waitFor(() => expect(host.done).toHaveBeenCalledOnce(), { timeout: 3000 });
  expect(onDone).not.toHaveBeenCalled();
  expect(host.done.mock.calls[0][0]).toMatchObject({
    key: 'test.bulk',
    running: 'Encerrando 3 processos',
    invalidate: [['matters']],
  });
  expect(host.done.mock.calls[0][2]).toBeUndefined();
  expect(shell.result.current).toEqual([]);
});

it('a página aberta escolhe o desfecho do aviso', async () => {
  get.mockResolvedValue(status('completed'));
  const host = notifier();
  setBackgroundJobNotifier(host);
  const page = renderHook(() =>
    useJobPolling(() => ({ tone: 'info', message: 'Pronto' }), { key: 'test.override' }),
  );
  act(() => page.result.current.start('bulk', closing));
  await waitFor(() => expect(host.done).toHaveBeenCalledOnce());
  expect(host.done.mock.calls[0][2]).toEqual({ tone: 'info', message: 'Pronto' });
});

it('a página que volta reencontra a ação pela chave', async () => {
  get.mockResolvedValue(status('active', 10));
  const first = renderHook(() => useJobPolling(vi.fn(), { key: 'test.return' }));
  act(() => first.result.current.start('bulk', { ...closing, running: 'Ativando processos' }));
  first.unmount();
  const again = renderHook(() => useJobPolling(vi.fn(), { key: 'test.return' }));
  await waitFor(() => expect(again.result.current.running?.label).toBe('Ativando processos'));
});

it('um job que não existe mais (404) sai do registro e encerra o acompanhamento', async () => {
  get.mockRejectedValue(new ApiError(404));
  const onDone = vi.fn();
  const page = renderHook(() => useJobPolling(onDone, { key: 'test.gone' }));
  act(() => page.result.current.start('gone', closing));
  await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
  expect(onDone.mock.calls[0][0]).toMatchObject({ state: 'failed' });
  expect(page.result.current.running).toBeNull();
  expect(get.mock.calls.filter(([path]) => path === '/jobs/gone')).toHaveLength(1);
});

it('avisa a falha de um job removido mesmo depois de sair da página', async () => {
  let reject!: (error: Error) => void;
  get.mockImplementationOnce(
    () =>
      new Promise((_resolve, fail) => {
        reject = fail;
      }),
  );
  const onDone = vi.fn();
  const host = notifier();
  setBackgroundJobNotifier(host);
  const page = renderHook(() => useJobPolling(onDone, { key: 'test.gone-away', invalidate: [['contacts']] }));
  act(() =>
    page.result.current.start('missing-away', {
      running: 'Contatos sendo atualizados',
      done: ['contato atualizado', 'contatos atualizados'],
    }),
  );
  page.unmount();
  await act(async () => {
    reject(new ApiError(404));
  });
  await waitFor(() => expect(host.done).toHaveBeenCalledOnce());
  expect(onDone).not.toHaveBeenCalled();
  expect(host.done.mock.calls[0]).toEqual([
    expect.objectContaining({ invalidate: [['contacts']] }),
    expect.objectContaining({ id: 'missing-away', state: 'failed' }),
    undefined,
  ]);
});

it('sem resposta do servidor por muito tempo, encerra o acompanhamento em vez de manter o "processando"', async () => {
  vi.useFakeTimers();
  get.mockRejectedValue(new TypeError('Failed to fetch'));
  const host = notifier();
  setBackgroundJobNotifier(host);
  const page = renderHook(() => useJobPolling(vi.fn(), { key: 'test.offline' }));
  act(() => page.result.current.start('offline', closing));
  for (let i = 0; i < 70 && !host.done.mock.calls.length; i++)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1200);
    });
  expect(host.done).toHaveBeenCalledOnce();
  expect(jobSummary(closing, host.done.mock.calls[0][1])).toMatchObject({ tone: 'warning' });
  expect(page.result.current.running).toBeNull();
});

it('resume sucesso, sucesso parcial e falha sem expor o motivo técnico', () => {
  const result = (done: number, failed: number) => ({
    total: done + failed,
    done,
    failed,
    errors: Array.from({ length: failed }, (_, i) => ({
      id: `${i}`,
      title: `Processo ${i}`,
      message: 'P2025: registro inexistente',
    })),
  });
  expect(jobSummary(closing, { ...status('completed'), result: result(50, 0) })).toEqual({
    tone: 'success',
    message: '50 processos encerrados com sucesso.',
  });
  expect(jobSummary(closing, { ...status('completed'), result: result(1, 0) }).message).toBe(
    '1 processo encerrado com sucesso.',
  );
  const partial = jobSummary(closing, { ...status('completed'), result: result(35, 15) });
  expect(partial).toMatchObject({
    tone: 'warning',
    message: '35 de 50 processos encerrados. 15 não puderam ser processados.',
  });
  expect(String(partial.description)).toContain('Processo 0');
  expect(String(partial.description)).not.toContain('P2025');
  const failed = jobSummary(closing, {
    ...status('failed'),
    result: null,
    failedReason: 'ECONNREFUSED 10.0.0.1:6379',
  });
  expect(failed.tone).toBe('error');
  expect(String(failed.message)).not.toContain('ECONNREFUSED');
});
