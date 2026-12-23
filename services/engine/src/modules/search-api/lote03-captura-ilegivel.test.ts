import { expect, it, vi } from 'vitest';
import type { NotifyInput } from '../alerts/alerts.service';
import { captureHarness, captureSearch } from './lote03-captura-harness';

vi.mock('./engine/server/operationLease', () => ({
  withOperationLease: async (_name: string, _options: unknown, task: (lease: unknown) => Promise<unknown>) => task({}),
}));
vi.mock('../publications/publications.service', () => ({ linkPublicationsToMatters: vi.fn(async () => 0) }));

it('comunicação ilegível no DJEN não some em silêncio: as legíveis entram e os destinatários são avisados, uma vez', async () => {
  let keys = ['k2', 'k1'];
  const { service, notify } = captureHarness([captureSearch('a')], async (_search, _since, hooks) => {
    hooks?.onUnreadable?.(keys);
    return [{ publishedAt: new Date('2026-12-10T15:00:00Z'), journal: 'TJSP', content: 'Intimação', cnjNumber: null, externalId: '1' }];
  });
  const notices = () => (notify.mock.calls as unknown as [string[], NotifyInput][]).filter(([, input]) => input.dedupeKey);
  expect(await service.capture()).toMatchObject({ added: 1, synced: ['a'], failed: [] });
  expect(notices()).toHaveLength(1);
  const [users, first] = notices()[0];
  expect(users).toEqual(['u1']);
  expect(first).toMatchObject({
    tenantId: 't1', category: 'PUBLICATION', prefKey: 'publications', email: true, important: true,
    title: '2 comunicações do DJEN não puderam ser lidas',
  });
  expect(first.body).toContain('Nome a');
  // A releitura encontra as mesmas, em outra ordem: mesma chave, e o Laravel não avisa de novo.
  keys = ['k1', 'k2'];
  await service.capture();
  expect(notices()[1][1].dedupeKey).toBe(first.dedupeKey);
});
