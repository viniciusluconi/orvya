import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import os from 'node:os';
import type { AgentConfig } from './config';
import { DockerOps } from './docker-ops';
import { DemuxStream, DockerClient, splitTs } from './docker';
import { AgentError, E } from './errors';
import { HEADERS, NonceCache, verifyRequest } from './hmac';
import { JobRegistry } from './jobs';
import { ipAllowed } from './net';
import { MetricsSampler, ProcReader, topProcesses } from './proc';
import { SystemOps } from './system';

export const AGENT_VERSION = '1.0.0';

export interface Ctx {
  req: IncomingMessage;
  res: ServerResponse;
  params: Record<string, string>;
  query: URLSearchParams;
  body: any;
  actor: string;
  operationId: string;
  /** Assinada com a chave de leitura: nunca recebe valores de ambiente nem argumentos de containers. */
  readOnly: boolean;
}

/** Marca respostas já escritas pelo handler (SSE, text/plain). */
export const HANDLED = Symbol('handled');
type Handler = (c: Ctx) => Promise<unknown> | unknown;
interface Route {
  method: string;
  re: RegExp;
  keys: string[];
  handler: Handler;
  stream?: boolean;
  status?: number;
}

export interface AgentDeps {
  cfg: AgentConfig;
  secret: string;
  /** Chave restrita a GET (doc de operação: entregue ao worker, que só coleta). */
  readSecret?: string;
  proc?: ProcReader;
  docker?: DockerClient;
  stateDir?: string | null;
  log?: (entry: Record<string, unknown>) => void;
}

export class AgentServer {
  readonly routes: Route[] = [];
  readonly nonces: NonceCache;
  readonly jobs: JobRegistry;
  readonly sampler: MetricsSampler;
  readonly proc: ProcReader;
  readonly dockerOps: DockerOps;
  readonly system: SystemOps;
  private readonly streams = new Map<string, number>();
  private readonly active = new Set<() => void>();
  private bucket = { tokens: 0, at: Date.now() };
  private servers: Server[] = [];
  private readonly log: (e: Record<string, unknown>) => void;

  constructor(private readonly d: AgentDeps) {
    const cfg = d.cfg;
    this.nonces = new NonceCache(Math.max(cfg.auth.nonceTtlSeconds, cfg.auth.clockSkewSeconds * 2 + 5) * 1000);
    this.jobs = new JobRegistry(d.stateDir === undefined ? cfg.stateDir : d.stateDir);
    this.proc = d.proc ?? new ProcReader();
    this.sampler = new MetricsSampler(this.proc, cfg.sampleIntervalSeconds * 1000);
    this.dockerOps = new DockerOps(d.docker ?? new DockerClient(cfg.dockerProxyUrl), cfg, this.jobs);
    this.system = new SystemOps(cfg, this.jobs);
    this.bucket.tokens = cfg.limits.maxRequestsPerSecond;
    this.log = d.log ?? ((e) => process.stdout.write(`${JSON.stringify({ ts: new Date().toISOString(), ...e })}\n`));
    this.registerRoutes();
  }

  private add(method: string, path: string, handler: Handler, opts: { stream?: boolean; status?: number } = {}) {
    const keys: string[] = [];
    const re = new RegExp(`^${path.replace(/:(\w+)/g, (_m, k) => (keys.push(k), '([^/]+)'))}$`);
    this.routes.push({ method, re, keys, handler, ...opts });
  }

