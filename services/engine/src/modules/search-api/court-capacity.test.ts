import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Ctx } from '../../core/context';
import { AppError } from '../../core/errors';
import { JusbrError } from './engine/server/jusbr/errors';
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
    publicCollectionUse: { deleteMany: vi.fn(async () => undefined) },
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

const movement = (key: string, at: string, description = 'Conclusos') => ({ key, at, description, detail: null, sequence: null });
const partial = (extra: Record<string, unknown> = {}) => ({
  ok: true, court: 'TJPR_PROJUDI', eventId: null, captcha: 'NONE', collectedAt: new Date('2026-12-20T12:00:00Z'),
  process: {
    court: 'TJPR_PROJUDI', system: 'PROJUDI', number: '', digits: CNJ, filedAt: null, status: null, division: null, judge: null, classe: null,
    subjects: [], parties: [], claimAmount: null, movementsComplete: false,
    movements: [movement('TJPR:PROJUDI:2', '2026-12-10T10:00'), movement('TJPR:PROJUDI:1', '2026-12-01T10:00')], ...extra,
  },
});
/** Última coleta completa: o processo já tem a carga inicial. */
const LAST = new Date('2026-12-05T00:00:00Z');

describe('coleta parcial do tribunal', () => {
  const jusbrMovement = (key: string, degree: string) => ({ key, at: '2026-12-15T10:00', description: 'Acórdão', degree, tribunal: 'TJPR' });

  it('grava o que o tribunal mostrou em vez de falhar, sem gastar a cota do JUS.BR', async () => {
    queryPublicCourt.mockResolvedValue(partial({ partialReason: '1 andamento sem data ou texto' }));
    const onSnapshot = vi.fn();
    const moves = await run(() => provider.fetchMovements(CNJ, null, null, { automatic: true, onSnapshot }));
    expect(moves.map((item) => item.sourceKey)).toEqual(['TJPR:PROJUDI:2', 'TJPR:PROJUDI:1']);
    expect(onSnapshot).toHaveBeenCalledWith(expect.objectContaining({ provenance: expect.objectContaining({ complete: false }) }));
    expect(fetchMovementPage).not.toHaveBeenCalled();
  });

  it('recurso ilegível: 1º grau do tribunal e 2º grau do JUS.BR', async () => {
    queryPublicCourt.mockResolvedValue(partial({ appealError: 'INVALID_RESPONSE' }));
    fetchMovementPage.mockResolvedValue({ movements: [jusbrMovement('PDPJ:2', 'G2'), jusbrMovement('PDPJ:1', 'G1')], complete: true, cursor: null, capa: null });
    const onSnapshot = vi.fn();
    const moves = await run(() => provider.fetchMovements(CNJ, null, null, { automatic: true, onSnapshot }));
    expect(moves.map((item) => item.sourceKey)).toEqual(['PDPJ:2', 'TJPR:PROJUDI:2', 'TJPR:PROJUDI:1']);
    expect(onSnapshot).toHaveBeenCalledOnce();
  });

  it('recurso ilegível e JUS.BR sem cota ou fora do ar: o 1º grau fica', async () => {
    queryPublicCourt.mockResolvedValue(partial({ appealError: 'INVALID_RESPONSE' }));
    used = 200;
    expect(await run(() => provider.fetchMovements(CNJ, null, LAST, { automatic: true }))).toHaveLength(2);
    used = 0;
    fetchMovementPage.mockRejectedValue(new JusbrError('UNAVAILABLE'));
    expect(await run(() => provider.fetchMovements(CNJ, null, LAST, { automatic: true }))).toHaveLength(2);
  });

  it('recurso com falha passageira (ou fonte escolhida pela pessoa): só o tribunal', async () => {
    queryPublicCourt.mockResolvedValue(partial({ appealError: 'TIMEOUT' }));
    expect(await run(() => provider.fetchMovements(CNJ, null, LAST, { automatic: true }))).toHaveLength(2);
    queryPublicCourt.mockResolvedValue(partial({ appealError: 'INVALID_RESPONSE' }));
    expect(await run(() => provider.fetchMovements(CNJ, 'TJPR_PROJUDI', null, { selectedSource: true }))).toHaveLength(2);
    expect(fetchMovementPage).not.toHaveBeenCalled();
  });

  it('nenhum andamento legível: vale o JUS.BR, como na falha do tribunal', async () => {
    queryPublicCourt.mockResolvedValue(partial({ movements: [] }));
    fetchMovementPage.mockResolvedValue({ movements: [jusbrMovement('PDPJ:1', 'G1')], complete: true, cursor: null, capa: null });
    expect((await run(() => provider.fetchMovements(CNJ, null, null, { automatic: true }))).map((item) => item.sourceKey)).toEqual(['PDPJ:1']);
  });
});

