import { useCallback, useEffect, useId, useRef, useSyncExternalStore } from 'react';
import type { ToastResult } from '@orvya/ui';
import { api, ApiError } from '@/lib/api';

export interface JobStatus {
  id: string;
  state: string;
  progress: number | object;
  result: {
    total: number;
    done: number;
    failed: number;
    errors: { id: string; title?: string; message: string }[];
  } | null;
  failedReason: string | null;
}

/** Textos do aviso da ação: em andamento e concluída (singular e plural, para a contagem final). */
export interface JobMessages {
  /** Ex.: "Encerrando 50 processos". */
  running: string;
  /** Ex.: ["processo encerrado", "processos encerrados"]. */
  done: [string, string];
}

/** Ação em segundo plano acompanhada pelo app: um ou mais jobs (`GET /jobs/:id`) em sequência. */
export interface BackgroundJob extends JobMessages {
  key: string;
  ids: string[];
  /** Itens de cada job (lotes), para mostrar "35 de 50" com o progresso real informado pelo servidor. */
  sizes: number[];
  index: number;
  status: JobStatus | null;
  /** Prefixos de consulta atualizados ao concluir, mesmo com a página fechada. */
  invalidate: string[][];
  /** Consultas seguidas sem resposta (rede/servidor); ao passar do limite, o acompanhamento é encerrado. */
  misses: number;
}

/** Quem mostra o andamento e a conclusão das ações (o BackgroundJobsHost, com o toast do app). */
export interface BackgroundJobNotifier {
  progress: (job: BackgroundJob) => void;
  /** `override`: desfecho escolhido pela página que iniciou a ação, quando ela está aberta. */
  done: (job: BackgroundJob, status: JobStatus, override: ToastResult | void) => void;
}

const STORAGE_KEY = 'orvya:background-jobs';
const POLL_MS = 1200;
/** ~1 a 2 minutos sem conseguir consultar o servidor: o acompanhamento é dado como perdido. */
const MAX_MISSES = 60;
/** Estado sintético: o app deixou de acompanhar (a ação pode ter terminado no servidor). */
export const JOB_LOST = 'lost';
const UNAVAILABLE_REASON = 'A ação não está mais disponível para acompanhamento.';

/*
 * Registro único do app: o acompanhamento não depende da página que iniciou a ação. Ao sair dela, o
 * job continua no servidor e aqui; ao voltar, a página reencontra a ação pela chave. O aviso (toast) de
 * cada ação é um só, atualizado do início à conclusão pelo `notifier` registrado pelo AppShell.
 */
const jobs = new Map<string, BackgroundJob>();
const finished = new Map<string, JobStatus[]>();
const handlers = new Map<string, (status: JobStatus) => ToastResult | void>();
const listeners = new Set<() => void>();
let snapshot: BackgroundJob[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let notifier: BackgroundJobNotifier | null = null;

function emit() {
  snapshot = [...jobs.values()];
  try {
    sessionStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(snapshot.map(({ status: _status, misses: _misses, ...job }) => job)),
    );
  } catch {
    /* sem armazenamento: o acompanhamento segue enquanto a aba estiver aberta */
  }
  for (const job of snapshot) notifier?.progress(job);
  for (const listener of listeners) listener();
}

function combine(statuses: JobStatus[], last: JobStatus): JobStatus {
  return {
    ...last,
    state: statuses.some((s) => s.state === 'failed') ? 'failed' : 'completed',
    failedReason: statuses.find((s) => s.state === 'failed')?.failedReason ?? last.failedReason,
    result:
      statuses.length === 1
        ? last.result
        : statuses.some((s) => s.result)
          ? {
              total: statuses.reduce((n, s) => n + (s.result?.total ?? 0), 0),
              done: statuses.reduce((n, s) => n + (s.result?.done ?? 0), 0),
              failed: statuses.reduce((n, s) => n + (s.result?.failed ?? 0), 0),
              errors: statuses.flatMap((s) => s.result?.errors ?? []),
            }
          : null,
  };
}

function finish(key: string, job: BackgroundJob, result: JobStatus) {
  finished.delete(key);
  jobs.delete(key);
  const override = handlers.get(key)?.(result);
  notifier?.done(job, result, override);
}

