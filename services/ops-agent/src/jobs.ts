import { randomBytes } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { AgentError, E } from './errors';

export type JobStatus = 'RUNNING' | 'SUCCEEDED' | 'FAILED';

export interface Job {
  id: string;
  kind: string;
  target: string;
  actor: string;
  operationId: string;
  status: JobStatus;
  output: string;
  startedAt: string;
  finishedAt: string | null;
  exitCode: number | null;
  result?: unknown;
  error?: { code: string; message: string; details?: unknown } | null;
}

const MAX_OUTPUT = 64 * 1024;
const RETENTION_MS = 24 * 3600 * 1000;

export interface JobContext {
  log: (line: string) => void;
  job: Job;
}

/** Jobs assíncronos do agente (doc 06 §B.6): memória 24 h + arquivo em `<stateDir>/jobs`. */
export class JobRegistry {
  private readonly jobs = new Map<string, Job>();
  private readonly dir: string | null;

  constructor(stateDir: string | null) {
    this.dir = stateDir ? join(stateDir, 'jobs') : null;
    if (this.dir) {
      try {
        mkdirSync(this.dir, { recursive: true });
      } catch {
        /* sem persistência */
      }
    }
  }

  running(kind: string, target?: string) {
    return [...this.jobs.values()].some((j) => j.status === 'RUNNING' && j.kind === kind && (target === undefined || j.target === target));
  }

  start(kind: string, target: string, meta: { actor: string; operationId: string }, fn: (c: JobContext) => Promise<unknown>): Job {
    const job: Job = {
      id: `job_${Date.now().toString(36)}${randomBytes(5).toString('hex')}`,
      kind,
      target,
      actor: meta.actor,
      operationId: meta.operationId,
      status: 'RUNNING',
      output: '',
      startedAt: new Date().toISOString(),
      finishedAt: null,
      exitCode: null,
      error: null,
    };
    this.jobs.set(job.id, job);
    const log = (line: string) => {
      job.output += line.endsWith('\n') ? line : `${line}\n`;
      if (job.output.length > MAX_OUTPUT) job.output = job.output.slice(job.output.length - MAX_OUTPUT);
    };
    setImmediate(async () => {
      try {
        job.result = await fn({ log, job });
        job.status = 'SUCCEEDED';
        if (job.exitCode === null) job.exitCode = 0;
      } catch (e) {
        job.status = 'FAILED';
        if (job.exitCode === null) job.exitCode = 1;
        const err = e instanceof AgentError ? { code: e.code, message: e.message, details: e.details } : { code: 'JOB_FAILED', message: (e as Error)?.message ?? String(e) };
        job.error = err;
        log(`ERRO: ${err.message}`);
      } finally {
        job.finishedAt = new Date().toISOString();
        this.persist(job);
        this.prune();
      }
    });
    return job;
  }

  get(id: string): Job {
    if (!/^job_[a-z0-9]+$/.test(id)) throw E.notFound('Job não encontrado.');
    const j = this.jobs.get(id);
    if (j) return j;
    if (this.dir) {
      try {
        return JSON.parse(readFileSync(join(this.dir, `${id}.json`), 'utf8'));
      } catch {
        /* não existe */
      }
    }
    throw E.notFound('Job não encontrado.');
  }

  /** Aguarda o término (testes e operações síncronas). */
  async wait(id: string, timeoutMs = 60_000): Promise<Job> {
    const end = Date.now() + timeoutMs;
    for (;;) {
      const j = this.get(id);
      if (j.status !== 'RUNNING') return j;
      if (Date.now() > end) throw E.timeout();
      await new Promise((r) => setTimeout(r, 50));
    }
  }

  private persist(job: Job) {
    if (!this.dir) return;
    try {
      writeFileSync(join(this.dir, `${job.id}.json`), JSON.stringify(job), { mode: 0o640 });
    } catch {
      /* best effort */
    }
  }

  private prune() {
    const cut = Date.now() - RETENTION_MS;
    for (const [id, j] of this.jobs) if (j.finishedAt && Date.parse(j.finishedAt) < cut) this.jobs.delete(id);
    if (!this.dir) return;
    try {
      for (const f of readdirSync(this.dir)) {
        const p = join(this.dir, f);
        if (statSync(p).mtimeMs < cut) unlinkSync(p);
      }
    } catch {
      /* best effort */
    }
  }
}
