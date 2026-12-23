import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Ctx } from '../../core/context';
import { AppError } from '../../core/errors';
import { PublicCourtError } from './engine/server/publicCourts/types';

const queryPublicCourt = vi.fn();
const fetchMovementPage = vi.fn();
vi.mock('./engine/server/publicCourts/config', () => ({ getPublicCourtConfig: vi.fn(async () => ({ enabled: true })) }));
vi.mock('./engine/server/publicCourts/service', () => ({ queryPublicCourt: (...args: unknown[]) => queryPublicCourt(...args) }));
vi.mock('./engine/server/jusbr/movements', () => ({ fetchMovementPage: (...args: unknown[]) => fetchMovementPage(...args) }));
vi.mock('./engine/server/jusbr/config', () => ({
  getJusbrConfig: vi.fn(async () => ({ enabled: true, account: 'conta', dailyQuotaOffice: 200, dailyQuotaGlobal: 1000 })),
}));

const { RealCourtDataProvider } = await import('./court-data.provider');

// Número do TJPR (8.16): o conector do tribunal responde primeiro.
const CNJ = '00244548620258160021';
let used = 0;
const tx = {
  $executeRaw: vi.fn(),
  publicCollectionUse: {
    count: vi.fn(async (_args?: unknown): Promise<number> => used),
    create: vi.fn(async ({ data }) => ({ id: 'use', ...data })),
  },
};
const prisma = {
  admin: {
    processChangeSignal: { findFirst: vi.fn(async () => null) },
    publicCollectionUse: { deleteMany: vi.fn() },
    $transaction: vi.fn(async (work: (client: typeof tx) => unknown) => work(tx)),
  },
};
const provider = new RealCourtDataProvider(prisma as never, {} as never);
const run = <T,>(work: () => Promise<T>) =>
  Ctx.run({ requestId: 'test', tenantId: 'office' } as never, work);
const refused = (code: PublicCourtError['code']) => ({ ok: false, court: 'TJPR_PROJUDI', error: new PublicCourtError(code), eventId: null, captcha: 'NONE' });

beforeEach(() => {
  used = 0;
  queryPublicCourt.mockReset();
  fetchMovementPage.mockReset();
  fetchMovementPage.mockResolvedValue({ movements: [], complete: true, cursor: null, capa: null });
  tx.publicCollectionUse.create.mockClear();
});

describe('capacidade do conector na coleta automática', () => {
  for (const code of ['DAILY_LIMIT', 'BUSY', 'LOGIN_COOLDOWN'] as const)
    it(`${code}: adia a coleta sem gastar a cota do JUS.BR`, async () => {
      queryPublicCourt.mockResolvedValue(refused(code));
      const error = await run(() => provider.fetchMovements(CNJ, null, null, { automatic: true })).catch((e) => e);
      expect(error).toBeInstanceOf(AppError);
      expect(error).toMatchObject({ code: 'COURT_CAPACITY', details: { code, daily: code === 'DAILY_LIMIT' } });
      expect(fetchMovementPage).not.toHaveBeenCalled();
      expect(tx.publicCollectionUse.create).not.toHaveBeenCalled();
    });

  it('falha real do tribunal ainda passa ao JUS.BR', async () => {
    queryPublicCourt.mockResolvedValue(refused('UNAVAILABLE'));
    await run(() => provider.fetchMovements(CNJ, null, null, { automatic: true }));
    expect(fetchMovementPage).toHaveBeenCalledOnce();
    expect(tx.publicCollectionUse.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ kind: 'MONITORING' }) }));
  });

  it('a consulta manual mantém o JUS.BR quando o conector está sem vaga', async () => {
    queryPublicCourt.mockResolvedValue(refused('BUSY'));
    await run(() => provider.fetchMovements(CNJ, null, null));
    expect(fetchMovementPage).toHaveBeenCalledOnce();
    expect(tx.publicCollectionUse.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ kind: 'LOOKUP' }) }));
  });
});

describe('reserva da cota do JUS.BR para a busca manual', () => {
  it('o monitoramento para em 70% da cota do escritório', async () => {
    queryPublicCourt.mockResolvedValue(refused('UNAVAILABLE'));
    used = 140;
    await expect(run(() => provider.fetchMovements(CNJ, null, null, { automatic: true }))).rejects.toMatchObject({ code: 'JUSBR_QUOTA' });
    expect(fetchMovementPage).not.toHaveBeenCalled();
  });

  it('a busca manual usa a reserva até a cota inteira', async () => {
    queryPublicCourt.mockResolvedValue(refused('UNAVAILABLE'));
    used = 140;
    await run(() => provider.fetchMovements(CNJ, null, null));
    expect(fetchMovementPage).toHaveBeenCalledOnce();
    used = 200;
    await expect(run(() => provider.fetchMovements(CNJ, null, null))).rejects.toMatchObject({ code: 'JUSBR_QUOTA' });
  });
});