  // ------------------------------------------------------------------------------------------ rotas
  private registerRoutes() {
    const s = this.system;
    const dk = this.dockerOps;
    const actor = (c: Ctx) => ({ actor: c.actor, operationId: c.operationId });

    this.add('GET', '/v1/health', () => ({ ok: true, version: AGENT_VERSION }));
    this.add('GET', '/v1/info', () => this.info());
    this.add('GET', '/v1/metrics/current', () => this.currentMetrics());
    this.add('GET', '/v1/processes', (c) => {
      const sort = c.query.get('sort') === 'mem' ? 'mem' : 'cpu';
      const limit = Math.min(50, Math.max(1, Number(c.query.get('limit') ?? 15) || 15));
      return topProcesses(this.proc, sort, limit);
    });
    this.add('GET', '/v1/services', () => s.services());
    this.add('POST', '/v1/services/:unit/restart', (c) => s.restartService(c.params.unit, c.body, actor(c)), { status: 202 });
    this.add('GET', '/v1/logs/sources', () => s.sources());
    this.add('GET', '/v1/logs', (c) => s.logs(c.query));
    this.add('GET', '/v1/logs/download', async (c) => {
      const text = await s.download(c.query);
      c.res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      c.res.end(text);
      return HANDLED;
    });
    this.add('GET', '/v1/logs/stream', (c) => this.sse(c, (send, end) => s.stream(c.query.get('source'), c.query.get('q') ?? '', (l) => send('line', l), end)), { stream: true });
    this.add('GET', '/v1/backups', () => s.backups());
    this.add('POST', '/v1/ops/docker-prune', (c) => dk.dockerPrune({ images: c.body?.images === 'unused' ? 'unused' : c.body?.images === 'dangling' ? 'dangling' : undefined, containers: c.body?.containers !== false, networks: c.body?.networks !== false }, actor(c)), { status: 202 });
    this.add('POST', '/v1/ops/logrotate', (c) => s.oneshot('logrotate', actor(c)), { status: 202 });
    this.add('POST', '/v1/ops/backup', (c) => s.oneshot('backup', actor(c)), { status: 202 });
    this.add('GET', '/v1/jobs/:id', (c) => this.jobs.get(c.params.id));

    // Docker (§C.5)
    this.add('GET', '/v1/docker/info', () => dk.info());
    this.add('GET', '/v1/docker/containers', (c) => dk.listContainers(c.query.get('all') !== 'false'));
    this.add('POST', '/v1/docker/containers/validate', (c) => dk.validateSpec(c.body?.spec ?? c.body).then((r) => ({ valid: !r.violations.length, ...r })));
    this.add('POST', '/v1/docker/containers', (c) => dk.createContainer(c.body?.spec ?? c.body, actor(c)), { status: 202 });
    this.add('GET', '/v1/docker/containers/:id', (c) => dk.inspect(c.params.id, c.readOnly || c.query.get('maskAll') === 'true'));
    this.add('PUT', '/v1/docker/containers/:id', (c) => dk.recreateContainer(c.params.id, c.body, actor(c)), { status: 202 });
    this.add('DELETE', '/v1/docker/containers/:id', (c) => dk.removeContainer(c.params.id, { ...c.body, force: c.body?.force ?? c.query.get('force') === 'true' }));
    for (const a of ['start', 'stop', 'restart'] as const) this.add('POST', `/v1/docker/containers/:id/${a}`, (c) => dk.containerAction(c.params.id, a, c.body));
    this.add('POST', '/v1/docker/containers/:id/update-image', (c) => dk.recreateContainer(c.params.id, c.body, actor(c), { updateImage: true }), { status: 202 });
    this.add('GET', '/v1/docker/containers/:id/logs', (c) => dk.logs(c.params.id, Object.fromEntries(c.query)));
    this.add('GET', '/v1/docker/containers/:id/logs/stream', (c) => this.containerLogStream(c), { stream: true });
    this.add('GET', '/v1/docker/containers/:id/stats', (c) => dk.containerStats(c.params.id));
    this.add('GET', '/v1/docker/stats', () => dk.allStats());
    this.add('GET', '/v1/docker/images', () => dk.listImages());
    this.add('POST', '/v1/docker/images/pull', (c) => dk.pullImage(String(c.body?.image ?? ''), c.body?.tag ? String(c.body.tag) : undefined, actor(c)), { status: 202 });
    this.add('POST', '/v1/docker/images/prune', (c) => dk.pruneImages(c.body?.mode === 'unused' ? 'unused' : 'dangling', actor(c)), { status: 202 });
    this.add('DELETE', '/v1/docker/images/:id', (c) => dk.removeImage(decodeURIComponent(c.params.id)));
    this.add('GET', '/v1/docker/volumes', () => dk.listVolumes());
    this.add('POST', '/v1/docker/volumes', (c) => dk.createVolume(c.body), { status: 201 });
    this.add('DELETE', '/v1/docker/volumes/:name', (c) => dk.removeVolume(c.params.name));
    this.add('GET', '/v1/docker/networks', () => dk.listNetworks());
    this.add('POST', '/v1/docker/networks', (c) => dk.createNetwork(c.body), { status: 201 });
    this.add('DELETE', '/v1/docker/networks/:id', (c) => dk.removeNetwork(c.params.id));
    this.add('GET', '/v1/docker/stacks', () => dk.listStacks());
    this.add('POST', '/v1/docker/stacks/validate', (c) => {
      const r = dk.validateStack(String(c.body?.project ?? ''), c.body?.compose);
      return { valid: !r.violations.length, violations: r.violations, warnings: r.warnings };
    });
    this.add('GET', '/v1/docker/stacks/:project', (c) => dk.getStack(c.params.project));
    this.add('PUT', '/v1/docker/stacks/:project', (c) => dk.deployStack(c.params.project, c.body?.compose, actor(c)), { status: 202 });
    this.add('POST', '/v1/docker/stacks/:project/down', (c) => dk.downStack(c.params.project, actor(c)), { status: 202 });
  }

