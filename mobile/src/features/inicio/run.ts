import type { ActivityType } from '@orvya/shared';
import { api } from '@/lib/api';

/** Modo um a um: as atividades que os cartões "Hoje" e "Atrasados" contam, percorridas em ordem de data. */
export type RunScope = 'today' | 'overdue';

export interface RunItem {
  id: string;
  type: ActivityType;
  title: string;
}

export const RUN_LABEL: Record<RunScope, string> = { today: 'Hoje', overdue: 'Atrasados' };

/** Nome de cada fila no endereço da tela. */
export const RUN_PARAM: Record<RunScope, string> = { today: 'hoje', overdue: 'atrasados' };

export const runQuery = (scope: RunScope) => ({
  queryKey: ['workspace', 'run', scope],
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    api.get<{ items: RunItem[]; total: number }>('/workspace/run', { scope }, { signal }),
});
