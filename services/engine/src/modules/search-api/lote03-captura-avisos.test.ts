import { expect, it, vi } from 'vitest';
import type { RawPublication } from '../publications/publication.provider';
import { captureHarness, captureSearch, storedPublication } from './lote03-captura-harness';

vi.mock('./engine/server/operationLease', () => ({
  withOperationLease: async (_name: string, _options: unknown, task: (lease: unknown) => Promise<unknown>) => task({}),
}));
vi.mock('../publications/publications.service', () => ({ linkPublicationsToMatters: vi.fn(async () => 0) }));

const raw = (externalId: string): RawPublication => ({
  publishedAt: new Date('2026-12-10T15:00:00Z'), journal: 'TJSP', content: 'Intimação', cnjNumber: null, externalId,
});

it('a publicação entra na fila de avisos junto com a gravação, inclusive na primeira leitura', async () => {
  const { service, table, notify } = captureHarness([captureSearch('nova', { lastSyncAt: null })], async () => [raw('1'), raw('2')]);
  expect(await service.capture()).toMatchObject({ added: 2, synced: ['nova'] });
  expect([...table.values()].map((p) => [p.alertPending, p.alertUserIds])).toEqual([[true, ['u1']], [true, ['u1']]]);
  // Quem entrega é o Laravel, a partir do banco: um aviso que só existisse na resposta sumiria com a queda da rodada.
  expect(notify).not.toHaveBeenCalled();
});

it('publicação comum a duas pesquisas avisa os destinatários das duas, uma vez cada', async () => {
  const searches = [captureSearch('a', { recipientIds: ['u1', 'u2'] }), captureSearch('b', { recipientIds: ['u2', 'u3'] })];
  const { service, table } = captureHarness(searches, async () => [raw('1')]);
  await service.capture();
  const [publication] = table.values();
  expect(publication.alertUserIds).toEqual(['u1', 'u2', 'u3']);
  // Entregue pelo Laravel, a releitura dos últimos dias não a põe de volta na fila.
  publication.alertPending = false;
  await service.capture();
  expect(publication).toMatchObject({ alertPending: false, alertUserIds: ['u1', 'u2', 'u3'] });
});

it('a releitura não avisa de novo a publicação tratada nem a gravada antes da fila', async () => {
  const stored = [
    storedPublication({ id: 'djen_t1:1', status: 'ASSIGNED', alertUserIds: [] }),
    storedPublication({ id: 'djen_t1:2', alertUserIds: null }),
  ];
  const { service, table } = captureHarness([captureSearch('a')], async () => [raw('1'), raw('2')], stored);
  await service.capture();
  expect([...table.values()].map((p) => p.alertPending)).toEqual([false, false]);
});
