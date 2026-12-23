import type { ApiRateState } from '@prisma/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { IntegrationState } from './integrationConfig';
import { readJusbrConfig } from './jusbr/config';
import { ACCOUNT_PROFILES } from './publicCourts/courtAccount';
import { courtConcurrency, readPublicCourtConfig } from './publicCourts/config';
import { PUBLIC_COURTS } from './publicCourts/courts';
import { acquireCourtSlot } from './publicCourts/limiter';
import { cnjRequest } from './cnj/rate-limiter';

const mocks = vi.hoisted(() => ({ transaction: vi.fn(), http: vi.fn() }));
// A resposta válida do DJEN também tira o card da falha (`serviceHeartbeat`).
vi.mock('./db', () => ({
  db: { $transaction: mocks.transaction, serviceHeartbeat: { updateMany: vi.fn(async () => ({ count: 0 })) } },
}));
vi.mock('./cnj/http', async (original) => ({
  ...await original<typeof import('./cnj/http')>(), httpRequest: mocks.http,
}));
vi.mock('./cnj/metrics', () => ({ recordCnjMetric: vi.fn() }));
vi.mock('./heartbeat', () => ({ reportService: vi.fn() }));

let row: ApiRateState;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-03T00:00:00Z'));
  vi.spyOn(Math, 'random').mockReturnValue(0.9);
  row = {
    service: 'JUSBR', intervalMs: 3000, nextAllowedAt: new Date(), inFlight: [],
    recentRequests: [], recentRefusals: [], rateHeaders: {}, consecutiveFailures: 0,
    circuitGeneration: 0, calmStreak: 0, rateLimitStreak: 0,
  } as unknown as ApiRateState;
  const tx = {
    $executeRaw: vi.fn(),
    $queryRaw: vi.fn(async (sql: TemplateStringsArray) =>
      sql.join('').includes('clock_timestamp() AS') ? [{ now: new Date() }] : [row]),
    apiRateState: {
      findUniqueOrThrow: vi.fn(async () => row),
      findUnique: vi.fn(async () => row),
      update: vi.fn(async ({ data }: { data: Partial<ApiRateState> }) => Object.assign(row, data)),
    },
  };
  // Os testes iniciam cada reserva separadamente, mantendo as quatro consultas abertas.
  mocks.transaction.mockImplementation(async (task) => task(tx));
  mocks.http.mockReset();
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const state = (config: Record<string, unknown> = {}): IntegrationState => ({
  kind: 'JUSBR', enabled: true, exists: true, config, secrets: {},
  updatedAt: null, lastTestAt: null, lastTestOk: null, lastTestMessage: null,
});

it('aplica a política a todos os tribunais e graus, inclusive quando usam conta', () => {
  for (const court of PUBLIC_COURTS) {
    for (const useAccount of [false, true]) {
      const config = readPublicCourtConfig(court, state({ useAccount }));
      expect(config.intervalSeconds).toBe(3);
      for (const grade of ['G1', 'G2', 'TR', 'SUP'] as const)
        expect(courtConcurrency(config, grade)).toBe(4);
    }
  }
  for (const profile of Object.values(ACCOUNT_PROFILES)) expect(profile.sessionLanes).toBe(4);
  expect(readJusbrConfig(state()).sessionLanes).toBe(4);
  expect(readJusbrConfig(state({ sessionLanes: 4 })).sessionLanes).toBe(4);
  // A escolha explícita do painel continua sendo respeitada.
  expect(readJusbrConfig(state({ sessionLanes: 2 })).sessionLanes).toBe(2);
});

it('permite quatro consultas públicas, espaça os inícios em 3 s e espera uma vaga na quinta', async () => {
  const options = { intervalMs: 3000, waitMs: 0 };
  const first = await acquireCourtSlot('TJSP', options);
  expect(row.nextAllowedAt.getTime() - Date.now()).toBe(3000);
  await expect(acquireCourtSlot('TJSP', options)).rejects.toMatchObject({ code: 'BUSY' });
  for (let index = 0; index < 3; index++) {
    await vi.advanceTimersByTimeAsync(3000);
    await acquireCourtSlot('TJSP', options);
  }
  await vi.advanceTimersByTimeAsync(3000);
  await expect(acquireCourtSlot('TJSP', options)).rejects.toMatchObject({ code: 'BUSY' });
  await first.release({ ok: true });
  await acquireCourtSlot('TJSP', options);
  expect(row.inFlight).toHaveLength(4);
});

describe.each(['DJEN', 'JUSBR'] as const)('%s', (service) => {
  it('mantém quatro requisições em andamento e segura a quinta até liberar uma vaga', async () => {
    row.service = service;
    const finish: (() => void)[] = [];
    const dispatched: number[] = [];
    mocks.http.mockImplementation(async (_service, _request, hooks) => {
      dispatched.push(Date.now());
      await new Promise<void>((resolve) => finish.push(resolve));
      await hooks.onHeaders(200, {});
      return { status: 200, headers: {}, body: Buffer.from('{}') };
    });
    const request = () => cnjRequest(service, {
      method: 'GET', url: new URL('https://example.test/search'), timeoutMs: 20000,
    }, { priority: 'HIGH', waitPause: false });
    const pending: ReturnType<typeof request>[] = [];
    for (let index = 0; index < 4; index++) {
      pending.push(request());
      await vi.advanceTimersByTimeAsync(0);
      expect(dispatched).toHaveLength(index + 1);
      expect(row.nextAllowedAt.getTime() - Date.now()).toBe(3000);
      await vi.advanceTimersByTimeAsync(3000);
    }
    expect(dispatched.map((time) => time - dispatched[0])).toEqual([0, 3000, 6000, 9000]);
    pending.push(request());
    await vi.advanceTimersByTimeAsync(1000);
    expect(dispatched).toHaveLength(4);
    finish[0]();
    await vi.advanceTimersByTimeAsync(4000);
    expect(dispatched).toHaveLength(5);
    finish.slice(1).forEach((resolve) => resolve());
    await Promise.all(pending);
    expect(row.inFlight).toEqual([]);
  });
});
