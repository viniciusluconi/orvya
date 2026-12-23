import { useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import type { ActivityDetail } from './api';

/**
 * Atividade que preenche um formulário de edição. Espera a consulta feita ao abrir: a cópia guardada pode estar velha, e
 * sem rede não há o que editar. Depois de aberto, uma nova consulta não desmonta o formulário nem o que já foi digitado.
 */
export function useEditedActivity(editId?: string) {
  const detail = useQuery({
    queryKey: ['activity', editId],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<ActivityDetail>(`/activities/${editId}`, undefined, { signal }),
    enabled: !!editId,
  });
  const opened = useRef(false);
  if (detail.data && detail.fetchStatus === 'idle' && !detail.isError) opened.current = true;
  return {
    existing: detail.data ?? null,
    error: detail.isError && !detail.isFetching && !opened.current ? detail.error : null,
    retry: () => detail.refetch(),
    waiting: !!editId && !opened.current,
  };
}
