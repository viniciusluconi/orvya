import { afterEach, expect, it, vi } from 'vitest';
import type { AlertsService } from '../alerts/alerts.service';
import type { AuditService } from '../../core/audit.service';
import type { CryptoService } from '../../core/crypto.service';
import type { JobsService } from '../../core/jobs.service';
import type { PrismaService } from '../../core/prisma.service';
import { Errors } from '../../core/errors';
import { DjenPublicationProvider } from './djen.provider';
import type { SearchApiService } from './search-api.service';
import { PublicationCaptureService, captureSince } from './publication-capture.service';
import { forEachCommunicationPage } from './engine/server/cnj/djen';

vi.mock('./engine/server/operationLease', () => ({
  withOperationLease: async (_name: string, _options: unknown, task: (lease: unknown) => Promise<unknown>) => task({}),
}));
vi.mock('../publications/publications.service', () => ({ linkPublicationsToMatters: vi.fn(async () => 0) }));
vi.mock('./engine/server/cnj/djen', async (original) => ({
  ...(await original<typeof import('./engine/server/cnj/djen')>()),
  forEachCommunicationPage: vi.fn(),
}));
afterEach(() => vi.clearAllMocks());

const search = (id: string) => ({
  id, tenantId: 't1', kind: 'DIARIO', personKind: 'PF', name: 'Ana Ribeiro Prado', homonymRisk: false, oabNumber: '123456', oabUf: 'SP',
  cpf: null, scope: 'ALL', states: [], recipientIds: ['u1'], isActive: true, activeFrom: new Date('2026-10-01T00:00:00Z'),
  lastSyncAt: new Date('2026-11-10T00:00:00Z'), createdAt: new Date('2026-10-01T00:00:00Z'),
});

function capture(fetchNew: DjenPublicationProvider['fetchNew'], notify: () => Promise<number> = async () => 0) {
  const searches = [search('ok'), search('falha'), search('ocupada')];
  const updated: string[] = [];
  const tx = {
    $queryRaw: vi.fn(async () => []),
    publicationSearch: {
      findFirst: vi.fn(async ({ where }: { where: { id: string } }) => searches.find((s) => s.id === where.id) ?? null),
      updateMany: vi.fn(async ({ where }: { where: { id: string } }) => { updated.push(where.id); return { count: 1 }; }),
    },
    publication: { createMany: vi.fn(async ({ data }: { data: unknown[] }) => ({ count: data.length })), updateMany: vi.fn(async () => ({ count: 0 })) },
  };
  const prisma = {
    admin: { publicationSearch: { findMany: vi.fn(async () => searches) }, tenant: { findUnique: vi.fn(async () => ({ status: 'ACTIVE', deletedAt: null })) } },
    tx: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
  };
  const service = new PublicationCaptureService(
    prisma as unknown as PrismaService,
    { fetchNew } as unknown as DjenPublicationProvider,
    { log: vi.fn(async () => {}) } as unknown as AuditService,
    { sha256: (value: string) => value } as unknown as CryptoService,
    { notify: vi.fn(notify) } as unknown as AlertsService,
    { cron: () => {} } as unknown as JobsService,
  );
  return { service, updated };
}

it('devolve as pesquisas lidas e as que falharam, sem avançar a leitura das que falharam', async () => {
  const { service, updated } = capture(async (s) => {
    if (s.id === 'falha') throw Errors.upstream('DJEN indisponível.');
    if (s.id === 'ocupada') throw Errors.rule('BUSY', 'Pesquisa em andamento.');
    return [{ publishedAt: new Date('2026-11-10T15:00:00Z'), journal: 'TJSP', content: 'Intimação', cnjNumber: null, externalId: '1' }];
  });
  const result = await service.capture();
  expect(result).toEqual({ searches: 3, added: 1, synced: ['ok'], failed: ['falha'] });
  // Só a pesquisa lida avança `lastSyncAt`: a que falhou relê o mesmo período na próxima rodada.
  expect(updated).toEqual(['ok']);
});