async function tick() {
  timer = null;
  for (const key of [...jobs.keys()]) {
    // Lote concluído com outros na fila: o próximo é consultado na hora.
    for (;;) {
      const job = jobs.get(key);
      if (!job) break;
      let status: JobStatus;
      try {
        status = await api.get<JobStatus>(`/jobs/${job.ids[job.index]}`);
      } catch (error) {
        if (jobs.get(key) !== job) break;
        // Job removido da fila, de outro escritório ou de outro usuário (registro restaurado da
        // sessão): não volta mais, então sai do registro em vez de ser consultado para sempre.
        if (error instanceof ApiError && (error.status === 403 || error.status === 404))
          finish(key, job, {
            id: job.ids[job.index],
            state: 'failed',
            progress: 0,
            result: null,
            failedReason: UNAVAILABLE_REASON,
          });
        // Falha passageira: tenta de novo na próxima volta, até o limite.
        else if (job.misses + 1 >= MAX_MISSES)
          finish(key, job, {
            id: job.ids[job.index],
            state: JOB_LOST,
            progress: 0,
            result: null,
            failedReason:
              'Não foi possível acompanhar a conclusão da ação. Ela pode ter terminado; confira os dados em instantes.',
          });
        else jobs.set(key, { ...job, misses: job.misses + 1 });
        break;
      }
      if (jobs.get(key) !== job) break;
      if (status.state !== 'completed' && status.state !== 'failed') {
        jobs.set(key, { ...job, status, misses: 0 });
        break;
      }
      const statuses = [...(finished.get(key) ?? []), status];
      if (job.index + 1 < job.ids.length) {
        finished.set(key, statuses);
        jobs.set(key, { ...job, index: job.index + 1, status: null, misses: 0 });
        continue;
      }
      finish(key, job, combine(statuses, status));
      break;
    }
  }
  emit();
  schedule();
}

function schedule() {
  if (!timer && jobs.size) timer = setTimeout(() => void tick(), POLL_MS);
}

export function startBackgroundJob(
  key: string,
  ids: string | string[],
  messages: JobMessages,
  invalidate: string[][] = [],
  sizes: number[] = [],
) {
  const list = (typeof ids === 'string' ? [ids] : ids).filter(Boolean);
  if (!list.length) return;
  finished.delete(key);
  jobs.set(key, {
    key,
    ...messages,
    ids: list,
    sizes: sizes.length === list.length ? sizes : [],
    index: 0,
    status: null,
    invalidate,
    misses: 0,
  });
  emit();
  if (timer) clearTimeout(timer);
  timer = null;
  void tick();
}

/** Andamento e conclusão das ações (aviso único por ação e atualização das listas). */
export function setBackgroundJobNotifier(next: BackgroundJobNotifier | null) {
  notifier = next;
  if (next) for (const job of snapshot) next.progress(job);
}

/** Retoma as ações da sessão depois de recarregar a página. */
export function restoreBackgroundJobs() {
  if (jobs.size) return;
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? '[]') as Omit<
      BackgroundJob,
      'status' | 'misses'
    >[];
    for (const job of saved)
      if (
        job?.key &&
        Array.isArray(job.ids) &&
        job.ids.length &&
        typeof job.running === 'string' &&
        Array.isArray(job.done)
      )
        jobs.set(job.key, {
          ...job,
          sizes: job.sizes ?? [],
          status: null,
          misses: 0,
          invalidate: job.invalidate ?? [],
        });
  } catch {
    return;
  }
  if (jobs.size) {
    emit();
    schedule();
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useBackgroundJobs(): BackgroundJob[] {
  return useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => snapshot,
  );
}

/** Percentual informado pelo job (0–100) ou `null`. */
export function jobProgress(job: Pick<BackgroundJob, 'ids' | 'index' | 'status'>): number | null {
  const own = typeof job.status?.progress === 'number' ? job.status.progress : null;
  if (job.ids.length === 1) return own;
  return Math.round(((job.index + (own ?? 0) / 100) / job.ids.length) * 100);
}

/** Itens já processados ("35 de 50"), quando o tamanho de cada lote é conhecido; senão `null`. */
export function jobCount(
  job: Pick<BackgroundJob, 'sizes' | 'index' | 'status'>,
): { done: number; total: number } | null {
  if (!job.sizes.length) return null;
  const total = job.sizes.reduce((n, size) => n + size, 0);
  const own = typeof job.status?.progress === 'number' ? job.status.progress : 0;
  const before = job.sizes.slice(0, job.index).reduce((n, size) => n + size, 0);
  return { done: Math.min(total, before + Math.floor((own / 100) * (job.sizes[job.index] ?? 0))), total };
}

