import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DjenError } from './engine/server/cnj/djen';
import { captureHarness, captureSearch } from './lote03-captura-harness';

vi.mock('./engine/server/operationLease', () => ({
  withOperationLease: async (_name: string, _options: unknown, task: (lease: unknown) => Promise<unknown>) => task({}),
}));
vi.mock('../publications/publications.service', () => ({ linkPublicationsToMatters: vi.fn(async () => 0) }));
beforeEach(() => vi.useFakeTimers({ now: new Date('2026-12-16T11:00:00Z') }));
afterEach(() => vi.useRealTimers());

const four = () => ['a', 'b', 'c', 'd'].map((id) => captureSearch(id));

it('pausa pedida pelo DJEN no meio da rodada: espera e lê as pesquisas que faltam', async () => {
  let pausedUntil = 0;
  const read: string[] = [];
  const { service } = captureHarness(four(), async (search) => {
    // O 429 chega na segunda pesquisa e vale para todas por 60 segundos.
    if (search.id === 'b' && !pausedUntil) pausedUntil = Date.now() + 60_000;
    if (Date.now() < pausedUntil) throw new DjenError('PAUSED', undefined, pausedUntil - Date.now());
    read.push(search.id);
    return [];
  });
  const round = service.capture();
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  expect(await round).toMatchObject({ synced: ['a', 'b', 'c', 'd'], failed: [] });
  expect(read).toEqual(['a', 'b', 'c', 'd']);
});

it('pausa que não termina não prende a rodada além do prazo', async () => {
  const { service } = captureHarness(four(), async () => {
    throw new DjenError('PAUSED', undefined, 5 * 60_000);
  });
  const startedAt = Date.now();
  let finishedAt = 0;
  const round = service.capture().then((result) => {
    finishedAt = Date.now();
    return result;
  });
  await vi.advanceTimersByTimeAsync(60 * 60_000);
  expect(await round).toMatchObject({ synced: [], failed: ['a', 'b', 'c', 'd'] });
  expect(finishedAt - startedAt).toBeLessThanOrEqual(15 * 60_000);
});

it('começa pelas pesquisas lidas há mais tempo, com as nunca lidas na frente', async () => {
  const { service, findMany } = captureHarness(four(), async () => []);
  await service.capture();
  expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ orderBy: [{ lastSyncAt: { sort: 'asc', nulls: 'first' } }, { id: 'asc' }] }));
});
