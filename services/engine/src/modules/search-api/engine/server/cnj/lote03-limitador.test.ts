import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { HttpHooks } from './http';

/** Linha única do limitador e do card do DJEN, no lugar do banco. */
const fake = vi.hoisted(() => ({ state: {} as Record<string, unknown>, beat: null as null | Record<string, unknown>, sent: 0 }));
vi.mock('../db', () => {
  const upsertBeat = (data: object) => (fake.beat = { ...fake.beat, ...data });
  const db = {
    $transaction: async (task: (tx: unknown) => Promise<unknown>) => task(db),
    $executeRaw: async () => 1,
    $queryRaw: async (sql: TemplateStringsArray) => (sql.join('').includes('clock_timestamp()') ? [{ now: new Date() }] : [{ ...fake.state }]),
    apiRateState: { update: async ({ data }: { data: object }) => void Object.assign(fake.state, data) },
    serviceHeartbeat: {
      upsert: async ({ update }: { update: object }) => upsertBeat(update),
      updateMany: async ({ where, data }: { where: { ok: boolean }; data: object }) => {
        if (fake.beat?.ok !== where.ok) return { count: 0 };
        upsertBeat(data);
        return { count: 1 };
      },
    },
  };
  return { db };
});
vi.mock('./metrics', () => ({ recordCnjMetric: async () => undefined }));
let status = 200;
vi.mock('./http', async (original) => ({
  ...(await original<typeof import('./http')>()),
  httpRequest: vi.fn(async (_service: string, _request: unknown, hooks: HttpHooks) => {
    fake.sent += 1;
    await hooks.onHeaders?.(status, {});
    return { status, headers: {}, body: Buffer.from('{}') };
  }),
}));

const { cnjRequest } = await import('./rate-limiter');

const request = () =>
  cnjRequest('DJEN', { method: 'GET', url: new URL('https://djen.test/api/v1/comunicacao'), timeoutMs: 1_000 }, { priority: 'LOW', waitPause: true });

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-19T05:00:00Z') });
  status = 200;
  fake.sent = 0;
  fake.beat = null;
  fake.state = {
    service: 'DJEN', nextAllowedAt: new Date(0), pausedUntil: null, intervalMs: 3_000, reducedUntil: null, lastLimit: null, lastRemaining: null,
    lastResetAt: null, rateHeaders: {}, rateLimitStreak: 0, calmStreak: 0, floorMs: null, floorUntil: null, recentRefusals: [], recentRequests: [],
    consecutiveFailures: 0, circuitOpenUntil: null, circuitGeneration: 0, accessBlockedStatus: null, accessBlockedAt: null, inFlight: [], highWaitUntil: null,
  };
});
afterEach(() => vi.useRealTimers());

it('recusa do DJEN suspende as consultas por 30 minutos e depois volta sozinha', async () => {
  status = 403;
  await expect(request()).rejects.toThrow('suspenso');
  expect(fake.sent).toBe(1);
  // A plataforma fica sabendo na hora: o card do DJEN passa a falha e o Laravel avisa por e-mail.
  expect(fake.beat).toMatchObject({ ok: false, message: 'O DJEN recusou o acesso (HTTP 403). Nova tentativa a partir das 02:30:00.' });

  status = 200;
  vi.advanceTimersByTime(29 * 60_000);
  await expect(request()).rejects.toThrow('suspenso');
  expect(fake.sent).toBe(1);

  vi.advanceTimersByTime(60_000);
  expect((await request()).status).toBe(200);
  expect(fake.state.accessBlockedStatus).toBeNull();
  expect(fake.beat).toMatchObject({ ok: true, message: null });
});

it('recusa repetida na nova tentativa começa outra espera, com uma consulta só', async () => {
  status = 403;
  await expect(request()).rejects.toThrow('suspenso');
  vi.advanceTimersByTime(30 * 60_000);
  await expect(request()).rejects.toThrow('suspenso');
  await expect(request()).rejects.toThrow('suspenso');
  expect(fake.sent).toBe(2);
  expect(fake.state.accessBlockedAt).toEqual(new Date());
});

it('consulta respondida tira o DJEN da falha, sem depender do "Testar"', async () => {
  fake.beat = { ok: false, message: 'O DJEN falhou 5 vezes seguidas.', lastSeenAt: new Date('2026-12-18T10:00:00Z') };
  await request();
  expect(fake.beat).toEqual({ ok: true, message: null, lastSeenAt: new Date() });
});

it('resposta normal não apaga um aviso do card que já está em dia', async () => {
  fake.beat = { ok: true, message: '1 comunicação ilegível foi ignorada (sem identificador ou data).', lastSeenAt: new Date(0) };
  await request();
  expect(fake.beat).toMatchObject({ message: '1 comunicação ilegível foi ignorada (sem identificador ou data).' });
});
