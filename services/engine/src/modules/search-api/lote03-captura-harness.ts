import { vi } from 'vitest';
import type { AuditService } from '../../core/audit.service';
import type { CryptoService } from '../../core/crypto.service';
import type { JobsService } from '../../core/jobs.service';
import type { PrismaService } from '../../core/prisma.service';
import type { DjenPublicationProvider } from './djen.provider';
import { PublicationCaptureService } from './publication-capture.service';

export type StoredPublication = Record<string, unknown> & {
  id: string;
  status: string;
  canceledAt: Date | null;
  alertPending: boolean;
  /** Nulo: gravada antes da fila de avisos. */
  alertUserIds: string[] | null;
};
type Where = {
  id: string | { in: string[] };
  status?: string | { not: string };
  canceledAt?: null;
  NOT?: { alertUserIds: { has: string } };
};

export const storedPublication = (extra: Partial<StoredPublication>): StoredPublication => ({
  id: '', status: 'RECEIVED', canceledAt: null, alertPending: false, alertUserIds: null, ...extra,
});

export const captureSearch = (id: string, extra: Record<string, unknown> = {}) => ({
  id, tenantId: 't1', kind: 'DIARIO', personKind: 'PF', name: `Nome ${id}`, homonymRisk: false, oabNumber: '123456', oabUf: 'SP',
  cpf: null, scope: 'ALL', states: [], recipientIds: ['u1'], isActive: true, activeFrom: new Date('2026-10-01T00:00:00Z'),
  unreadableKeys: [] as string[], unreadablePending: 0,
  lastSyncAt: new Date('2026-11-10T00:00:00Z') as Date | null, createdAt: new Date('2026-10-01T00:00:00Z'), ...extra,
});

/** Captura com o DJEN e o banco simulados: a tabela de publicações vive entre as rodadas do mesmo teste. */
export function captureHarness(
  searches: ReturnType<typeof captureSearch>[],
  fetchNew: DjenPublicationProvider['fetchNew'],
  stored: StoredPublication[] = [],
) {
  const table = new Map(stored.map((row) => [row.id, row]));
  const matches = (row: StoredPublication, where: Where) =>
    (typeof where.id === 'string' ? row.id === where.id : where.id.in.includes(row.id)) &&
    (where.status === undefined || (typeof where.status === 'string' ? row.status === where.status : row.status !== where.status.not)) &&
    (where.canceledAt === undefined || row.canceledAt === null) &&
    // No PostgreSQL, a lista nula não satisfaz nem a condição nem a negação dela.
    (!where.NOT || (row.alertUserIds !== null && !row.alertUserIds.includes(where.NOT.alertUserIds.has)));
  const tx = {
    $queryRaw: vi.fn(async () => []),
    publicationSearch: {
      findFirst: vi.fn(async ({ where }: { where: { id: string } }) => searches.find((s) => s.id === where.id) ?? null),
      updateMany: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const search = searches.find((s) => s.id === where.id)!;
        const { unreadablePending, ...plain } = data as { unreadablePending?: { increment: number } };
        Object.assign(search, plain);
        search.unreadablePending += unreadablePending?.increment ?? 0;
        return { count: 1 };
      }),
    },
    publication: {
      createMany: vi.fn(async ({ data }: { data: { id: string }[] }) => {
        const fresh = data.filter((row) => !table.has(row.id));
        for (const row of fresh) table.set(row.id, storedPublication(row));
        return { count: fresh.length };
      }),
      updateMany: vi.fn(async ({ where, data }: { where: Where; data: Record<string, unknown> }) => {
        const rows = [...table.values()].filter((row) => matches(row, where));
        for (const row of rows) {
          const { alertUserIds, ...plain } = data as { alertUserIds?: { push: string } };
          Object.assign(row, plain);
          if (alertUserIds) row.alertUserIds = [...(row.alertUserIds ?? []), alertUserIds.push];
        }
        return { count: rows.length };
      }),
    },
  };
  const findMany = vi.fn(async () => [...searches]);
  const prisma = {
    admin: { publicationSearch: { findMany }, tenant: { findUnique: vi.fn(async () => ({ status: 'ACTIVE', deletedAt: null })) } },
    tx: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
  };
  const service = new PublicationCaptureService(
    prisma as unknown as PrismaService,
    { fetchNew } as unknown as DjenPublicationProvider,
    { log: vi.fn(async () => {}) } as unknown as AuditService,
    { sha256: (value: string) => value } as unknown as CryptoService,
    { cron: () => {} } as unknown as JobsService,
  );
  return { service, table, findMany };
}
