import { afterEach, expect, it, vi } from 'vitest';
import { quotaUsage } from './quota';

const { findMany } = vi.hoisted(() => ({ findMany: vi.fn() }));
vi.mock('../db', () => ({ db: { publicCollectionUse: { findMany } } }));
afterEach(() => { vi.useRealTimers(); vi.clearAllMocks(); });

it('mostra o mesmo consumo cobrado pela política, sem contar leituras reutilizadas', async () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-05T01:30:00Z'));
  findMany.mockResolvedValue([{ tenantId: 'a' }, { tenantId: 'a' }, { tenantId: 'b' }]);
  expect(await quotaUsage()).toEqual({ today: 3, offices: 2 });
  expect(findMany).toHaveBeenCalledWith({
    where: { source: 'JUSBR', reused: false, createdAt: { gte: new Date('2026-11-04T03:00:00Z') } },
    select: { tenantId: true },
  });
});
