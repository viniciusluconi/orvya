/** Situação dos conectores no painel: validade do teste e nova verificação de dia. Banco e portais simulados. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;
let events: Row[] = [];
let settings: Record<string, unknown> = {};
let metrics: Row[] = [];
const refused: string[] = [];
const testPublicCourt = vi.fn();

/** O `where` do Prisma usado aqui, aplicado às linhas em memória. */
const matches = (row: Row, where: Row): boolean =>
  Object.entries(where).every(([key, rule]) => {
    if (key === 'AND') return (rule as Row[]).every((item) => matches(row, item));
    if (key === 'OR') return (rule as Row[]).some((item) => matches(row, item));
    if (key === 'NOT') return !matches(row, rule as Row);
    const value = row[key] ?? null;
    if (rule === null || typeof rule !== 'object') return value === rule;
    const { gte, lt, notIn } = rule as { gte?: Date; lt?: Date; notIn?: unknown[] };
    return (!gte || (value as Date) >= gte) && (!lt || (value as Date) < lt) && (!notIn || (value !== null && !notIn.includes(value)));
  });
const EMPTY: Record<string, unknown> = { findMany: [], groupBy: [], findUnique: null, findFirst: null, count: 0, aggregate: { _sum: {} } };
vi.mock('./engine/server/db', () => ({
  db: new Proxy({}, {
    get: (_, model: string) =>
      model === '$queryRaw'
        ? async () => []
        : new Proxy({}, {
            get: (__, method: string) => async (args: { where: Row & { key?: string }; take?: number }) => {
              if (model === 'publicLookupEvent' && method === 'findMany')
                return events
                  .filter((row) => matches(row, args.where))
                  .sort((a, b) => Number(b.createdAt) - Number(a.createdAt))
                  .slice(0, args.take);
              if (model === 'globalSetting' && method === 'findUnique')
                return args.where.key! in settings ? { value: settings[args.where.key!], updatedAt: new Date() } : null;
              return EMPTY[method];
            },
          }),
  }),
}));
vi.mock('./engine/server/publicCourts/egress', async (original) => ({
  ...(await original<object>()),
  egressStatus: async () => ({
    exits: [
      { name: 'vm-1', ok: true, latencyMs: 40, requests: 1, fallbacks: 1, refusedBy: [], message: 'Respondendo.' },
      { name: 'vm-2', ok: true, latencyMs: 40, requests: 2, fallbacks: 3, refusedBy: [], message: 'Respondendo.' },
    ],
  }),
}));
vi.mock('./engine/server/publicCourts/admin', async (original) => ({
  ...(await original<object>()),
  testPublicCourt: (...args: unknown[]) => testPublicCourt(...args),
}));
vi.mock('./engine/server/publicCourts/courtAccount', async (original) => ({
  ...(await original<object>()),
  courtAccountView: async (name: string) => ({ useAccount: true, refused: refused.includes(name) ? 'Senha recusada.' : null }),
}));

const { publicStatusBoard, statusBoard } = await import('./engine/server/admin/statusBoard');
const { SearchApiService } = await import('./search-api.service');

const HOUR = 3_600_000;
const ago = (hours: number) => new Date(Date.now() - hours * HOUR);
const court = (name: string, test: { hours: number; ok: boolean; message?: string } | null, config: Row = {}) => {
  settings[`searchApi.integration.PUBLIC_${name}`] = {
    enabled: true,
    config,
    ...(test ? { lastTestAt: ago(test.hours).toISOString(), lastTestOk: test.ok, lastTestMessage: test.message ?? 'Teste.' } : {}),
  };
};
const event = (name: string, hours: number, kind: string, outcome: string, message: string | null = null) =>
  events.push({ court: name, createdAt: ago(hours), kind, outcome, errorCode: outcome === 'ERROR' ? 'TIMEOUT' : null, message });
const item = async (name: string) => (await statusBoard('24h')).items.find((row) => row.key === name)!;

beforeEach(() => {
  events = [];
  settings = {};
  metrics = [];
  refused.length = 0;
  testPublicCourt.mockReset().mockResolvedValue({ ok: true, message: '', steps: [] });
});

