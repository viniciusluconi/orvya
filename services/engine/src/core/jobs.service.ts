import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { Ctx } from './context';
import { AppError } from './errors';

type Handler = (data: any, job: JobRun) => Promise<unknown> | unknown;
type JobState = 'active' | 'completed' | 'failed';

interface JobRun {
  id: string;
  name: string;
  data: Record<string, any>;
  state: JobState;
  progress: number;
  returnvalue: unknown;
  failedReason: string | null;
  finishedAt: number | null;
}

const KEEP_FINISHED_MS = 24 * 3600_000;
const MAX_RUNS = 200;

/**
 * Shim de core/jobs.service.ts. Quem agenda e enfileira agora é o Laravel: `cron` e `register` só guardam o handler,
 * que `/v1/court/jobs/<nome>` executa (`runNow`). `enqueue` e `status` sustentam `dailyRun`/`jobStatus` do painel,
 * rodando o handler dentro deste processo e mantendo o estado em memória (some ao reiniciar o contêiner).
 */
@Injectable()
export class JobsService {
  private readonly log = new Logger('Jobs');
  private readonly handlers = new Map<string, Handler>();
  private readonly crons: { name: string; pattern: string }[] = [];
  private readonly runs = new Map<string, JobRun>();

  readonly queue = { getJob: async (id: string) => this.runs.get(id) };

  async ready() {}

  register(name: string, handler: Handler) {
    this.handlers.set(name, handler);
  }

  cron(name: string, pattern: string, handler: Handler) {
    this.handlers.set(name, handler);
    this.crons.push({ name, pattern });
  }

  listCrons() {
    return [...this.crons];
  }

  private handler(name: string) {
    const handler = this.handlers.get(name);
    if (!handler) throw new AppError(404, 'JOB_NOT_FOUND', `Job desconhecido: ${name}`);
    return handler;
  }

  /** Executa o handler e devolve o resultado, no contexto da requisição (cron disparado pelo Laravel). */
  async runNow(name: string, data: Record<string, unknown> = {}) {
    return this.handler(name)(data, { id: 'manual', name, data, state: 'active', progress: 0, returnvalue: null, failedReason: null, finishedAt: null });
  }

  /** Inicia o handler em segundo plano e devolve a referência para acompanhar por `status`. */
  async enqueue(name: string, data: Record<string, unknown> = {}, _opts: Record<string, unknown> = {}) {
    const handler = this.handler(name);
    const c = Ctx.get();
    const run: JobRun = {
      id: randomUUID(), name, data: { ...data, __tenantId: data.__tenantId ?? c.tenantId, __userId: c.userId },
      state: 'active', progress: 0, returnvalue: null, failedReason: null, finishedAt: null,
    };
    this.prune();
    this.runs.set(run.id, run);
    const ctx = { requestId: `job_${run.id}`, tenantId: run.data.__tenantId, userId: run.data.__userId };
    void Promise.resolve()
      .then(() => Ctx.run(ctx, () => handler(run.data, run)))
      .then((result) => {
        run.state = 'completed';
        run.returnvalue = result ?? null;
      })
      .catch((error: Error) => {
        run.state = 'failed';
        run.failedReason = error.message;
        this.log.error(`Job ${name} (${run.id}) falhou: ${error.message}`);
      })
      .finally(() => {
        run.finishedAt = Date.now();
      });
    return { id: run.id, name, data: run.data };
  }

  async status(id: string) {
    const run = this.runs.get(id);
    if (!run) return null;
    return { id: run.id, name: run.name, state: run.state, progress: run.progress, result: run.returnvalue ?? null, failedReason: run.failedReason };
  }

  private prune() {
    const now = Date.now();
    for (const [id, run] of this.runs) if (run.finishedAt && now - run.finishedAt > KEEP_FINISHED_MS) this.runs.delete(id);
    if (this.runs.size < MAX_RUNS) return;
    for (const [id, run] of this.runs) {
      if (run.finishedAt) this.runs.delete(id);
      if (this.runs.size < MAX_RUNS) return;
    }
  }
}