  async info() {
    let dockerVersion: string | null = null;
    try {
      dockerVersion = (await this.dockerOps.docker.json('GET', '/version', { timeoutMs: 3000 })).Version;
    } catch {
      /* docker fora */
    }
    const cpu = this.proc.cpuTimes();
    return {
      hostname: os.hostname(),
      os: this.proc.osRelease(),
      kernel: os.release(),
      arch: os.arch(),
      cpuCount: cpu.cores.length || os.cpus().length,
      memTotal: this.proc.meminfo().mem.total,
      agentVersion: AGENT_VERSION,
      uptimeSeconds: this.proc.uptimeSeconds(),
      bootTime: new Date(cpu.btime * 1000).toISOString(),
      dockerVersion,
    };
  }

  async currentMetrics() {
    const avg = await this.sampler.averages();
    const m = this.proc.meminfo();
    let containers: { running: number; total: number } | null = null;
    try {
      const list = await this.dockerOps.docker.json<any[]>('GET', '/containers/json', { query: { all: 1 }, timeoutMs: 5000 });
      containers = { running: list.filter((c) => c.State === 'running').length, total: list.length };
    } catch {
      /* docker fora */
    }
    return {
      at: new Date().toISOString(),
      cpuPct: avg.cpuPct,
      cpuPerCore: avg.cpuPerCore,
      cpuCount: avg.cpuPerCore.length,
      load: this.proc.loadavg(),
      mem: m.mem,
      swap: m.swap,
      mounts: this.proc.mounts(),
      ifaces: avg.ifaces,
      containers,
      uptimeSeconds: this.proc.uptimeSeconds(),
    };
  }

