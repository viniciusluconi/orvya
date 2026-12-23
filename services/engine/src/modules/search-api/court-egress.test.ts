import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Saídas dos tribunais: o pedido só se repete por outra saída quando não pode ter chegado, ou quando é leitura. */
const sent: string[] = [];
let answers: (Response | string)[] = [];
const failure = (code: string, message = code) =>
  Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error(message), { code }) });

beforeEach(() => {
  sent.length = 0;
  vi.resetModules();
  vi.stubEnv('COURT_PROXY_URLS', 'http://u:s@127.0.0.1:1,http://u:s@127.0.0.1:2');
  vi.stubGlobal('fetch', async (_url: URL, init: RequestInit & { dispatcher?: unknown }) => {
    sent.push(`${init.method} ${init.dispatcher ? 'VM' : 'direto'}`);
    const answer = answers.shift() ?? new Response('ok');
    if (typeof answer !== 'string') return answer;
    const [code, message] = answer.split('|');
    throw failure(code, message);
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const send = async (method: 'GET' | 'POST', hosts = '') => {
  vi.stubEnv('COURT_PROXY_HOSTS', hosts);
  const { courtFetch } = await import('./engine/server/publicCourts/egress');
  return courtFetch(new URL('https://sso.tribunal.jus.br/login'), { method, body: method === 'POST' ? 'senha=x' : undefined });
};

describe('conexão cortada no meio do pedido', () => {
  it.each(['ECONNRESET', 'UND_ERR_SOCKET'])('%s: o POST não se repete por outra saída', async (code) => {
    answers = [code];
    await expect(send('POST')).rejects.toThrow('fetch failed');
    expect(sent).toEqual(['POST direto']);
  });
  it('nem entre as VMs, nem de volta à saída direta', async () => {
    answers = ['ECONNRESET'];
    await expect(send('POST', 'sso.tribunal.jus.br')).rejects.toThrow('fetch failed');
    expect(sent).toEqual(['POST VM']);
    sent.length = 0;
    vi.resetModules();
    answers = [new Response('', { status: 403 }), 'ECONNRESET'];
    await expect(send('POST')).rejects.toThrow('fetch failed');
    expect(sent).toEqual(['POST direto', 'POST VM']);
  });
  it('a leitura (GET) continua com a reserva', async () => {
    answers = ['ECONNRESET', new Response('página')];
    expect(await (await send('GET')).text()).toBe('página');
    expect(sent).toEqual(['GET direto', 'GET VM']);
  });
  it.each(['ETIMEDOUT', 'EPIPE', 'UND_ERR_HEADERS_TIMEOUT', 'ECONNRESET'])('leitura recusada (403) e VM com %s: vale a recusa do tribunal', async (code) => {
    answers = [new Response('', { status: 403 }), code, ...(code === 'ECONNRESET' ? [code] : []), new Response('', { status: 403 })];
    expect((await send('GET')).status).toBe(403);
    expect(sent.at(-1)).toBe('GET direto');
    // O envio, que pode ter chegado, continua sem repetição.
    sent.length = 0;
    vi.resetModules();
    answers = [new Response('', { status: 403 }), code];
    await expect(send('POST')).rejects.toThrow('fetch failed');
    expect(sent).toEqual(['POST direto', 'POST VM']);
  });
  it('o POST que não chegou a sair (recusa ou queda antes do TLS) segue por outra saída', async () => {
    for (const answer of ['ECONNREFUSED', 'ECONNRESET|Client network socket disconnected before secure TLS connection was established']) {
      sent.length = 0;
      vi.resetModules();
      answers = [answer, new Response('página')];
      expect(await (await send('POST')).text()).toBe('página');
      expect(sent).toEqual(['POST direto', 'POST VM']);
    }
  });
});
