import { afterEach, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../core/prisma.service';
import { DjenPublicationProvider } from './djen.provider';
import { forEachCommunicationPage, type DjenCommunication } from './engine/server/cnj/djen';
import type { SearchApiService } from './search-api.service';
import { captureHarness, captureSearch, storedPublication } from './lote03-captura-harness';

vi.mock('./engine/server/operationLease', () => ({
  withOperationLease: async (_name: string, _options: unknown, task: (lease: unknown) => Promise<unknown>) => task({}),
}));
vi.mock('../publications/publications.service', () => ({ linkPublicationsToMatters: vi.fn(async () => 0) }));
vi.mock('./engine/server/cnj/djen', async (original) => ({
  ...(await original<typeof import('./engine/server/cnj/djen')>()),
  forEachCommunicationPage: vi.fn(),
}));
afterEach(() => vi.clearAllMocks());

const communication = (extra: Partial<DjenCommunication>): DjenCommunication => ({
  id: 1, hash: '', availableAt: '2026-12-10', court: 'TJSP', communicationType: 'Intimação', documentType: null, organ: '', organId: null,
  text: 'Intimação', processNumber: '00000010120268260100', processNumberMasked: '', className: null, classCode: null, numeroComunicacao: null,
  medium: 'D', link: null, active: true, canceled: false, canceledAt: null, cancelReason: null, recipients: [], lawyers: [], ...extra,
});

/** Leitura com o provedor de verdade e as páginas do DJEN simuladas. */
function capture(items: DjenCommunication[], stored = [] as ReturnType<typeof storedPublication>[]) {
  vi.mocked(forEachCommunicationPage).mockImplementation(async (_query, _options, onPage) => onPage(items));
  const provider = new DjenPublicationProvider({} as SearchApiService, {} as PrismaService);
  return captureHarness([captureSearch('a')], (...args) => provider.fetchNew(...args), stored);
}

it('publicação cancelada no DJEN depois de capturada é marcada com a data e o motivo e volta à fila de avisos', async () => {
  const stored = storedPublication({ id: 'djen_t1:1', status: 'ASSIGNED', alertUserIds: ['u1'] });
  const { service, table } = capture(
    [communication({ active: false, canceled: true, canceledAt: '2026-12-11T09:30:00', cancelReason: 'Publicada em duplicidade' })],
    [stored],
  );
  expect(await service.capture()).toMatchObject({ added: 0, synced: ['a'] });
  expect(table.size).toBe(1);
  expect(stored).toMatchObject({
    status: 'ASSIGNED', canceledAt: new Date('2026-12-11T12:00:00-03:00'), cancelReason: 'Publicada em duplicidade', alertPending: true,
  });
  // A releitura seguinte ainda a traz como cancelada: não avisa de novo.
  stored.alertPending = false;
  await service.capture();
  expect(stored.alertPending).toBe(false);
});

it('cancelada antes de ser capturada não entra, e a excluída pelo escritório não é tocada', async () => {
  const excluded = storedPublication({ id: 'djen_t1:2', status: 'EXCLUDED' });
  const { service, table } = capture(
    [communication({ id: 1, canceled: true, active: false }), communication({ id: 2, canceled: true, active: false })],
    [excluded],
  );
  await service.capture();
  expect([...table.keys()]).toEqual(['djen_t1:2']);
  expect(excluded).toMatchObject({ canceledAt: null, alertPending: false });
});
