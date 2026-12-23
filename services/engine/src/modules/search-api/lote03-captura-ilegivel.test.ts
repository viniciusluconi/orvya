import { expect, it, vi } from 'vitest';
import { captureHarness, captureSearch } from './lote03-captura-harness';

vi.mock('./engine/server/operationLease', () => ({
  withOperationLease: async (_name: string, _options: unknown, task: (lease: unknown) => Promise<unknown>) => task({}),
}));
vi.mock('../publications/publications.service', () => ({ linkPublicationsToMatters: vi.fn(async () => 0) }));

it('comunicação ilegível no DJEN não some em silêncio: as legíveis entram e cada ilegível é contada uma vez só', async () => {
  let keys = ['a', 'b', 'a'];
  const search = captureSearch('a');
  const { service } = captureHarness([search], async (_search, _since, hooks) => {
    if (keys.length) hooks?.onUnreadable?.(keys);
    return [{ publishedAt: new Date('2026-12-10T15:00:00Z'), journal: 'TJSP', content: 'Intimação', cnjNumber: null, externalId: '1' }];
  });
  expect(await service.capture()).toMatchObject({ added: 1, synced: ['a'], failed: [] });
  expect(search).toMatchObject({ unreadableKeys: ['a', 'b'], unreadablePending: 2 });

  // O aviso saiu. A releitura do período traz as mesmas, e depois só uma delas: nada a avisar.
  search.unreadablePending = 0;
  for (keys of [['b', 'a'], ['b'], []]) await service.capture();
  expect(search).toMatchObject({ unreadableKeys: ['a', 'b'], unreadablePending: 0 });

  // Uma nova, ao lado de outra já avisada: só ela conta, e soma à que ainda não saiu.
  keys = ['b', 'c'];
  await service.capture();
  keys = ['c', 'd'];
  await service.capture();
  expect(search).toMatchObject({ unreadableKeys: ['a', 'b', 'c', 'd'], unreadablePending: 2 });
});
