import { describe, expect, it, vi } from 'vitest';
import { collectCursorResults, collectNumberedResults, runBulkItems, runIdBatches } from './bulkSelection';

describe('seleção de todos os resultados', () => {
  it('percorre os cursores até incluir os itens das páginas não carregadas', async () => {
    const fetchPage = vi.fn(async (cursor?: string) =>
      cursor
        ? { items: [{ id: 'c' }], nextCursor: null }
        : { items: [{ id: 'a' }, { id: 'b' }], nextCursor: 'next' },
    );
    expect(await collectCursorResults(fetchPage, new AbortController().signal)).toEqual([
      { id: 'a' },
      { id: 'b' },
      { id: 'c' },
    ]);
    expect(fetchPage.mock.calls).toEqual([[undefined], ['next']]);
  });

  it('usa o total e o tamanho de página devolvidos pelo servidor na paginação numerada', async () => {
    const fetchPage = vi.fn(async (page: number) => ({ items: [page], total: 3, pageSize: 1 }));
    expect(await collectNumberedResults(fetchPage, new AbortController().signal)).toEqual([1, 2, 3]);
  });

  it('não retorna seleção parcial quando uma página falha', async () => {
    const fetchPage = vi
      .fn()
      .mockResolvedValueOnce({ items: ['a'], nextCursor: 'next' })
      .mockRejectedValueOnce(new Error('offline'));
    await expect(collectCursorResults(fetchPage, new AbortController().signal)).rejects.toThrow('offline');
  });

  it('interrompe a busca se o usuário alterar os filtros e evita cursores repetidos', async () => {
    const controller = new AbortController();
    const fetchPage = vi.fn(async () => {
      controller.abort();
      return { items: ['a'], nextCursor: 'next' };
    });
    await expect(collectCursorResults(fetchPage, controller.signal)).rejects.toThrow();
    expect(fetchPage).toHaveBeenCalledTimes(1);
    await expect(
      collectCursorResults(async () => ({ items: [], nextCursor: 'same' }), new AbortController().signal),
    ).rejects.toThrow('A lista mudou');
  });

  it('divide ações grandes e preserva os IDs dos lotes que falharam', async () => {
    const ids = Array.from({ length: 205 }, (_, i) => String(i));
    const run = vi.fn(async (batch: string[]) => {
      if (batch[0] === '100') throw new Error('offline');
      return batch;
    });
    const progress = vi.fn();
    const result = await runIdBatches(ids, 100, run, progress);
    expect(run.mock.calls.map(([batch]) => batch.length)).toEqual([100, 100, 5]);
    expect(result.results.flat()).toEqual([...ids.slice(0, 100), ...ids.slice(200)]);
    expect(result.sizes).toEqual([100, 5]);
    expect(result.failed).toEqual(ids.slice(100, 200));
    expect(progress.mock.calls).toEqual([
      [100, 205],
      [200, 205],
      [205, 205],
    ]);
  });

  it('executa cada registro uma vez, limita a concorrência e continua depois de uma falha', async () => {
    let active = 0;
    let peak = 0;
    const run = vi.fn(async (id: string) => {
      active++;
      peak = Math.max(peak, active);
      await Promise.resolve();
      active--;
      if (id === 'b') throw new Error('Sem permissão');
    });
    const progress = vi.fn();
    const result = await runBulkItems(['a', 'b', 'c', 'd', 'e', 'f', 'a'], run, progress);
    expect(run).toHaveBeenCalledTimes(6);
    expect(progress.mock.calls).toEqual([
      [3, 6],
      [6, 6],
    ]);
    expect(peak).toBeLessThanOrEqual(3);
    expect(new Set(result.succeeded)).toEqual(new Set(['a', 'c', 'd', 'e', 'f']));
    expect(result.failed).toEqual([
      { id: 'b', error: expect.objectContaining({ message: 'Sem permissão' }) },
    ]);
  });
});