describe('primeira carga: o que a próxima coleta costuma trazer não pode virar novidade depois', () => {
  const first = () => run(() => provider.fetchMovements(CNJ, null, null, { automatic: true }));
  it.each(['UNAVAILABLE', 'TIMEOUT', 'RATE_LIMITED', 'CIRCUIT_OPEN'])('recurso com falha passageira (%s): tenta de novo', async (appealError) => {
    queryPublicCourt.mockResolvedValue(partial({ appealError }));
    await expect(first()).rejects.toMatchObject({ code: 'UPSTREAM_ERROR' });
    expect(fetchMovementPage).not.toHaveBeenCalled();
  });
  it.each(['BUSY', 'DAILY_LIMIT', 'LOGIN_COOLDOWN'])('recurso sem vaga no conector (%s): a coleta é adiada, sem contar como falha', async (appealError) => {
    queryPublicCourt.mockResolvedValue(partial({ appealError }));
    await expect(first()).rejects.toMatchObject({ code: 'COURT_CAPACITY', details: { daily: appealError === 'DAILY_LIMIT' } });
  });
  it('leitura que parou no meio: tenta de novo', async () => {
    queryPublicCourt.mockResolvedValue(partial({ movementsRetry: true }));
    await expect(first()).rejects.toMatchObject({ code: 'UPSTREAM_ERROR' });
    expect(await run(() => provider.fetchMovements(CNJ, null, LAST, { automatic: true }))).toHaveLength(2);
  });
  it('recurso ilegível: espera a cota ou a volta do JUS.BR, mas não a recusa dele ao processo', async () => {
    queryPublicCourt.mockResolvedValue(partial({ appealError: 'INVALID_RESPONSE' }));
    used = 200;
    await expect(first()).rejects.toMatchObject({ code: 'JUSBR_QUOTA' });
    used = 0;
    fetchMovementPage.mockRejectedValue(new JusbrError('UNAVAILABLE'));
    await expect(first()).rejects.toMatchObject({ code: 'UPSTREAM_ERROR', details: { code: 'UNAVAILABLE' } });
    fetchMovementPage.mockRejectedValue(new JusbrError('NOT_FOUND'));
    expect(await first()).toHaveLength(2);
  });
});

describe('histórico longo que continua na próxima coleta', () => {
  const movements = ['2026-12-10T10:00', '2026-12-01T10:00'].map((at, index) => ({ key: `K${index}`, at, description: 'Ato', detail: null, sequence: null }));
  const process = {
    court: 'TJSP', system: 'ESAJ', number: '', digits: CNJ, filedAt: null, status: null, division: null, judge: null, classe: null,
    subjects: [], parties: [], claimAmount: null, movementsComplete: false, movementsCursor: 'cursor-guardado', movements,
  };
  const collect = (since: Date | null) => run(() => provider.fetchMovements(CNJ, null, since, { automatic: true }));
  it('primeira carga: espera o resto, para os antigos não virarem novidade', async () => {
    queryPublicCourt.mockResolvedValue({ ok: true, court: 'TJSP', process, eventId: null, captcha: 'NONE' });
    await expect(collect(null)).rejects.toMatchObject({ code: 'UPSTREAM_ERROR' });
    await expect(collect(new Date('2026-11-01T00:00:00Z'))).rejects.toMatchObject({ code: 'UPSTREAM_ERROR' });
    expect(fetchMovementPage).not.toHaveBeenCalled();
  });
  it('já lido além da última coleta completa: os novos são gravados na hora', async () => {
    queryPublicCourt.mockResolvedValue({ ok: true, court: 'TJSP', process, eventId: null, captcha: 'NONE' });
    expect(await collect(new Date('2026-12-05T00:00:00Z'))).toHaveLength(2);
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