describe('mesmo número em mais de um grau pelo JUS.BR', () => {
  type Use = { collectionId: string; numberDigits: string };
  const collect = (grade: 'G1' | 'G2' | 'SUP' | undefined, key: string) =>
    run(() =>
      provider.fetchMovements(CNJ, null, null, { automatic: true, idempotencyKey: key, ...(grade ? { grade } : {}) }),
    );
  let uses: Use[] = [];
  beforeEach(() => {
    uses = [];
    queryPublicCourt.mockResolvedValue(refused('UNAVAILABLE'));
    fetchMovementPage.mockResolvedValue({
      movements: [
        { key: 'um', at: '2026-01-01T10:00', description: 'Ato do 1º grau', degree: 'G1', tribunal: 'TJPR' },
        { key: 'dois', at: '2026-01-02T10:00', description: 'Ato do 2º grau', degree: 'G2', tribunal: 'TJPR' },
      ],
      complete: true, cursor: null, capa: null,
    });
    tx.publicCollectionUse.count.mockImplementation(async (args?: { where: { numberDigits?: string; collectionId?: { not: string } } }) => {
      const where = args!.where;
      return uses.filter((use) => (!where.numberDigits || use.numberDigits === where.numberDigits) && use.collectionId !== where.collectionId?.not).length;
    });
    tx.publicCollectionUse.create.mockImplementation(async ({ data }: { data: Use }) => {
      uses.push(data);
      return { id: 'use', ...data };
    });
  });
  afterAll(() => {
    tx.publicCollectionUse.count.mockImplementation(async () => used);
  });

  it('as leituras da mesma coleta passam pelo teto diário do processo; a coleta seguinte espera o outro dia', async () => {
    expect((await collect('G1', 'coleta-1')).map((m) => m.sourceKey)).toEqual(['um']);
    expect((await collect('G2', 'coleta-1')).map((m) => m.sourceKey)).toEqual(['dois']);
    await expect(collect('G1', 'coleta-2')).rejects.toMatchObject({ code: 'PROCESS_DAILY_LIMIT' });
  });

  it('o grau que o JUS.BR não tem é erro, nunca histórico vazio', async () => {
    fetchMovementPage.mockResolvedValue({
      movements: [{ key: 'um', at: '2026-01-01T10:00', description: 'Ato do 1º grau', degree: 'G1', tribunal: 'TJPR' }],
      complete: true, cursor: null, capa: null,
    });
    await expect(collect('G2', 'coleta-1')).rejects.toMatchObject({ code: 'UPSTREAM_ERROR', details: { code: 'GRADE_NOT_FOUND' } });
    uses = [];
    await expect(collect('SUP', 'coleta-1')).rejects.toMatchObject({ code: 'UPSTREAM_ERROR', details: { code: 'GRADE_NOT_FOUND' } });
    // A tramitação existe e ainda não tem andamento: aí o histórico é mesmo vazio.
    const phase = { degree: 'G2', court: 'TJPR', division: null, classe: null, active: true, distributedAt: null, lastMovementAt: null };
    const capa = { digits: CNJ, number: CNJ, court: { acronym: 'TJPR' }, degree: 'G2', subjects: [], parties: [], phaseList: [phase] };
    fetchMovementPage.mockResolvedValue({ movements: [], complete: true, cursor: null, capa });
    uses = [];
    expect(await collect('G2', 'coleta-2')).toEqual([]);
  });
});

it('para de ler o JUS.BR quando quem pediu já desistiu', async () => {
  queryPublicCourt.mockResolvedValue(refused('UNAVAILABLE'));
  let page = 0;
  fetchMovementPage.mockImplementation(async () => ({ movements: [], complete: false, cursor: `pagina-${++page}`, capa: null }));
  const stop = new AppError(409, 'SEARCH_STOPPED', 'A execução desta busca foi pausada ou removida.');
  const assertActive = async () => {
    if (page >= 2) throw stop;
  };
  await expect(run(() => provider.fetchMovements(CNJ, null, null, { automatic: true, assertActive }))).rejects.toBe(stop);
  expect(fetchMovementPage).toHaveBeenCalledTimes(2);
});
