import { useQuery } from '@tanstack/react-query';
import { useCallback } from 'react';
import { api } from '@/lib/api';

/** Etiqueta do escritório como vem nos registros. */
export interface TagRef {
  id: string;
  name: string;
  color: string;
}

/** Etiquetas cadastradas, em ordem de nome. */
export function useTags(enabled = true) {
  return useQuery({
    queryKey: ['tags'],
    queryFn: ({ signal }) => api.get<TagRef[]>('/tags', undefined, { signal }),
    staleTime: 60_000,
    enabled,
  });
}

/**
 * Nomes das etiquetas, para os filtros aplicados ("Etiqueta: Urgente"). Uma visão salva pode citar uma etiqueta que já não
 * existe.
 */
export function useTagNames(): (id: string) => string {
  const { data } = useTags();
  return useCallback(
    (id: string) => (data ? (data.find((tag) => tag.id === id)?.name ?? 'excluída') : ''),
    [data],
  );
}