it('falha no aviso de comunicação ilegível, depois de gravar, não marca a pesquisa como falha do DJEN', async () => {
  const notify = vi.fn(async (): Promise<number> => { throw new Error('fila de alertas indisponível'); });
  const { service, updated } = capture(
    async (_search, _since, hooks) => {
      hooks?.onUnreadable?.(['ilegível']);
      return [{ publishedAt: new Date('2026-11-10T15:00:00Z'), journal: 'TJSP', content: 'Intimação', cnjNumber: null, externalId: '1' }];
    },
    notify,
  );
  const result = await service.capture();
  expect(notify).toHaveBeenCalled();
  // As publicações e a marca de leitura já estavam gravadas: as três pesquisas contam como lidas.
  expect(result).toEqual({ searches: 3, added: 3, synced: ['ok', 'falha', 'ocupada'], failed: [] });
  expect(updated).toEqual(['ok', 'falha', 'ocupada']);
});

it('abrangência por estado consulta os tribunais do estado e os superiores', async () => {
  const findMany = vi.fn(async () => [{ code: 'TJSP' }, { code: 'TRESP' }, { code: 'STF' }, { code: 'STJ' }, { code: 'TST' }, { code: 'TSE' }, { code: 'STM' }, { code: 'MPSP' }, { code: 'TRF-3' }, { code: 'TRT-2' }, { code: 'TRT-15' }]);
  vi.mocked(forEachCommunicationPage).mockImplementation(async () => {});
  const provider = new DjenPublicationProvider({} as SearchApiService, { admin: { court: { findMany } } } as unknown as PrismaService);
  await provider.fetchNew({ id: 's', kind: 'DIARIO', name: 'Ana', oabNumber: '1', oabUf: 'SP', scope: 'ONE_STATE', states: ['SP'], personKind: 'PF' }, null);
  expect(findMany).toHaveBeenCalledWith({ where: { OR: [{ uf: { in: ['SP'] } }, { kind: 'SUPERIOR' }] }, select: { code: true } });
  const courts = vi.mocked(forEachCommunicationPage).mock.calls.map(([parameters]) => (parameters as { siglaTribunal?: string }).siglaTribunal);
  // O STF não é consultado no DJEN; órgãos fora da lista do DJEN (MP) ficam de fora.
  expect(courts).toEqual(['TJSP', 'TRE-SP', 'STJ', 'TST', 'TSE', 'STM', 'TRF3', 'TRT2', 'TRT15']);
});

it('OAB das boas-vindas: a primeira leitura pede ao DJEN os últimos 15 dias; as seguintes, os últimos 7', async () => {
  const now = new Date('2026-12-16T15:00:00Z');
  const activeFrom = new Date(now.getTime() - 15 * 86_400_000);
  expect(captureSince({ lastSyncAt: null, activeFrom })).toEqual(activeFrom);
  const lastSyncAt = new Date('2026-12-16T13:00:00Z');
  expect(captureSince({ lastSyncAt, activeFrom })).toEqual(new Date(lastSyncAt.getTime() - 7 * 86_400_000));
  // Nunca antes do início: logo depois da primeira leitura, a releitura de 7 dias fica dentro dos 15.
  expect(captureSince({ lastSyncAt: new Date(activeFrom.getTime() + 86_400_000), activeFrom })).toEqual(activeFrom);

  vi.useFakeTimers({ now, toFake: ['Date'] });
  try {
    vi.mocked(forEachCommunicationPage).mockImplementation(async () => {});
    const provider = new DjenPublicationProvider({} as SearchApiService, {} as PrismaService);
    await provider.fetchNew(
      { id: 's', kind: 'DIARIO', name: 'Ana', oabNumber: '12345', oabUf: 'SP', scope: 'ALL', states: [], personKind: 'PF' },
      captureSince({ lastSyncAt: null, activeFrom }),
    );
    const [parameters] = vi.mocked(forEachCommunicationPage).mock.calls[0];
    expect(parameters).toMatchObject({ numeroOab: '12345', ufOab: 'SP', dataDisponibilizacaoInicio: '2026-12-01', dataDisponibilizacaoFim: '2026-12-16' });
  } finally {
    vi.useRealTimers();
  }
});
