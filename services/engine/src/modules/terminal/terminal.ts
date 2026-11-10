import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { Client, type ClientChannel } from 'ssh2';
import { WebSocket, WebSocketServer } from 'ws';
import { z } from 'zod';
import { hasPlatformPermission } from '@orvya/shared';
import { AuditService } from '../../core/audit.service';
import { config } from '../../core/config';
import { Ctx, type RequestCtx } from '../../core/context';
import { clientIpOf, ipAllowed } from '../../core/network';
import { PrismaService } from '../../core/prisma.service';
import { RedisService } from '../../core/redis.service';
import { HttpError } from '../../http/errors';

// WebSocket e SSH do terminal do Super Admin (parte de apps/api/src/modules/ops/cli.service.ts). Abas e emissão de tickets
// ficam no Laravel (App\Modules\Ops\OpsCliService); o ticket chega pelo Redis, com o mesmo REDIS_KEY_PREFIX.

export const CLI_SOCKET_PATH = '/api/v1/superadmin/ops/cli/socket';
const SESSION_COOKIE = 'orvya_sid';
const MAX_SESSION_MS = 30 * 60_000;
const IDLE_MS = 10 * 60_000;
const MAX_BUFFER = 1024 * 1024;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

const connectionSchema = z.object({
  host: z.string().min(1),
  port: z.number().int().min(1).max(65535).default(22),
  privateKeyPath: z.string().min(1),
  hostFingerprint: z.string().regex(/^SHA256:[A-Za-z0-9+/]{43}$/),
});
export const messageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('input'), data: z.string().min(1).max(16_384) }),
  z.object({ type: z.literal('resize'), cols: z.number().int().min(2).max(500), rows: z.number().int().min(1).max(200) }),
]);
const tabIdSchema = z.union([z.literal('default'), z.uuid()]);

interface Ticket { context: RequestCtx; tabId: string }

export const sessionNameFor = (userId: string, tabId = 'default') =>
  `orvya-cli-${createHash('sha256').update(tabId === 'default' ? userId : JSON.stringify([userId, tabId])).digest('hex').slice(0, 32)}`;

/** O Laravel só pode pedir estes comandos: mesmo com o token do serviço, não há shell arbitrário na VPS. */
const ALLOWED_COMMANDS = [
  /^orvya-cli-close orvya-cli-[a-f0-9]{32}$/,
  /^orvya-cli-upload (png|jpg|webp|gif) \d{1,9}$/,
  /^orvya-cli-image orvya-cli-[a-f0-9]{32} [A-Za-z0-9_-]+$/,
  /^orvya-app-version-check$/,
  /^orvya-app-version-start [a-f0-9]{32} [A-Za-z0-9][A-Za-z0-9.-]{0,19}$/,
];
export const commandAllowed = (command: string) => ALLOWED_COMMANDS.some((pattern) => pattern.test(command));

const sockets = new Set<WebSocket>();
const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024, perMessageDeflate: false, handleProtocols: () => 'orvya-cli' });

let services: { prisma: PrismaService; redis: RedisService; audit: AuditService } | undefined;
function deps() {
  if (!services) {
    const prisma = new PrismaService();
    services = { prisma, redis: new RedisService(), audit: new AuditService(prisma) };
  }
  return services;
}

/** Sem CLI_SSH_CONFIG, arquivo ou chave: terminal desativado (503), como no original. */
export async function connection() {
  try {
    const path = config().CLI_SSH_CONFIG;
    if (!path) throw new Error('sem configuração');
    const target = connectionSchema.parse(JSON.parse(await readFile(path, 'utf8')));
    const privateKey = await readFile(target.privateKeyPath);
    return { ...target, privateKey };
  } catch {
    throw new HttpError(503, 'CLI_NOT_CONFIGURED', 'O terminal da VPS ainda não está configurado. Execute infra/scripts/install-cli.sh no servidor.');
  }
}

