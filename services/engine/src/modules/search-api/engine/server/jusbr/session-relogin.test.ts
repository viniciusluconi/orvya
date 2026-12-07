import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JusbrError } from './errors';
import { getAccessToken, mustForceLogin, onUnauthorized } from './session';
import { JUSBR_TIMING } from './timing';

const { stored, log } = vi.hoisted(() => ({
  stored: { value: null as unknown },
  log: vi.fn(),
}));

vi.mock('../crypto', () => ({
  encryptJson: (value: unknown) => JSON.stringify(value),
  decryptJson: (value: string) => JSON.parse(value),
}));
vi.mock('../securityLog', () => ({ logServerFailure: log }));
vi.mock('./config', () => {
  const config = {
    enabled: true,
    sessionLanes: 1,
    accounts: [{ method: 'PASSWORD', fingerprint: 'conta', cpf: '00000000000', password: 'x', totpSecret: null }],
  };
  return { getJusbrConfig: async () => config, requireJusbrAccount: async () => config };
});
vi.mock('../db', () => {
  const globalSetting = {
    findUnique: async () => (stored.value ? { value: stored.value } : null),
    upsert: async ({ update }: { update: { value: unknown } }) => {
      stored.value = update.value;
    },
  };
  const tx = { globalSetting, $executeRaw: async () => 1 };
  return { db: { globalSetting, $transaction: (task: (client: typeof tx) => Promise<unknown>) => task(tx) } };
});

const START = Date.parse('2026-11-06T12:00:00Z');
type Session = Record<string, unknown>;
const session = (): Session => JSON.parse((stored.value as { sealed: string }).sealed) as Session;

const seed = (change: Session = {}) => {
  stored.value = {
    sealed: JSON.stringify({
      v: 1,
      fingerprint: 'conta',
      accessToken: 'acesso-renovado',
      refreshToken: 'renovacao',
      expiresAt: START + 300_000,
      refreshExpiresAt: START + 86_400_000,
      issuedAt: START - 1_000,
      lastLoginAttemptAt: START - 86_400_000,
      loggedAt: START - 3_600_000,
      lastTotpStep: null,
      refused: null,
      ...change,
    }),
  };
};

/** SSO que renova sem recusar, e a página de login indisponível: basta saber qual dos dois foi pedido. */
const sso = () => {
  const calls = { refresh: 0, login: 0 };
  vi.stubGlobal('fetch', async (input: URL | string, init?: { body?: URLSearchParams }) => {
    if (String(input).endsWith('/token') && init?.body?.get('grant_type') === 'refresh_token') {
      calls.refresh += 1;
      return new Response(
        JSON.stringify({ access_token: `acesso-${calls.refresh}`, expires_in: 300, refresh_expires_in: 86_400 }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    calls.login += 1;
    return new Response('indisponível', { status: 503 });
  });
  return calls;
};

/** Consulta recusada duas vezes, como em `requestOnLane`: 401, token renovado, 401 final. */
const refusedTwice = async () => {
  const first = await getAccessToken();
  await onUnauthorized(first, false);
  const second = await getAccessToken();
  await expect(onUnauthorized(second, true)).rejects.toMatchObject({ code: 'FORBIDDEN' });
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(START);
  log.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  stored.value = null;
});

describe('login depois de recusa repetida', () => {
  it('a recusa do token renovado leva a um login real na tentativa seguinte', async () => {
    seed();
    const calls = sso();
    await refusedTwice();
    expect(session().refreshToken).toBeNull();
    expect(session().forcedLoginAt).toBe(START);
    expect(log).toHaveBeenCalledWith('jusbr/session:forced-login', undefined, { connection: 1 });

    const renewedBefore = calls.refresh;
    vi.setSystemTime(START + JUSBR_TIMING.forbiddenRetryMs);
    await expect(getAccessToken()).rejects.toBeInstanceOf(JusbrError);
    expect(calls.refresh).toBe(renewedBefore);
    expect(calls.login).toBeGreaterThan(0);
  });

  it('durante a suspensão nenhum login é tentado', async () => {
    seed();
    const calls = sso();
    await refusedTwice();
    calls.login = 0;
    vi.setSystemTime(START + JUSBR_TIMING.forbiddenRetryMs - 1);
    await expect(getAccessToken()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(calls.login).toBe(0);
  });

  it('dentro do intervalo mínimo a sessão renovada é mantida e não há novo login', async () => {
    seed({ forcedLoginAt: START - JUSBR_TIMING.forcedLoginMs + 60_000 });
    const calls = sso();
    await refusedTwice();
    expect(session().refreshToken).toBe('renovacao');
    expect(log).not.toHaveBeenCalled();

    vi.setSystemTime(START + JUSBR_TIMING.forbiddenRetryMs);
    await getAccessToken();
    expect(calls.login).toBe(0);
  });

  it('não força outro login quando o token recusado veio do próprio login', async () => {
    seed({ issuedAt: START - 2_000, loggedAt: START - 1_000 });
    await expect(onUnauthorized({ token: 'acesso-renovado', lane: 0 }, true)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    expect(session().refreshToken).toBe('renovacao');
    expect(session().forcedLoginAt).toBeUndefined();
  });

  it('não descarta a sessão quando outra instância já trocou o token recusado', async () => {
    seed();
    await expect(onUnauthorized({ token: 'token-antigo', lane: 0 }, true)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    expect(session().refreshToken).toBe('renovacao');
  });
});

describe('mustForceLogin', () => {
  const now = START;

  it('só vale para token renovado depois do último login', () => {
    expect(mustForceLogin({ issuedAt: now, loggedAt: now - 1 }, now)).toBe(true);
    expect(mustForceLogin({ issuedAt: now - 1, loggedAt: now }, now)).toBe(false);
    expect(mustForceLogin({ issuedAt: now, loggedAt: null }, now)).toBe(true);
    expect(mustForceLogin({ issuedAt: null, loggedAt: null }, now)).toBe(false);
  });

  it('respeita o intervalo mínimo entre logins forçados', () => {
    const tokens = { issuedAt: now, loggedAt: now - 1 };
    const limit = now - JUSBR_TIMING.forcedLoginMs;
    expect(mustForceLogin({ ...tokens, forcedLoginAt: limit + 1 }, now)).toBe(false);
    expect(mustForceLogin({ ...tokens, forcedLoginAt: limit }, now)).toBe(true);
  });
});
