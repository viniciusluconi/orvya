import { readdirSync, readFileSync, statfsSync } from 'node:fs';
import os from 'node:os';

/** Leitores de /proc (doc 06 §B.3). `root` permite fixtures em testes. */
export class ProcReader {
  constructor(public root = '/proc', public etc = '/etc') {}

  read(path: string): string {
    return readFileSync(`${this.root}/${path}`, 'utf8');
  }

  /** Totais de CPU (agregado + por núcleo): [idle, total] em jiffies. */
  cpuTimes(): { all: [number, number]; cores: [number, number][]; btime: number } {
    const out = { all: [0, 0] as [number, number], cores: [] as [number, number][], btime: 0 };
    for (const line of this.read('stat').split('\n')) {
      if (line.startsWith('cpu')) {
        const [name, ...v] = line.trim().split(/\s+/);
        const n = v.map(Number);
        const idle = (n[3] ?? 0) + (n[4] ?? 0); // idle + iowait
        const total = n.slice(0, 8).reduce((a, b) => a + b, 0); // user..steal (sem guest, já contido em user)
        if (name === 'cpu') out.all = [idle, total];
        else out.cores.push([idle, total]);
      } else if (line.startsWith('btime')) out.btime = Number(line.split(/\s+/)[1]);
    }
    return out;
  }

  meminfo() {
    const m: Record<string, number> = {};
    for (const line of this.read('meminfo').split('\n')) {
      const r = /^(\w+):\s+(\d+)(?:\s+kB)?/.exec(line);
      if (r) m[r[1]] = Number(r[2]) * 1024;
    }
    const total = m.MemTotal ?? 0;
    const available = m.MemAvailable ?? (m.MemFree ?? 0) + (m.Buffers ?? 0) + (m.Cached ?? 0);
    return {
      mem: { total, used: Math.max(0, total - available), available, buffers: m.Buffers ?? 0, cached: m.Cached ?? 0 },
      swap: { total: m.SwapTotal ?? 0, used: Math.max(0, (m.SwapTotal ?? 0) - (m.SwapFree ?? 0)) },
    };
  }

  loadavg() {
    const [a, b, c] = this.read('loadavg').trim().split(/\s+/).map(Number);
    return { '1': a, '5': b, '15': c };
  }

  uptimeSeconds() {
    return Math.floor(Number(this.read('uptime').split(/\s+/)[0]));
  }

  /** Contadores de rede (ignora lo e veth*). */
  netDev(): Record<string, { rx: number; tx: number; rxErrors: number; txErrors: number }> {
    const out: Record<string, { rx: number; tx: number; rxErrors: number; txErrors: number }> = {};
    for (const line of this.read('net/dev').split('\n').slice(2)) {
      const m = /^\s*([^:]+):\s*(.*)$/.exec(line);
      if (!m) continue;
      const name = m[1].trim();
      if (name === 'lo' || name.startsWith('veth')) continue;
      const v = m[2].trim().split(/\s+/).map(Number);
      out[name] = { rx: v[0], rxErrors: v[2], tx: v[8], txErrors: v[10] };
    }
    return out;
  }

  static REAL_FS = new Set(['ext4', 'ext3', 'ext2', 'xfs', 'btrfs', 'zfs', 'vfat', 'f2fs']);

  /** Montagens de sistemas de arquivos reais com uso via statfs (deduplicadas por dispositivo). */
  mounts(statfs: (p: string) => { bsize: number; blocks: number; bfree: number; bavail: number; files: number; ffree: number } = (p) => statfsSync(p) as any) {
    const byDev = new Map<string, { mount: string; fs: string; device: string }>();
    for (const line of this.read('mounts').split('\n')) {
      const [device, mount, fs] = line.split(' ');
      // Em execução dentro de container, a raiz é overlay. As camadas internas
      // do Docker continuam excluídas para não contar o mesmo disco várias vezes.
      if (!device || (!ProcReader.REAL_FS.has(fs) && !(fs === 'overlay' && mount === '/'))) continue;
      const mnt = mount.replace(/\\040/g, ' ');
      const prev = byDev.get(device);
      if (!prev || mnt.length < prev.mount.length) byDev.set(device, { mount: mnt, fs, device });
    }
    const out: { mount: string; fs: string; device: string; total: number; used: number; free: number; inodesTotal: number; inodesUsed: number }[] = [];
    for (const m of byDev.values()) {
      try {
        const s = statfs(m.mount);
        const total = s.blocks * s.bsize;
        out.push({ ...m, total, used: (s.blocks - s.bfree) * s.bsize, free: s.bavail * s.bsize, inodesTotal: s.files, inodesUsed: s.files - s.ffree });
      } catch {
        /* montagem inacessível no namespace do serviço */
      }
    }
    return out.sort((a, b) => a.mount.localeCompare(b.mount));
  }