/** Identificação do aviso da ação: a página pode abrir o "processando" antes do job existir (envio dos lotes). */
export const jobToastId = (key: string) => `job:${key}`;

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Itens que falharam, pelo título (as mensagens internas de cada item não vão para o aviso). */
function failedTitles(status: JobStatus): string | undefined {
  const titles = (status.result?.errors ?? []).map((e) => e.title).filter((t): t is string => !!t);
  if (!titles.length) return undefined;
  return `Não processados: ${titles.slice(0, 3).join(', ')}${titles.length > 3 ? ` e mais ${titles.length - 3}` : ''}.`;
}

/** Texto do aviso em andamento, com o progresso real informado pelo servidor (nunca estimado). */
export function jobRunningText(job: BackgroundJob): string {
  const count = jobCount(job);
  if (count) return `${job.running}… ${count.done} de ${count.total}`;
  const progress = jobProgress(job);
  return progress !== null && progress > 0 ? `${job.running}… ${progress}%` : `${job.running}…`;
}

/** Desfecho padrão da ação: sucesso, sucesso parcial (atenção), falha ou acompanhamento perdido. */
export function jobSummary(job: Pick<JobMessages, 'done'>, status: JobStatus): ToastResult {
  const [one, many] = job.done;
  const r = status.result;
  if (status.state === JOB_LOST)
    return {
      tone: 'warning',
      message: status.failedReason ?? 'Não foi possível acompanhar a conclusão da ação.',
    };
  // O motivo de falha do servidor pode ser técnico: o aviso informa o problema sem detalhes internos.
  if (status.state === 'failed')
    return r && r.done > 0
      ? {
          tone: 'warning',
          message: `Ação interrompida: ${r.done} de ${r.total} ${many}.`,
          description: 'Os demais não foram processados. Tente novamente.',
        }
      : {
          tone: 'error',
          message:
            status.failedReason === UNAVAILABLE_REASON
              ? UNAVAILABLE_REASON
              : 'Não foi possível concluir a ação em lote. Tente novamente.',
        };
  if (r && r.failed > 0 && r.done === 0)
    return {
      tone: 'error',
      message: `Nenhum item foi processado: ${r.failed} de ${r.total} falharam.`,
      description: failedTitles(status),
    };
  if (r && r.failed > 0)
    return {
      tone: 'warning',
      message: `${r.done} de ${r.total} ${many}. ${r.failed} não ${r.failed === 1 ? 'pôde ser processado' : 'puderam ser processados'}.`,
      description: failedTitles(status),
    };
  if (r) return { tone: 'success', message: `${r.done} ${r.done === 1 ? one : many} com sucesso.` };
  return { tone: 'success', message: `${capitalize(many)} com sucesso.` };
}

/**
 * Acompanha uma ação em segundo plano. Com `key`, a página reencontra a ação ao voltar e recebe a
 * conclusão (pode devolver o desfecho do aviso, ex.: o que fazer com os itens que falharam); o aviso
 * é sempre o mesmo, do início à conclusão. `invalidate` atualiza as listas ao concluir.
 */
export function useJobPolling(
  onDone: (s: JobStatus) => ToastResult | void,
  options: { key?: string; invalidate?: string[][] } = {},
) {
  const generated = useId();
  const key = options.key ?? `job:${generated}`;
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  const invalidate = useRef(options.invalidate ?? []);
  invalidate.current = options.invalidate ?? [];
  useEffect(() => {
    const handler = (status: JobStatus) => doneRef.current(status);
    handlers.set(key, handler);
    return () => {
      if (handlers.get(key) === handler) handlers.delete(key);
    };
  }, [key]);
  const job = useBackgroundJobs().find((item) => item.key === key) ?? null;
  const start = useCallback(
    (ids: string | string[], messages: JobMessages, sizes?: number[]) =>
      startBackgroundJob(key, ids, messages, invalidate.current, sizes),
    [key],
  );
  return {
    running: job
      ? { id: job.ids[job.index], label: job.running, remaining: job.ids.slice(job.index + 1) }
      : null,
    status: job?.status ?? null,
    progress: job ? jobProgress(job) : null,
    start,
  };
}
