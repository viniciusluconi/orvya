import { afterEach, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../core/prisma.service';
import { DjenPublicationProvider } from './djen.provider';
import { forEachCommunicationPage } from './engine/server/cnj/djen';
import type { SearchApiService } from './search-api.service';

vi.mock('./engine/server/cnj/djen', async (original) => ({
  ...(await original<typeof import('./engine/server/cnj/djen')>()),
  forEachCommunicationPage: vi.fn(async () => {}),
}));
afterEach(() => vi.clearAllMocks());

/** O catálogo como o GlobalSeeder grava: regionais com hífen e um só estado (o da sede) em cada um. */
const CATALOG = [
  { code: 'STF', uf: null, kind: 'SUPERIOR' }, { code: 'STJ', uf: null, kind: 'SUPERIOR' }, { code: 'TST', uf: null, kind: 'SUPERIOR' },
  { code: 'TJSC', uf: 'SC', kind: 'ESTADUAL' }, { code: 'TRESC', uf: 'SC', kind: 'ELEITORAL' }, { code: 'TRT-12', uf: 'SC', kind: 'TRABALHO' },
  { code: 'TJDF', uf: 'DF', kind: 'ESTADUAL' }, { code: 'TREDF', uf: 'DF', kind: 'ELEITORAL' },
  { code: 'TRF-1', uf: 'DF', kind: 'FEDERAL' }, { code: 'TRT-10', uf: 'DF', kind: 'TRABALHO' },
  { code: 'TJTO', uf: 'TO', kind: 'ESTADUAL' }, { code: 'TRETO', uf: 'TO', kind: 'ELEITORAL' },
  { code: 'TJSP', uf: 'SP', kind: 'ESTADUAL' }, { code: 'TRESP', uf: 'SP', kind: 'ELEITORAL' }, { code: 'TJMSP', uf: 'SP', kind: 'MILITAR' },
  { code: 'TRF-3', uf: 'SP', kind: 'FEDERAL' }, { code: 'TRT-2', uf: 'SP', kind: 'TRABALHO' }, { code: 'TRT-15', uf: 'SP', kind: 'TRABALHO' },
  { code: 'TRF-4', uf: 'RS', kind: 'FEDERAL' }, { code: 'TRT-4', uf: 'RS', kind: 'TRABALHO' },
];

async function courtsOf(states: string[]): Promise<(string | undefined)[]> {
  const findMany = vi.fn(async ({ where }: { where: { OR: [{ uf: { in: string[] } }, { kind: string }] } }) =>
    CATALOG.filter((c) => (c.uf && where.OR[0].uf.in.includes(c.uf)) || c.kind === where.OR[1].kind).map(({ code }) => ({ code })),
  );
  const provider = new DjenPublicationProvider({} as SearchApiService, { admin: { court: { findMany } } } as unknown as PrismaService);
  await provider.fetchNew(
    { id: 's', kind: 'DIARIO', name: 'Ana', oabNumber: '1', oabUf: 'SC', scope: 'MANY_STATES', states, personKind: 'PF' },
    null,
  );
  return vi.mocked(forEachCommunicationPage).mock.calls.map(([query]) => query.siglaTribunal);
}

it('abrangência por estado inclui o TRT e o TRF que atendem o estado, mesmo com a sede em outro', async () => {
  // Santa Catarina: TRT da 12ª Região e TRF da 4ª Região, que tem sede no Rio Grande do Sul.
  expect((await courtsOf(['SC'])).sort()).toEqual(['STJ', 'TJSC', 'TRE-SC', 'TRF4', 'TRT12', 'TST']);
});

it('regional que atende dois estados entra pelos dois, uma vez só', async () => {
  // Tocantins não é sede de nenhum: TRT da 10ª Região (DF e TO) e TRF da 1ª Região.
  expect((await courtsOf(['TO'])).sort()).toEqual(['STJ', 'TJTO', 'TRE-TO', 'TRF1', 'TRT10', 'TST']);
  vi.mocked(forEachCommunicationPage).mockClear();
  expect((await courtsOf(['DF', 'TO'])).sort()).toEqual(['STJ', 'TJDFT', 'TJTO', 'TRE-DF', 'TRE-TO', 'TRF1', 'TRT10', 'TST']);
});

it('estado com dois regionais do trabalho e Justiça Militar traz todos', async () => {
  expect((await courtsOf(['SP'])).sort()).toEqual(['STJ', 'TJMSP', 'TJSP', 'TRE-SP', 'TRF3', 'TRT15', 'TRT2', 'TST']);
});
