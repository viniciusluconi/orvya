import { useSyncExternalStore } from 'react';
import type { ActivityType } from '@orvya/shared';
import { api } from '@/lib/api';

/** Uma atividade da fila do modo prazo, com o processo ou o atendimento que fica atrás dela. */
export interface RunItem {
  id: string;
  type: ActivityType;
  title: string;
  matterId: string | null;
  consultationId: string | null;
}
/** Fila do modo prazo, um a um ("Hoje" ou "Atrasados" da Área de trabalho). */
export interface DeadlineRun {
  label: string;
  items: RunItem[];
  index: number;
  /** Onde a fila começou: o fundo das atividades sem processo nem atendimento, e a volta ao sair. */
  returnTo: string;
}
export type RunScope = 'today' | 'overdue';

const KEY = 'orvya.deadlineRun';
const listeners = new Set<() => void>();

function read(): DeadlineRun | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    const parsed = raw ? (JSON.parse(raw) as DeadlineRun) : null;
    return parsed && Array.isArray(parsed.items) && parsed.items.length ? parsed : null;
  } catch {
    return null;
  }
}
let state: DeadlineRun | null = typeof sessionStorage === 'undefined' ? null : read();

/** A fila vive na sessão da aba: recarregar a página continua de onde parou; outra aba começa sem fila. */
export const deadlineRun = {
  get: () => state,
  set(next: DeadlineRun | null) {
    state = next;
    try {
      if (next) sessionStorage.setItem(KEY, JSON.stringify(next));
      else sessionStorage.removeItem(KEY);
    } catch {
      /* sem armazenamento: a fila fica só na memória */
    }
    listeners.forEach((listener) => listener());
  },
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

export const useDeadlineRun = () => useSyncExternalStore(deadlineRun.subscribe, deadlineRun.get, () => null);

/** Página atrás da atividade: a ficha do processo ou do atendimento; sem vínculo, onde a fila começou. */
export function runPath(run: DeadlineRun, index: number): string {
  const item = run.items[index];
  const base = item.matterId
    ? `/app/matters/${item.matterId}`
    : item.consultationId
      ? `/app/consultations/${item.consultationId}`
      : run.returnTo.split('?')[0];
  return `${base}?activity=${encodeURIComponent(item.id)}`;
}

/** Busca a fila dos cartões (as mesmas atividades que o número conta) e começa pela primeira. */
export async function startDeadlineRun(scope: RunScope, returnTo: string): Promise<DeadlineRun | null> {
  const page = await api.get<{ items: RunItem[]; total: number }>('/workspace/run', { scope });
  if (!page.items.length) return null;
  const run: DeadlineRun = {
    label: scope === 'today' ? 'Hoje' : 'Atrasados',
    items: page.items.map(({ id, type, title, matterId, consultationId }) => ({
      id,
      type,
      title,
      matterId,
      consultationId,
    })),
    index: 0,
    returnTo,
  };
  deadlineRun.set(run);
  return run;
}