  osRelease(): string {
    try {
      const r = /^PRETTY_NAME="?([^"\n]*)"?/m.exec(readFileSync(`${this.etc}/os-release`, 'utf8'));
      return r?.[1] ?? os.type();
    } catch {
      return os.type();
    }
  }

  users(): Map<number, string> {
    const map = new Map<number, string>();
    try {
      for (const line of readFileSync(`${this.etc}/passwd`, 'utf8').split('\n')) {
        const p = line.split(':');
        if (p.length > 2) map.set(Number(p[2]), p[0]);
      }
    } catch {
      /* sem passwd */
    }
    return map;
  }

  pids(): number[] {
    return readdirSync(this.root).filter((d) => /^\d+$/.test(d)).map(Number);
  }

  /** Snapshot de um processo; `null` se terminou durante a leitura. */
  proc(pid: number): { pid: number; comm: string; state: string; ticks: number; starttime: number; uid: number; rss: number; cmdline: string } | null {
    try {
      const stat = this.read(`${pid}/stat`);
      const close = stat.lastIndexOf(')');
      const comm = stat.slice(stat.indexOf('(') + 1, close);
      const f = stat.slice(close + 2).split(' ');
      // f[0]=state(3) f[11]=utime(14) f[12]=stime(15) f[19]=starttime(22)
      const status = this.read(`${pid}/status`);
      const uid = Number(/^Uid:\s+(\d+)/m.exec(status)?.[1] ?? -1);
      const rss = Number(/^VmRSS:\s+(\d+)/m.exec(status)?.[1] ?? 0) * 1024;
      let cmdline = '';
      try {
        cmdline = this.read(`${pid}/cmdline`).replace(/\0+$/, '').split('\0').join(' ');
      } catch {
        /* sem cmdline */
      }
      return { pid, comm, state: f[0], ticks: Number(f[11]) + Number(f[12]), starttime: Number(f[19]), uid, rss, cmdline };
    } catch {
      return null;
    }
  }
}

const SECRET_ARG = /((?:^|\s)--?[\w.-]*(?:pass|pwd|secret|token|key|auth|credential)[\w.-]*(?:=|\s+))(\S+)/gi;
const SECRET_ENV = /(\b[A-Z0-9_]*(?:PASS|PWD|SECRET|TOKEN|KEY|CREDENTIAL)[A-Z0-9_]*=)(\S+)/g;
const URL_CRED = /(\w+:\/\/[^:\s/@]+:)([^@\s]+)(@)/g;

/** Mascara argumentos com padrão de segredo e limita a 200 caracteres. */
export function maskCommand(cmd: string): string {
  const masked = cmd
    .replace(URL_CRED, '$1••••$3')
    .replace(SECRET_ENV, '$1••••')
    .replace(SECRET_ARG, (_m, p1: string) => `${p1}••••`);
  return masked.length > 200 ? `${masked.slice(0, 199)}…` : masked;
}

export interface ProcessRow {
  pid: number;
  user: string;
  command: string;
  cpuPct: number;
  memPct: number;
  rssBytes: number;
  state: string;
  startedAt: string;
}

const CLK_TCK = 100;

