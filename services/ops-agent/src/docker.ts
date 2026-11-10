import { AgentError, E } from './errors';

/**
 * Cliente HTTP do Docker Engine via docker-socket-proxy (TCP, `fetch` nativo). O agente nunca toca o socket.
 */
export class DockerClient {
  constructor(private readonly baseUrl: string) {}

  async request(method: string, path: string, opts: { query?: Record<string, string | number | boolean | undefined>; body?: unknown; timeoutMs?: number } = {}): Promise<Response> {
    const url = new URL(path, this.baseUrl);
    for (const [k, val] of Object.entries(opts.query ?? {})) if (val !== undefined) url.searchParams.set(k, String(val));
    let res: Response;
    try {
      res = await fetch(url, {
        method,
        headers: opts.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        signal: opts.timeoutMs === 0 ? undefined : AbortSignal.timeout(opts.timeoutMs ?? 30_000),
      });
    } catch (e) {
      if ((e as Error)?.name === 'TimeoutError') throw E.timeout('O Docker não respondeu a tempo.');
      throw E.docker();
    }
    return res;
  }

  /** Requisição JSON; erros do Engine viram erros do agente. */
  async json<T = any>(method: string, path: string, opts: Parameters<DockerClient['request']>[2] = {}): Promise<T> {
    const res = await this.request(method, path, opts);
    const text = await res.text();
    if (!res.ok) throw engineError(res.status, text);
    return (text ? JSON.parse(text) : undefined) as T;
  }
}

export function engineError(status: number, text: string): AgentError {
  let msg = text;
  try {
    msg = JSON.parse(text).message ?? text;
  } catch {
    /* texto */
  }
  msg = String(msg).slice(0, 500);
  if (status === 404) return E.notFound(msg.includes('image') ? 'Imagem não encontrada.' : 'Recurso Docker não encontrado.');
  if (status === 409) {
    if (/image is being used|conflict: unable to (delete|remove)/i.test(msg)) return E.conflict('IMAGE_IN_USE', 'A imagem está em uso por um container.', { engine: msg });
    if (/volume is in use/i.test(msg)) return E.conflict('VOLUME_IN_USE', 'O volume está em uso.', { engine: msg });
    return E.conflict('CONFLICT', msg);
  }
  if (status === 403) return E.notAllowed('O proxy do Docker bloqueou esta operação.');
  if (status === 304) return new AgentError(409, 'CONFLICT', 'O container já está nesse estado.');
  if (status >= 500 && /address already in use|port is already allocated/i.test(msg)) return E.conflict('PORT_IN_USE', 'A porta do host já está em uso.', { engine: msg });
  if (status === 400) return E.invalid(msg);
  return new AgentError(502, 'DOCKER_ERROR', msg || 'Erro no Docker Engine.');
}

/** Demultiplexa o stream de logs (cabeçalho de 8 bytes por frame quando sem TTY). */
export function demux(buf: Buffer, tty: boolean): { stream: 'stdout' | 'stderr'; text: string }[] {
  if (tty) return [{ stream: 'stdout', text: buf.toString('utf8') }];
  const out: { stream: 'stdout' | 'stderr'; text: string }[] = [];
  let i = 0;
  while (i + 8 <= buf.length) {
    const type = buf[i];
    const len = buf.readUInt32BE(i + 4);
    if (type > 2 || i + 8 + len > buf.length) break;
    out.push({ stream: type === 2 ? 'stderr' : 'stdout', text: buf.subarray(i + 8, i + 8 + len).toString('utf8') });
    i += 8 + len;
  }
  return out;
}

/** Demux incremental para streams (follow). */
export class DemuxStream {
  private buf = Buffer.alloc(0);
  private partial: Record<string, string> = { stdout: '', stderr: '' };
  constructor(private readonly tty: boolean, private readonly onLine: (stream: 'stdout' | 'stderr', line: string) => void) {}
  push(chunk: Buffer) {
    if (this.tty) return this.text('stdout', chunk.toString('utf8'));
    this.buf = Buffer.concat([this.buf, chunk]);
    while (this.buf.length >= 8) {
      const len = this.buf.readUInt32BE(4);
      if (this.buf.length < 8 + len) break;
      const stream = this.buf[0] === 2 ? 'stderr' : 'stdout';
      this.text(stream, this.buf.subarray(8, 8 + len).toString('utf8'));
      this.buf = this.buf.subarray(8 + len);
    }
  }
  private text(stream: 'stdout' | 'stderr', s: string) {
    const lines = (this.partial[stream] + s).split('\n');
    this.partial[stream] = lines.pop() ?? '';
    for (const l of lines) this.onLine(stream, l);
  }
}

export function splitTs(line: string): { ts: string | null; message: string } {
  const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)\s?(.*)$/.exec(line);
  return m ? { ts: m[1], message: m[2] } : { ts: null, message: line };
}

/** CPU % = (Δcpu_total / Δsystem) × online_cpus × 100; memória = usage − inactive_file. */
export function computeStats(s: any) {
  const cpuDelta = (s?.cpu_stats?.cpu_usage?.total_usage ?? 0) - (s?.precpu_stats?.cpu_usage?.total_usage ?? 0);
  const sysDelta = (s?.cpu_stats?.system_cpu_usage ?? 0) - (s?.precpu_stats?.system_cpu_usage ?? 0);
  const online = s?.cpu_stats?.online_cpus ?? s?.cpu_stats?.cpu_usage?.percpu_usage?.length ?? 1;
  const cpuPct = sysDelta > 0 && cpuDelta > 0 ? Math.round((cpuDelta / sysDelta) * online * 1000) / 10 : 0;
  const ms = s?.memory_stats ?? {};
  const inactive = ms.stats?.inactive_file ?? ms.stats?.total_inactive_file ?? 0;
  const memUsage = Math.max(0, (ms.usage ?? 0) - inactive);
  let rx = 0;
  let tx = 0;
  for (const n of Object.values<any>(s?.networks ?? {})) {
    rx += n.rx_bytes ?? 0;
    tx += n.tx_bytes ?? 0;
  }
  let blkRead = 0;
  let blkWrite = 0;
  for (const b of s?.blkio_stats?.io_service_bytes_recursive ?? []) {
    if (/read/i.test(b.op)) blkRead += b.value;
    if (/write/i.test(b.op)) blkWrite += b.value;
  }
  return { at: s?.read ?? new Date().toISOString(), cpuPct, memUsage, memLimit: ms.limit ?? 0, netRx: rx, netTx: tx, blkRead, blkWrite, pids: s?.pids_stats?.current ?? null };
}

const SECRET_ENV_KEY = /(PASS|SECRET|TOKEN|KEY|PRIVATE|CREDENTIAL)/i;
export const MASK = '••••';

/** Mascara valores de env (`KEY=VAL`) cujas chaves casam com o padrão de segredo (ou todos, se `all`). */
export function redactEnv(env: string[] | null | undefined, all = false): string[] {
  return (env ?? []).map((e) => {
    const i = e.indexOf('=');
    if (i < 0) return e;
    const k = e.slice(0, i);
    return all || SECRET_ENV_KEY.test(k) ? `${k}=${MASK}` : e;
  });
}
