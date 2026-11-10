import { closeSync, openSync, readdirSync, readSync, statSync, readFileSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import type { AgentConfig } from './config';
import { E } from './errors';
import { run, spawnLines } from './exec';
import type { Actor } from './docker-ops';
import type { JobRegistry } from './jobs';

const MAX_SCAN = 50_000;

export interface LogLine {
  ts: string | null;
  priority?: number;
  message: string;
}

/** Serviços systemd (allowlist), logs (journald/arquivos), backups e jobs oneshot. */
export class SystemOps {
  constructor(private readonly cfg: AgentConfig, private readonly jobs: JobRegistry) {}

  service(unit: string) {
    const s = this.cfg.services.find((x) => x.unit === unit);
    if (!s) throw E.notAllowed('Unidade fora da allowlist.');
    return s;
  }

  async services() {
    const props = ['Id', 'Description', 'LoadState', 'ActiveState', 'SubState', 'ActiveEnterTimestamp', 'MainPID', 'MemoryCurrent'];
    const units = this.cfg.services.map((s) => s.unit);
    const res = await run(this.cfg.bins.systemctl, ['show', '--no-pager', `--property=${props.join(',')}`, ...units], { timeoutMs: 10_000 });
    const blocks = res.stdout.split(/\n\n/).filter((b) => b.trim());
    return this.cfg.services.map((s, i) => {
      const p: Record<string, string> = {};
      for (const line of (blocks[i] ?? '').split('\n')) {
        const k = line.indexOf('=');
        if (k > 0) p[line.slice(0, k)] = line.slice(k + 1);
      }
      const mem = Number(p.MemoryCurrent);
      const since = p.ActiveEnterTimestamp ? Date.parse(p.ActiveEnterTimestamp.replace(/^\w{3} /, '')) : NaN;
      return {
        unit: s.unit,
        label: s.label,
        description: p.Description ?? null,
        loadState: p.LoadState ?? 'unknown',
        activeState: p.ActiveState ?? 'unknown',
        subState: p.SubState ?? 'unknown',
        since: Number.isFinite(since) ? new Date(since).toISOString() : null,
        mainPid: Number(p.MainPID) || null,
        memoryBytes: Number.isFinite(mem) && mem < 2 ** 60 ? mem : null,
        restartAllowed: s.restart,
        reinforced: !!s.reinforced,
      };
    });
  }

  restartService(unit: string, body: any, a: Actor) {
    const s = this.service(unit);
    if (!s.restart) throw E.notAllowed(`A unidade ${unit} não pode ser reiniciada pelo painel.`);
    if (s.reinforced && body?.confirm !== unit) throw E.confirm(`Digite o nome da unidade (${unit}) para confirmar.`, { confirmName: unit });
    if (this.jobs.running('service.restart', unit)) throw E.conflict('JOB_RUNNING', 'Já existe um reinício em andamento.');
    const job = this.jobs.start('service.restart', unit, a, async ({ log, job }) => {
      log(`systemctl restart ${unit}`);
      const r = await run(this.cfg.bins.systemctl, ['restart', '--no-ask-password', unit], { timeoutMs: 120_000 });
      job.exitCode = r.code;
      if (r.stdout.trim()) log(r.stdout.trim());
      if (r.stderr.trim()) log(r.stderr.trim());
      if (r.code !== 0) throw E.conflict('SERVICE_RESTART_FAILED', `Falha ao reiniciar ${unit} (código ${r.code}).`);
      log('Reiniciado.');
      return { unit };
    });
    return { jobId: job.id };
  }

  oneshot(kind: 'backup' | 'logrotate', a: Actor) {
    const unit = this.cfg.oneshotJobs[kind];
    if (!unit) throw E.notAllowed('Operação não configurada neste servidor.');
    const jobKind = kind === 'backup' ? 'backup.run' : 'logs.rotate';
    if (this.jobs.running(jobKind)) throw E.conflict(kind === 'backup' ? 'BACKUP_RUNNING' : 'JOB_RUNNING', kind === 'backup' ? 'Já existe um backup em andamento.' : 'Já existe uma rotação em andamento.');
    const job = this.jobs.start(jobKind, unit, a, async ({ log, job }) => {
      const since = new Date(Date.now() - 1000);
      log(`systemctl start ${unit}`);
      const r = await run(this.cfg.bins.systemctl, ['start', '--no-ask-password', unit], { timeoutMs: 60 * 60_000 });
      job.exitCode = r.code;
      const j = await run(this.cfg.bins.journalctl, ['-u', unit, '--since', fmtJournalDate(since), '-o', 'cat', '--no-pager', '-n', '2000'], { timeoutMs: 15_000 });
      if (j.stdout.trim()) log(j.stdout.trim());
      if (r.stderr.trim()) log(r.stderr.trim());
      if (r.code !== 0) throw E.conflict('ONESHOT_FAILED', `${unit} terminou com erro (código ${r.code}).`);
      return { unit };
    });
    return { jobId: job.id };
  }

  backups() {
    const out: { file: string; sizeBytes: number; createdAt: string; kind: string }[] = [];
    // The public index contains only completed-set metadata. It allows this
    // unprivileged agent to report backup health without reading DBs or secrets.
    const indexPath = join(this.cfg.backupsDir, 'index.json');
    try {
      const info = lstatSync(indexPath);
      if (!info.isFile() || info.isSymbolicLink() || info.size > 2_000_000) throw new Error('Invalid index');
      const index = JSON.parse(readFileSync(indexPath, 'utf8')) as { version?: number; backups?: unknown[] };
      if (index.version !== 1 || !Array.isArray(index.backups)) throw new Error('Invalid index');
      for (const value of index.backups) {
        const row = value as { file?: unknown; sizeBytes?: unknown; createdAt?: unknown; kind?: unknown };
        if (typeof row.file !== 'string' || !/^((daily|weekly|monthly)\/orvya-[0-9TZ-]+-[a-f0-9]{8}|vps-[0-9]{8}T[0-9]{6}Z)$/.test(row.file) ||
          typeof row.sizeBytes !== 'number' || !Number.isSafeInteger(row.sizeBytes) || row.sizeBytes < 0 ||
          typeof row.createdAt !== 'string' || !Number.isFinite(Date.parse(row.createdAt)) || row.kind !== 'bundle') throw new Error('Invalid record');
        out.push({ file: row.file, sizeBytes: row.sizeBytes, createdAt: row.createdAt, kind: 'bundle' });
      }
      return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw E.conflict('BACKUP_INDEX_INVALID', 'O índice de backups não pôde ser validado.');
    }
    const walk = (dir: string, depth: number) => {
      let entries: string[] = [];
      try {
        entries = readdirSync(dir);
      } catch {
        return;
      }
      for (const f of entries) {
        if (f.startsWith('.') || f === 'secrets') continue;
        const p = join(dir, f);
        try {
          const st = lstatSync(p);
          if (st.isSymbolicLink()) continue;
          if (st.isDirectory() && depth < 2) walk(p, depth + 1);
          else if (st.isFile())
            out.push({ file: p.slice(this.cfg.backupsDir.length + 1), sizeBytes: st.size, createdAt: st.mtime.toISOString(), kind: /\.dump$|postgres|pg/.test(f) ? 'postgres' : /minio/.test(f) ? 'minio' : 'other' });
        } catch {
          /* ignora */
        }
      }
    };
    walk(this.cfg.backupsDir, 0);
    return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  sources() {
    return {
      journald: this.cfg.logSources.journald,
      files: this.cfg.logSources.files.map((f) => {
        let sizeBytes: number | null = null;
        try {
          sizeBytes = statSync(f.path).size;
        } catch {
          /* inexistente */
        }
        return { id: f.id, path: f.path, sizeBytes };
      }),
      containers: 'via /v1/docker',
    };
  }

  /** Resolve `journald:<unit>` ou `file:<id>` contra a allowlist. */
  resolveSource(source: string | null): { kind: 'journald'; unit: string } | { kind: 'file'; path: string; id: string } {
    if (!source) throw E.invalid('Informe a fonte.');
    const [kind, ...rest] = source.split(':');
    const id = rest.join(':');
    if (kind === 'journald' && this.cfg.logSources.journald.includes(id)) return { kind, unit: id };
    if (kind === 'file') {
      const f = this.cfg.logSources.files.find((x) => x.id === id);
      if (f) return { kind, path: f.path, id };
    }
    throw E.notAllowed('Fonte de log fora da allowlist.');
  }

  async logs(q: URLSearchParams) {
    const src = this.resolveSource(q.get('source'));
    const needle = (q.get('q') ?? '').slice(0, 200).toLowerCase();
    const limit = Math.min(1000, Math.max(1, Number(q.get('limit') ?? 200) || 200));
    const cursor = q.get('cursor') ?? '';
    const since = q.get('since');
    const until = q.get('until');
    if ((since && Number.isNaN(Date.parse(since))) || (until && Number.isNaN(Date.parse(until)))) throw E.invalid('Período inválido.');
    if (src.kind === 'journald') {
      const args = ['-u', src.unit, '-o', 'json', '--no-pager', '-n', String(MAX_SCAN)];
      const forward = q.get('direction') === 'forward';
      if (!forward) args.push('-r');
      const pr = q.get('priority');
      if (pr) {
        if (!/^[0-7](\.\.[0-7])?$/.test(pr.replace('-', '..'))) throw E.invalid('Prioridade inválida (0–7).');
        args.push('-p', pr.replace('-', '..'));
      }
      if (cursor) {
        if (!/^[\w=;-]{10,400}$/.test(cursor)) throw E.invalid('Cursor inválido.');
        args.push(forward ? `--after-cursor=${cursor}` : `--cursor=${cursor}`);
      }
      if (since) args.push('--since', fmtJournalDate(new Date(since)));
      if (until) args.push('--until', fmtJournalDate(new Date(until)));
      return new Promise<{ lines: LogLine[]; nextCursor: string | null; scannedLines: number; truncated: boolean }>((resolve) => {
        const lines: LogLine[] = [];
        let scanned = 0;
        let last: string | null = null;
        let done = false;
        const finish = (truncated: boolean) => {
          if (done) return;
          done = true;
          child.kill('SIGTERM');
          resolve({ lines, nextCursor: lines.length >= limit || truncated ? last : null, scannedLines: scanned, truncated });
        };
        const child = spawnLines(this.cfg.bins.journalctl, args, (raw) => {
          if (done || !raw.trim()) return;
          let j: any;
          try {
            j = JSON.parse(raw);
          } catch {
            return;
          }
          if (cursor && !forward && j.__CURSOR === cursor) return;
          scanned++;
          last = j.__CURSOR ?? last;
          const msg = Array.isArray(j.MESSAGE) ? Buffer.from(j.MESSAGE).toString('utf8') : String(j.MESSAGE ?? '');
          if (!needle || msg.toLowerCase().includes(needle))
            lines.push({ ts: j.__REALTIME_TIMESTAMP ? new Date(Number(j.__REALTIME_TIMESTAMP) / 1000).toISOString() : null, priority: j.PRIORITY !== undefined ? Number(j.PRIORITY) : undefined, message: msg });
          if (lines.length >= limit) finish(false);
          else if (scanned >= MAX_SCAN) finish(true);
        }, () => finish(false));
        setTimeout(() => finish(true), 20_000).unref();
      });
    }
    return readFileBackward(src.path, { cursor: cursor ? Number(cursor) : null, needle, limit, since, until });
  }

  /** Abre um stream (SSE) de uma fonte; retorna função de encerramento. */
  stream(source: string | null, needle: string, onLine: (l: LogLine) => void, onEnd: () => void): () => void {
    const src = this.resolveSource(source);
    const n = needle.slice(0, 200).toLowerCase();
    if (src.kind === 'journald') {
      const child = spawnLines(this.cfg.bins.journalctl, ['-u', src.unit, '-f', '-o', 'json', '-n', '0', '--no-pager'], (raw) => {
        try {
          const j = JSON.parse(raw);
          const msg = String(j.MESSAGE ?? '');
          if (!n || msg.toLowerCase().includes(n)) onLine({ ts: j.__REALTIME_TIMESTAMP ? new Date(Number(j.__REALTIME_TIMESTAMP) / 1000).toISOString() : null, priority: Number(j.PRIORITY), message: msg });
        } catch {
          /* ignora */
        }
      }, onEnd);
      return () => child.kill('SIGTERM');
    }
    const child = spawnLines(this.cfg.bins.tail, ['-F', '-n', '0', src.path], (raw) => {
      if (!n || raw.toLowerCase().includes(n)) onLine(parseFileLine(raw));
    }, onEnd);
    return () => child.kill('SIGTERM');
  }

  async download(q: URLSearchParams): Promise<string> {
    const max = this.cfg.limits.maxLogBytesPerRequest;
    const src = this.resolveSource(q.get('source'));
    const since = q.get('since');
    const until = q.get('until');
    if (src.kind === 'journald') {
      const args = ['-u', src.unit, '-o', 'short-iso', '--no-pager'];
      if (since) args.push('--since', fmtJournalDate(new Date(since)));
      if (until) args.push('--until', fmtJournalDate(new Date(until)));
      const r = await run(this.cfg.bins.journalctl, args, { timeoutMs: 30_000 });
      if (Buffer.byteLength(r.stdout) > max) throw E.tooLarge('O log excede 10 MB; reduza o período.');
      return r.stdout;
    }
    const st = statSync(src.path);
    if (!since && !until && st.size > max) throw E.tooLarge('O arquivo excede 10 MB; informe um período.');
    const r = await readFileBackward(src.path, { cursor: null, needle: '', limit: MAX_SCAN, since, until });
    const text = r.lines.reverse().map((l) => l.message).join('\n');
    if (Buffer.byteLength(text) > max) throw E.tooLarge('O log excede 10 MB; reduza o período.');
    return text;
  }
}

function fmtJournalDate(d: Date) {
  return d.toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC').replace(/Z$/, ' UTC');
}

const ISO_PREFIX = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2}))\s/;
export function parseFileLine(line: string): LogLine {
  const m = ISO_PREFIX.exec(line);
  if (m) {
    const t = Date.parse(m[1]);
    return { ts: Number.isFinite(t) ? new Date(t).toISOString() : null, message: line };
  }
  return { ts: null, message: line };
}

