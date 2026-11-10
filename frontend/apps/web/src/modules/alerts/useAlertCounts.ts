import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import type { Counts } from './types';

/** Mesma contagem de não lidas na sidebar, no sino e na página de notificações. */
export function useAlertCounts() {
  return useQuery({
    queryKey: ['alerts', 'counts'],
    queryFn: ({ signal }) => api.get<Counts>('/alerts/counts', undefined, { signal }),
    refetchInterval: 60_000,
    retry: false,
  });
}
