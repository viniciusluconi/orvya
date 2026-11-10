import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { clientIpOf, ipAllowed } from '../../core/network';

// Sem conexão SSH real: a falta de CLI_SSH_CONFIG e as recusas ocorrem antes de qualquer acesso à VPS, ao banco ou ao Redis.
process.env.DATABASE_ADMIN_URL ??= 'postgresql://x:x@127.0.0.1:1/x';
process.env.REDIS_URL ??= 'redis://127.0.0.1:1/0';
process.env.ENCRYPTION_KEY ??= 'x'.repeat(44);
process.env.APP_URL = 'http://painel.test';
delete process.env.CLI_SSH_CONFIG;

const load = () => import('./terminal');

describe('terminal do Super Admin', () => {
  let server: Server;
  let base = '';

  beforeAll(async () => {
    const { upgrade } = await load();
    server = createServer();
    server.on('upgrade', upgrade);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `ws://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise((resolve) => server.close(resolve)));

  function rejected(path: string, origin: string) {
    return new Promise<number | string>((resolve) => {
      const ws = new WebSocket(base + path, ['orvya-cli', `ticket.${'a'.repeat(64)}`], { origin });
      ws.once('unexpected-response', (_req, res) => { res.resume(); ws.terminate(); resolve(res.statusCode!); });
      ws.once('error', () => resolve('destroyed'));
      ws.once('open', () => { ws.close(); resolve('open'); });
    });
  }

  it('sem CLI_SSH_CONFIG o terminal fica desativado (503 CLI_NOT_CONFIGURED)', async () => {
    const { connection } = await load();
    await expect(connection()).rejects.toMatchObject({ status: 503, code: 'CLI_NOT_CONFIGURED' });
  });

  it('recusa origem externa com 403 e caminho diferente sem handshake', async () => {
    const { CLI_SOCKET_PATH } = await load();
    expect(await rejected(CLI_SOCKET_PATH, 'https://externo.example')).toBe(403);
    expect(await rejected('/outro', 'http://painel.test')).toBe('destroyed');
  });

  it('só aceita os comandos fixos dos helpers da VPS', async () => {
    const { commandAllowed, remoteCommand } = await load();
    expect(commandAllowed(`orvya-cli-close orvya-cli-${'a'.repeat(32)}`)).toBe(true);
    expect(commandAllowed('orvya-cli-upload png 123')).toBe(true);
    expect(commandAllowed(`orvya-cli-image orvya-cli-${'b'.repeat(32)} L3RtcA`)).toBe(true);
    expect(commandAllowed('orvya-app-version-check')).toBe(true);
    expect(commandAllowed(`orvya-app-version-start ${'c'.repeat(32)} 1.0.2`)).toBe(true);
    expect(commandAllowed('rm -rf /')).toBe(false);
    expect(commandAllowed(`orvya-cli-close orvya-cli-${'a'.repeat(32)}; id`)).toBe(false);
    await expect(remoteCommand('id')).rejects.toMatchObject({ status: 403 });
  });

  it('valida mensagens e deriva o nome persistente da sessão', async () => {
    const { messageSchema, sessionNameFor } = await load();
    expect(messageSchema.safeParse({ type: 'input', data: 'ls' }).success).toBe(true);
    expect(messageSchema.safeParse({ type: 'resize', cols: -1, rows: 10000 }).success).toBe(false);
    expect(messageSchema.safeParse({ type: 'exec', data: 'x' }).success).toBe(false);
    expect(sessionNameFor('u')).toBe('orvya-cli-0bfe935e70c321c7ca3afc75ce0d0ca2');
    expect(new Set([sessionNameFor('u'), sessionNameFor('u', 'a'), sessionNameFor('u', 'b'), sessionNameFor('v', 'a')]).size).toBe(4);
  });

  it('aplica a allowlist com o IP real vindo do proxy confiável', () => {
    const req = { socket: { remoteAddress: '172.18.0.5' }, headers: { 'x-forwarded-for': '203.0.113.9, 172.18.0.2' } } as never;
    expect(clientIpOf(req)).toBe('203.0.113.9');
    expect(ipAllowed('203.0.113.9', ['203.0.113.0/24'])).toBe(true);
    expect(ipAllowed('198.51.100.1', ['203.0.113.0/24'])).toBe(false);
    expect(ipAllowed(undefined, [])).toBe(true);
  });
});
