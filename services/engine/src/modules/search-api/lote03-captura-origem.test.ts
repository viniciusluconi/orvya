import { afterEach, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../core/prisma.service';
import { DjenPublicationProvider } from './djen.provider';
import { forEachCommunicationPage, type DjenCommunication } from './engine/server/cnj/djen';
import type { SearchApiService } from './search-api.service';
import { captureHarness, captureSearch } from './lote03-captura-harness';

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
function capture(items: DjenCommunication[]) {
  vi.mocked(forEachCommunicationPage).mockImplementation(async (_query, _options, onPage) => onPage(items));
  const provider = new DjenPublicationProvider({} as SearchApiService, {} as PrismaService);
  return captureHarness([captureSearch('a')], (...args) => provider.fetchNew(...args));
}

it('guarda o órgão e o endereço do documento oficial, só quando é uma página da internet', async () => {
  const { service, table } = capture([
    communication({ id: 1, text: '', link: 'https://pje.tjsp.jus.br/consulta/1', organ: '2ª Vara Cível de Campinas' }),
    communication({ id: 2, link: 'javascript:alert(1)' }),
  ]);
  await service.capture();
  expect([...table.values()].map((p) => [p.sourceUrl, p.courtUnit])).toEqual([
    ['https://pje.tjsp.jus.br/consulta/1', '2ª Vara Cível de Campinas'],
    [null, null],
  ]);
});
