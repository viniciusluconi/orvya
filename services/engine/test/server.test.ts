import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startServer } from '../src/http/server';

let server: Server;
let base: string;
const token = process.env.ENGINE_TOKEN!;
const post = (path: string, body: string, auth = token) =>
  fetch(`${base}${path}`, { method: 'POST', body, headers: { 'content-type': 'application/json', ...(auth ? { authorization: `Bearer ${auth}` } : {}) } });

beforeAll(async () => {
  server = startServer(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));

describe('contrato HTTP', () => {
  it('responde /health sem token', async () => {
    const res = await fetch(`${base}/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: 'ok' });
  });
  it('recusa chamadas sem token ou com token errado', async () => {
    expect((await post('/v1/reports/pdf', '{}', '')).status).toBe(401);
    const res = await post('/v1/reports/pdf', '{}', 'errado');
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: { code: 'UNAUTHENTICATED', message: expect.any(String), details: null } });
  });
  it('recusa JSON inválido e rota inexistente', async () => {
    expect(await (await post('/v1/reports/pdf', '{')).json()).toMatchObject({ error: { code: 'INVALID_JSON' } });
    expect((await post('/v1/inexistente/x', '{}')).status).toBe(404);
    expect((await post('/v1/reports/nao-existe', '{}')).status).toBe(404);
  });
  it('recusa método diferente de POST', async () => {
    const res = await fetch(`${base}/v1/reports/pdf`, { headers: { authorization: `Bearer ${token}` } });
    expect(res.status).toBe(405);
  });
  it('recusa corpo acima de 64 MB pelo Content-Length', async () => {
    const res = await fetch(`${base}/v1/reports/pdf`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: 'x'.repeat(65 * 1024 * 1024),
    });
    expect(res.status).toBe(413);
    expect(await res.json()).toMatchObject({ error: { code: 'PAYLOAD_TOO_LARGE' } });
  });
  it('devolve 422 com fieldErrors para corpo inválido', async () => {
    const res = await post('/v1/reports/pdf', JSON.stringify({ title: 1, blocks: [] }));
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ error: { code: 'VALIDATION_ERROR', details: { fieldErrors: [{ path: 'title' }] } } });
  });
  it('gera o relatório em PDF', async () => {
    const res = await post('/v1/reports/pdf', JSON.stringify({ title: 'Relatório', subtitle: null, blocks: [{ kind: 'text', text: 'Conteúdo' }, { kind: 'record', items: [['Data', null], ['Valor', 12]] }] }));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(Buffer.from(await res.arrayBuffer()).subarray(0, 5).toString()).toBe('%PDF-');
  });
});