const fingerprintOf = (key: Buffer) => `SHA256:${createHash('sha256').update(key).digest('base64').replace(/=+$/, '')}`;

/** Comando sem PTY: não injeta comandos nem bytes da imagem no programa interativo. */
export async function remoteCommand(command: string, input?: Buffer): Promise<Buffer> {
  if (!commandAllowed(command)) throw new HttpError(403, 'FORBIDDEN', 'Comando não permitido.');
  const target = await connection();
  const ssh = new Client();
  return new Promise<Buffer>((resolve, reject) => {
    let done = false;
    const finish = (error?: Error, value?: Buffer) => {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      ssh.destroy();
      if (error) reject(error);
      else resolve(value!);
    };
    const failure = () => finish(new HttpError(502, 'UPSTREAM_ERROR', 'Não foi possível concluir a operação na VPS. Verifique a conexão e o helper instalado por infra/scripts/install-cli.sh.'));
    const timeout = setTimeout(failure, 30_000);
    ssh.on('error', failure);
    ssh.on('close', failure);
    ssh.on('ready', () => {
      ssh.exec(command, (error, stream) => {
        if (done) { stream?.destroy(); return; }
        if (error) { failure(); return; }
        const output: Buffer[] = [];
        let size = 0;
        stream.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_IMAGE_BYTES) { failure(); return; }
          output.push(chunk);
        });
        stream.stderr.resume();
        stream.on('error', failure);
        stream.on('close', (code: number) => {
          if (code !== 0 || !size) { failure(); return; }
          finish(undefined, Buffer.concat(output));
        });
        stream.end(input);
      });
    });
    ssh.connect({
      host: target.host, port: target.port, username: 'root', privateKey: target.privateKey,
      hostVerifier: (key: Buffer) => fingerprintOf(key) === target.hostFingerprint,
      algorithms: { serverHostKey: ['ssh-ed25519'] },
      readyTimeout: 15_000,
    });
  });
}

/** Mesma conferência de `canPlatformStream` no Laravel, direto no banco. */
export async function authorized(context: RequestCtx) {
  const { prisma } = deps();
  const session = await prisma.admin.session.findUnique({ where: { id: context.sessionId! }, include: { user: true } });
  const install = await prisma.admin.installationState.findUnique({ where: { id: 1 }, select: { firstSuperAdminId: true } });
  const now = new Date();
  return !!(session && session.userId === context.userId && session.kind === 'APP' && !session.impersonatedBy &&
    !session.revokedAt && session.expiresAt > now && session.absoluteExpiresAt > now &&
    session.user.isActive && hasPlatformPermission(session.user.platformRole, 'platform.ops.write', { platformAreas: session.user.platformAreas as never, isPrimarySuperAdmin: install?.firstSuperAdminId === session.userId }));
}

async function tabFor(userId: string, value: unknown) {
  const id = tabIdSchema.parse(value);
  const tab = await deps().prisma.admin.cliTerminal.findUnique({ where: { userId_id: { userId, id } } });
  if (!tab || tab.closedAt || tab.closing) throw new Error('aba indisponível');
  return tab;
}