/** Lê um arquivo de trás para frente a partir do offset `cursor` (bytes); próxima página = offset retornado. */
export function readFileBackward(path: string, o: { cursor: number | null; needle: string; limit: number; since?: string | null; until?: string | null }) {
  let fd: number;
  try {
    fd = openSync(path, 'r');
  } catch {
    throw E.notFound('Arquivo de log não encontrado.');
  }
  try {
    const size = statSync(path).size;
    let pos = o.cursor === null || o.cursor > size || o.cursor < 0 ? size : o.cursor;
    const lines: LogLine[] = [];
    let scanned = 0;
    let rest = Buffer.alloc(0);
    const sinceT = o.since ? Date.parse(o.since) : null;
    const untilT = o.until ? Date.parse(o.until) : null;
    let lineStart = pos;
    let stop = false;
    /** Processa uma linha completa que começa em `off`; retorna true para parar. */
    const take = (line: string, off: number): boolean => {
      lineStart = off;
      if (!line) return false;
      scanned++;
      const parsed = parseFileLine(line);
      const t = parsed.ts ? Date.parse(parsed.ts) : null;
      if (t !== null && sinceT !== null && t < sinceT) return true;
      const inRange = t === null || untilT === null || t <= untilT;
      if (inRange && (!o.needle || line.toLowerCase().includes(o.needle))) lines.push(parsed);
      return lines.length >= o.limit || scanned >= MAX_SCAN;
    };
    while (pos > 0 && !stop) {
      const len = Math.min(64 * 1024, pos);
      pos -= len;
      const buf = Buffer.alloc(len);
      readSync(fd, buf, 0, len, pos);
      const data = Buffer.concat([buf, rest]);
      let end = data.length;
      for (let i = data.length - 1; i >= 0; i--) {
        if (data[i] !== 0x0a) continue;
        if (take(data.subarray(i + 1, end).toString('utf8'), pos + i + 1)) {
          stop = true;
          break;
        }
        end = i;
      }
      rest = data.subarray(0, end);
    }
    if (!stop && pos === 0 && rest.length) {
      take(rest.toString('utf8'), 0);
      lineStart = 0;
    }
    return { lines, nextCursor: lineStart > 0 ? String(lineStart) : null, scannedLines: scanned, truncated: scanned >= MAX_SCAN };
  } finally {
    closeSync(fd);
  }
}
