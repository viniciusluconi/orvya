import { skipToken, useMutation, useMutationState, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { STATUS_KEY } from './status';

/** Resposta das tarefas prontas do Assistente. `model` também vem, e nunca aparece. */
export interface TaskResponse<T> {
  result: T;
  notes: string[];
  /** Feita sozinha pelo servidor quando o registro chegou. */
  automatic?: boolean;
  at?: string;
}

/**
 * Pedido de uma tarefa pronta (resumir um processo, sugerir assuntos de um cliente). Cada pedido gasta créditos: nada é
 * repetido sozinho. Ele continua quando a pessoa sai da tela, e quem volta encontra o andamento, o resultado ou o erro.
 */
export function useAssistantTask<T>(key: readonly unknown[], path: string) {
  const client = useQueryClient();
  const { mutate } = useMutation({
    mutationKey: key,
    // Ler um processo inteiro leva dezenas de segundos; o servidor tem o próprio limite.
    mutationFn: () => api.post<T>(path, {}, { timeout: 0 }),
    onSuccess: (data) => client.setQueryData(key, data),
    onSettled: () => client.invalidateQueries({ queryKey: STATUS_KEY }),
  });
  const last = useMutationState({
    filters: { mutationKey: key, exact: true },
    select: ({ state }) => ({ running: state.status === 'pending', error: state.error }),
  }).at(-1);
  return {
    running: !!last?.running,
    error: last?.error ?? null,
    run: () => {
      if (!last?.running) mutate();
    },
  };
}

/** Resultado que o servidor não guarda: fica só na memória do app, por meia hora. */
export const useTaskResult = <T>(key: readonly unknown[]) =>
  useQuery<T>({ queryKey: key, queryFn: skipToken, staleTime: Infinity, gcTime: 30 * 60_000 }).data;