  // ------------------------------------------------------------------------------------------ SSE
  private sse(c: Ctx, open: (send: (event: string, data: unknown) => void, end: () => void) => () => void) {
    const key = c.actor || 'anon';
    const n = this.checkStreams(key);
    let closed = false;
    let stop: () => void = () => undefined;
    const end = () => {
      if (closed) return;
      closed = true;
      clearInterval(ping);
      clearTimeout(maxTimer);
      this.streams.set(key, Math.max(0, (this.streams.get(key) ?? 1) - 1));
      try {
        stop();
      } catch {
        /* já encerrado */
      }
      c.res.end();
    };
    const send = (event: string, data: unknown) => {
      if (!closed) c.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    // valida a fonte ANTES de abrir o stream (erros viram JSON)
    stop = open(send, end);
    this.streams.set(key, n + 1);
    c.res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    c.res.write(': conectado\n\n');
    const ping = setInterval(() => !closed && c.res.write(': ping\n\n'), 15_000);
    const maxTimer = setTimeout(() => {
      send('end', { reason: 'timeout' });
      end();
    }, this.d.cfg.limits.maxStreamMinutes * 60_000);
    this.active.add(end);
    c.res.on('close', () => {
      this.active.delete(end);
      end();
    });
    return HANDLED;
  }

  private checkStreams(key: string) {
    const n = this.streams.get(key) ?? 0;
    if (n >= this.d.cfg.limits.maxStreamsPerActor) throw E.rate('TOO_MANY_STREAMS', 'Limite de streams simultâneos atingido.');
    return n;
  }

  private async containerLogStream(c: Ctx) {
    this.checkStreams(c.actor || 'anon');
    const info = await this.dockerOps.inspectRaw(c.params.id);
    const needle = (c.query.get('q') ?? '').slice(0, 200).toLowerCase();
    const tail = Math.min(1000, Math.max(0, Number(c.query.get('tail') ?? 50) || 0));
    const ac = new AbortController();
    const res = await this.dockerOps.docker.request('GET', `/containers/${info.Id}/logs`, {
      query: { stdout: c.query.get('stdout') === 'false' ? 0 : 1, stderr: c.query.get('stderr') === 'false' ? 0 : 1, timestamps: 1, follow: 1, tail },
      timeoutMs: 0,
    });
    if (!res.ok || !res.body) throw E.docker('Não foi possível abrir os logs do container.');
    return this.sse(c, (send, end) => {
      const dm = new DemuxStream(!!info.Config?.Tty, (stream, line) => {
        const { ts, message } = splitTs(line);
        if (!needle || message.toLowerCase().includes(needle)) send('line', { ts, stream, message });
      });
      const reader = res.body!.getReader();
      (async () => {
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            dm.push(Buffer.from(value));
          }
        } catch {
          /* encerrado */
        }
        end();
      })();
      return () => {
        ac.abort();
        reader.cancel().catch(() => undefined);
      };
    });
  }

  // ------------------------------------------------------------------------------------------ HTTP
  private rateOk(): boolean {
    const now = Date.now();
    const rate = this.d.cfg.limits.maxRequestsPerSecond;
    this.bucket.tokens = Math.min(rate, this.bucket.tokens + ((now - this.bucket.at) / 1000) * rate);
    this.bucket.at = now;
    if (this.bucket.tokens < 1) return false;
    this.bucket.tokens -= 1;
    return true;
  }

  private sendError(res: ServerResponse, e: unknown) {
    const err = e instanceof AgentError ? e : new AgentError(500, 'INTERNAL', 'Erro interno do agente.');
    if (!(e instanceof AgentError)) this.log({ level: 'error', msg: String((e as Error)?.stack ?? e) });
    if (res.headersSent) return res.end();
    res.writeHead(err.status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: { code: err.code, message: err.message, details: err.details ?? {} } }));
  }

  async handle(req: IncomingMessage, res: ServerResponse) {
    const started = Date.now();
    const url = req.url ?? '/';
    const method = (req.method ?? 'GET').toUpperCase();
    let actor = '';
    let opId = '';
    let status = 200;
    try {
      if (!this.rateOk()) throw E.rate();
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const ch of req) {
        size += (ch as Buffer).length;
        if (size > this.d.cfg.limits.maxBodyBytes) throw E.tooLarge('Corpo da requisição maior que 512 KB.');
        chunks.push(ch as Buffer);
      }
      const raw = Buffer.concat(chunks);
      const readOnly = !!this.d.readSecret && req.headers[HEADERS.keyId] === this.d.cfg.auth.readKeyId;
      const v = verifyRequest(method, url, req.headers, raw, { secret: readOnly ? this.d.readSecret! : this.d.secret, keyId: readOnly ? this.d.cfg.auth.readKeyId : this.d.cfg.auth.keyId, clockSkewSeconds: this.d.cfg.auth.clockSkewSeconds, nonces: this.nonces });
      if (!v.ok) throw E.auth(v.code, v.message);
      if (readOnly && method !== 'GET') throw E.auth('AUTH_SCOPE', 'A chave de leitura não autoriza esta operação.');
      actor = v.actor;
      opId = v.operationId;
      const u = new URL(url, 'http://agent');
      let route: Route | undefined;
      let m: RegExpExecArray | null = null;
      let pathMatched = false;
      for (const r of this.routes) {
        m = r.re.exec(u.pathname);
        if (!m) continue;
        pathMatched = true;
        if (r.method === method) {
          route = r;
          break;
        }
      }
      if (!route || !m) throw pathMatched ? new AgentError(405, 'METHOD_NOT_ALLOWED', 'Método não permitido.') : E.notFound('Rota não encontrada.');
      let body: any = {};
      if (raw.length) {
        try {
          body = JSON.parse(raw.toString('utf8'));
        } catch {
          throw E.badRequest('JSON inválido.');
        }
      }
      const params = Object.fromEntries(route.keys.map((k, i) => [k, decodeURIComponent(m![i + 1])]));
      const ctx: Ctx = { req, res, params, query: u.searchParams, body, actor, operationId: opId, readOnly };
      const exec = Promise.resolve(route.handler(ctx));
      const out = route.stream
        ? await exec
        : await Promise.race([exec, new Promise((_r, rej) => setTimeout(() => rej(E.timeout()), this.d.cfg.limits.requestTimeoutMs).unref())]);
      if (out === HANDLED) return;
      status = route.status ?? 200;
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(out ?? { ok: true }));
    } catch (e) {
      status = e instanceof AgentError ? e.status : 500;
      this.sendError(res, e);
    } finally {
      if (method !== 'GET' || status >= 400)
        this.log({ level: status >= 500 ? 'error' : 'info', method, path: url.split('?')[0], status, actor, operationId: opId, ms: Date.now() - started });
    }
  }

  listen(): Promise<void> {
    const allowed = this.d.cfg.allowedClients;
    return Promise.all(
      this.d.cfg.listen.map(
        (addr) =>
          new Promise<void>((resolve, reject) => {
            const i = addr.lastIndexOf(':');
            const host = addr.slice(0, i).replace(/^\[|\]$/g, '');
            const port = Number(addr.slice(i + 1));
            const srv = createServer((req, res) => void this.handle(req, res));
            srv.on('connection', (sock) => {
              if (!ipAllowed(sock.remoteAddress, allowed)) {
                this.log({ level: 'warn', msg: 'conexão recusada', remote: sock.remoteAddress });
                sock.destroy();
              }
            });
            srv.headersTimeout = 10_000;
            srv.requestTimeout = 0; // streams/jobs controlam o próprio tempo
            srv.once('error', reject);
            srv.listen(port, host, () => {
              this.servers.push(srv);
              this.log({ level: 'info', msg: `ops-agent ${AGENT_VERSION} ouvindo em ${host}:${port}` });
              resolve();
            });
          }),
      ),
    ).then(() => undefined);
  }

  address(i = 0) {
    return this.servers[i]?.address();
  }

  async close() {
    this.sampler.stop();
    for (const end of [...this.active]) end();
    await Promise.all(this.servers.map((s) => new Promise((r) => { s.closeAllConnections?.(); s.close(() => r(null)); })));
  }
}