/** Atende `upgrade` do servidor HTTP: recusa com 403 antes de abrir o WebSocket se algo falhar. */
export function upgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
  const reject = () => { socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'); };
  // Erros do socket durante a autenticação não podem derrubar o processo.
  socket.on('error', () => undefined);
  if (req.url !== CLI_SOCKET_PATH) { socket.destroy(); return; }
  void (async () => {
    if (req.headers.origin !== new URL(config().APP_URL).origin) return reject();
    const { prisma, redis } = deps();
    // O upgrade não passa pelo AuthGuard do Laravel: repete a allowlist do painel.
    const setting = await prisma.admin.globalSetting.findUnique({ where: { key: 'security' } });
    if (!ipAllowed(clientIpOf(req), (setting?.value as { superadminIpAllowlist?: unknown } | null)?.superadminIpAllowlist)) return reject();
    const protocols = String(req.headers['sec-websocket-protocol'] ?? '').split(',').map((p) => p.trim());
    const token = protocols.find((p) => /^ticket\.[a-f0-9]{64}$/.test(p))?.slice(7);
    if (!protocols.includes('orvya-cli') || !token) return reject();
    // GETDEL é atômico: nenhum processo pode reutilizar o ticket.
    const raw = await redis.client.getdel(`ops:cli:ticket:${token}`);
    if (!raw) return reject();
    const { context, tabId = 'default' } = JSON.parse(raw) as Ticket;
    const cookie = req.headers.cookie?.split(';').map((c) => c.trim()).find((c) => c.startsWith(`${SESSION_COOKIE}=`))?.slice(SESSION_COOKIE.length + 1);
    if (!cookie || createHash('sha256').update(decodeURIComponent(cookie)).digest('hex') !== context.sessionId || !(await authorized(context))) return reject();
    await tabFor(context.userId!, tabId);
    if (socket.destroyed) return;
    wss.handleUpgrade(req, socket, head, (ws) => {
      sockets.add(ws);
      void Ctx.run(context, () => open(ws, context, tabId)).catch(() => ws.close(1011, 'Não foi possível abrir o terminal.'));
    });
  })().catch(reject);
}

export function closeAll() {
  for (const ws of sockets) ws.terminate();
  wss.close();
}