describe('validade do teste no painel', () => {
  it('a falha do teste fica vermelha enquanto é recente e depois vira "não verificado"', async () => {
    court('TJAM', { hours: 6, ok: false, message: 'O tribunal demorou.' });
    expect(await item('TJAM')).toMatchObject({ state: 'DOWN', message: 'O tribunal demorou.' });
    court('TJAM', { hours: 80, ok: false });
    expect(await item('TJAM')).toMatchObject({ state: 'UNKNOWN', message: expect.stringMatching(/^Sem consulta recente\. O último teste, em \d{2}\/\d{2}\/\d{4}, falhou\.$/) });
    expect((await publicStatusBoard()).overall).toBe('OPERATIONAL');
  });

  it('o teste que funcionou vale até a verificação da semana seguinte', async () => {
    court('TJAM', { hours: 7 * 24, ok: true });
    expect((await item('TJAM')).state).toBe('OPERATIONAL');
    court('TJAM', { hours: 9 * 24, ok: true });
    expect(await item('TJAM')).toMatchObject({ state: 'UNKNOWN', message: expect.stringContaining('funcionou') });
  });

  it('o teste com erro gravado no histórico também vence; a consulta de verdade continua valendo 7 dias', async () => {
    court('TRT6', { hours: 80, ok: false });
    event('TRT6', 80, 'TEST', 'ERROR', 'O tribunal demorou.');
    expect((await item('TRT6')).state).toBe('UNKNOWN');
    event('TRT6', 100, 'LOOKUP', 'SUCCESS');
    expect((await item('TRT6')).state).toBe('OPERATIONAL');
    events = [];
    event('TRT6', 80, 'MONITORING', 'ERROR', 'O tribunal demorou.');
    expect((await item('TRT6')).state).toBe('DOWN');
  });
});

describe('nova verificação de dia', () => {
  const service = () => {
    const handlers: Record<string, () => Promise<{ tested: number }>> = {};
    const upsert = async (args: { create: Row }) => void metrics.push(args.create);
    new SearchApiService(
      { admin: { qualityMetricDaily: { upsert } } } as never,
      {} as never,
      { log: async () => undefined } as never,
      {} as never,
      { cron: (name: string, _: string, handler: never) => (handlers[name] = handler) } as never,
    );
    return handlers;
  };

  it('testa de novo só os tribunais em vermelho', async () => {
    court('TJAM', { hours: 6, ok: false });
    court('TJBA', { hours: 6, ok: true });
    court('TJCE', null);
    event('TJCE', 30, 'MONITORING', 'ERROR');
    court('TJSP', { hours: 6, ok: false });
    event('TJSP', 1, 'LOOKUP', 'SUCCESS');
    expect(await service()['searchApi.probes.retry']()).toEqual({ tested: 2 });
    expect(testPublicCourt.mock.calls.map(([name]) => name).sort()).toEqual(['TJAM', 'TJCE']);
    expect(metrics.map((row) => [row.scopeKey, row.metric, row.value]).sort()).toEqual([['TJAM', 'probe_ok', 1], ['TJCE', 'probe_ok', 1]]);
  });

  it('conta recusada pelo tribunal não é tentada de novo', async () => {
    court('TJRJ', { hours: 6, ok: false }, { useAccount: true });
    court('TJSC', { hours: 6, ok: false }, { useAccount: true });
    refused.push('TJRJ');
    await service()['searchApi.probes.retry']();
    expect(testPublicCourt.mock.calls).toEqual([['TJSC']]);
  });

  it('um teste que não conclui não impede os seguintes', async () => {
    court('TJAM', { hours: 200, ok: true });
    court('TJBA', { hours: 200, ok: true });
    testPublicCourt.mockRejectedValueOnce(new Error('banco ocupado'));
    expect(await service()['searchApi.probes']()).toEqual({ tested: 1 });
    expect(testPublicCourt).toHaveBeenCalledTimes(2);
  });
});

it('saídas alternativas: singular e plural por extenso', async () => {
  const messages = (await statusBoard('24h')).items.filter((row) => row.path === 'saidas').map((row) => row.message);
  expect(messages[0]).toContain('1 pedido desde o último reinício · 1 reserva.');
  expect(messages[1]).toContain('2 pedidos desde o último reinício · 3 reservas.');
});