export async function topProcesses(pr: ProcReader, sort: 'cpu' | 'mem', limit: number, sampleMs = 500): Promise<ProcessRow[]> {
  const t0 = pr.cpuTimes().all[1];
  const first = new Map<number, number>();
  for (const pid of pr.pids()) {
    const p = pr.proc(pid);
    if (p) first.set(pid, p.ticks);
  }
  await new Promise((r) => setTimeout(r, sampleMs));
  const cpu = pr.cpuTimes();
  const totalDelta = Math.max(1, cpu.all[1] - t0);
  const ncpu = Math.max(1, cpu.cores.length);
  const memTotal = pr.meminfo().mem.total || 1;
  const users = pr.users();
  const rows: ProcessRow[] = [];
  for (const pid of pr.pids()) {
    const p = pr.proc(pid);
    if (!p) continue;
    const prev = first.get(pid) ?? p.ticks;
    // Δticks do processo / Δticks totais (somados entre núcleos) × nº núcleos × 100 → % de um núcleo (estilo top)
    const cpuPct = Math.round(((p.ticks - prev) / totalDelta) * ncpu * 1000) / 10;
    rows.push({
      pid,
      user: users.get(p.uid) ?? String(p.uid),
      command: maskCommand(p.cmdline || `[${p.comm}]`),
      cpuPct: Math.max(0, cpuPct),
      memPct: Math.round((p.rss / memTotal) * 1000) / 10,
      rssBytes: p.rss,
      state: p.state,
      startedAt: new Date((cpu.btime + p.starttime / CLK_TCK) * 1000).toISOString(),
    });
  }
  rows.sort((a, b) => (sort === 'mem' ? b.rssBytes - a.rssBytes : b.cpuPct - a.cpuPct || b.rssBytes - a.rssBytes));
  return rows.slice(0, limit);
}

interface Sample {
  at: number;
  cpu: { all: [number, number]; cores: [number, number][] };
  net: Record<string, { rx: number; tx: number; rxErrors: number; txErrors: number }>;
}

/** Amostrador periódico: mantém as amostras dos últimos 60 s para médias de CPU e rede. */
export class MetricsSampler {
  private samples: Sample[] = [];
  private timer?: NodeJS.Timeout;
  constructor(private readonly pr: ProcReader, private readonly intervalMs = 10_000, private readonly windowMs = 60_000) {}

  start() {
    this.take();
    this.timer = setInterval(() => this.take(), this.intervalMs);
    this.timer.unref();
  }
  stop() {
    if (this.timer) clearInterval(this.timer);
  }

  take(now = Date.now()) {
    const c = this.pr.cpuTimes();
    this.samples.push({ at: now, cpu: { all: c.all, cores: c.cores }, net: this.pr.netDev() });
    const cutoff = now - this.windowMs - this.intervalMs;
    while (this.samples.length > 2 && this.samples[0].at < cutoff) this.samples.shift();
  }

  /** Média dos deltas na janela. Com menos de 2 amostras, mede 1 s na hora. */
  async averages(): Promise<{ cpuPct: number; cpuPerCore: number[]; ifaces: { name: string; rxBps: number; txBps: number; rxErrors: number; txErrors: number }[] }> {
    if (this.samples.length < 2) {
      await new Promise((r) => setTimeout(r, 1000));
      this.take();
    }
    const a = this.samples[0];
    const b = this.samples[this.samples.length - 1];
    const pct = (x: [number, number], y: [number, number]) => {
      const dt = y[1] - x[1];
      return dt > 0 ? Math.round((1 - (y[0] - x[0]) / dt) * 1000) / 10 : 0;
    };
    const secs = Math.max(0.001, (b.at - a.at) / 1000);
    const ifaces = Object.entries(b.net).map(([name, v]) => {
      const p = a.net[name] ?? v;
      return {
        name,
        rxBps: Math.max(0, Math.round(((v.rx - p.rx) * 8) / secs)),
        txBps: Math.max(0, Math.round(((v.tx - p.tx) * 8) / secs)),
        rxErrors: v.rxErrors,
        txErrors: v.txErrors,
      };
    });
    return {
      cpuPct: Math.max(0, pct(a.cpu.all, b.cpu.all)),
      cpuPerCore: b.cpu.cores.map((c, i) => Math.max(0, pct(a.cpu.cores[i] ?? c, c))),
      ifaces,
    };
  }
}