async function open(ws: WebSocket, context: RequestCtx, tabId: string) {
  const { redis, audit } = deps();
  const id = randomUUID();
  const slotKey = `ops:cli:active:${context.userId}`;
  const startedAt = Date.now();
  const maxConnections = config().CLI_MAX_CONNECTIONS;
  let channel: ClientChannel | undefined;
  const ssh = new Client();
  let finished = false;
  let reserved = false;
  let opened = false;
  let cols = 100;
  let rows = 30;
  let lastInput = Date.now();
  let alive = true;
  let checking = false;
  let inputBytes = 0;
  let inputWindow = Date.now();
  let timer: NodeJS.Timeout | undefined;

  const send = (data: object) => {
    if (ws.readyState !== WebSocket.OPEN) return;
    if (ws.bufferedAmount > MAX_BUFFER) { finish('Conexão lenta. Reconecte o terminal.', 1008); return; }
    ws.send(JSON.stringify(data));
  };
  const finish = (reason: string, code = 1000) => {
    if (finished) return;
    finished = true;
    if (timer) clearInterval(timer);
    channel?.destroy();
    ssh.destroy();
    sockets.delete(ws);
    if (reserved) void redis.client.zrem(slotKey, id).catch(() => undefined);
    if (opened) void Ctx.run(context, () => audit.log({
      action: 'ops.cli.close', entity: 'Server', entityId: 'primary', tenantId: null,
      after: { connectionId: id, tabId, durationMs: Date.now() - startedAt, reason },
    })).catch(() => console.error('engine: falha ao auditar encerramento do terminal.'));
    if (ws.readyState === WebSocket.OPEN) {
      send({ type: 'closed', message: reason });
      ws.close(code, reason);
    }
    // Garante liberação mesmo quando o navegador deixa de responder ao close.
    const terminate = setTimeout(() => ws.terminate(), 2000);
    terminate.unref();
  };
  ws.on('close', () => finish('Terminal desconectado.'));
  ws.on('error', () => finish('Falha na conexão do terminal.', 1011));
  ws.on('pong', () => { alive = true; });
  ws.on('message', (data, binary) => {
    if (finished) return;
    try {
      if (binary) throw new Error('binary');
      if (Date.now() - inputWindow > 1000) { inputWindow = Date.now(); inputBytes = 0; }
      inputBytes += data.toString().length;
      if (inputBytes > 128 * 1024) throw new Error('rate');
      const message = messageSchema.parse(JSON.parse(data.toString()));
      if (message.type === 'resize') {
        cols = message.cols;
        rows = message.rows;
        channel?.setWindow(rows, cols, 0, 0);
      } else {
        lastInput = Date.now();
        if (channel && channel.writableLength + Buffer.byteLength(message.data) > MAX_BUFFER) throw new Error('buffer');
        channel?.write(message.data);
      }
    } catch { finish('Dados inválidos enviados ao terminal.', 1008); }
  });
  ssh.on('error', () => finish('Falha na conexão SSH. Verifique a configuração da VPS.', 1011));
  ssh.on('close', () => finish('A conexão SSH foi encerrada.'));

  try {
    // O limite é compartilhado; as reservas expiram mesmo se um processo cair.
    const count = await redis.client.eval(`
      redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', ARGV[1])
      if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[5]) then return 0 end
      redis.call('ZADD', KEYS[1], ARGV[2], ARGV[3])
      redis.call('PEXPIRE', KEYS[1], ARGV[4])
      return 1
    `, 1, slotKey, startedAt, startedAt + MAX_SESSION_MS, id, MAX_SESSION_MS + 60_000, maxConnections);
    reserved = count === 1;
    if (!reserved) { finish(`Limite de ${maxConnections} terminais simultâneos atingido.`, 1008); return; }
    if (finished) { await redis.client.zrem(slotKey, id); return; }
    const target = await connection();
    if (finished) return;
    // Não são registrados comandos ou saída, que podem conter credenciais.
    await audit.log({ action: 'ops.cli.open', entity: 'Server', entityId: 'primary', tenantId: null, after: { connectionId: id, tabId, host: target.host, username: 'root' } });
    opened = true;
    if (finished) return;
    timer = setInterval(() => {
      if (!alive) { finish('A conexão com o navegador foi perdida.'); return; }
      if (Date.now() - startedAt >= MAX_SESSION_MS) { finish('Conexão encerrada após 30 minutos. Reconecte para retomar o shell.'); return; }
      if (Date.now() - lastInput >= IDLE_MS) { finish('Conexão encerrada por inatividade. O shell continua na VPS.'); return; }
      alive = false;
      ws.ping();
      if (checking) return;
      checking = true;
      void authorized(context).then((ok) => {
        if (!ok) finish('Sua sessão expirou ou o acesso foi revogado.', 1008);
      }).catch(() => finish('Não foi possível validar sua sessão.', 1011)).finally(() => { checking = false; });
    }, 10_000);
    timer.unref();
    ssh.on('ready', () => {
      if (finished) return;
      // O mesmo usuário retoma seu tmux mesmo depois de recarregar, trocar de página ou reiniciar o serviço.
      const sessionName = sessionNameFor(context.userId!, tabId);
      ssh.exec(sessionName, { pty: { term: 'xterm-256color', cols, rows, width: 0, height: 0 } }, (err, stream) => {
        if (finished) { stream?.destroy(); return; }
        if (err) { finish('Não foi possível iniciar o shell da VPS.', 1011); return; }
        channel = stream;
        const output = (chunk: Buffer) => send({ type: 'output', data: chunk.toString('base64') });
        stream.on('data', output);
        stream.stderr.on('data', output);
        stream.on('error', () => finish('Falha no shell da VPS.', 1011));
        stream.on('close', () => finish('Shell encerrado.'));
        send({ type: 'ready', username: 'root' });
      });
    });
    ssh.connect({
      host: target.host, port: target.port, username: 'root', privateKey: target.privateKey,
      hostVerifier: (key: Buffer) => fingerprintOf(key) === target.hostFingerprint,
      algorithms: { serverHostKey: ['ssh-ed25519'] },
      readyTimeout: 15_000, keepaliveInterval: 10_000, keepaliveCountMax: 3,
    });
  } catch { finish('Não foi possível abrir o terminal. Verifique a configuração da VPS.', 1011); }
}
