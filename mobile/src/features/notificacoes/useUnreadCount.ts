import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import type { AlertCounts } from './types';

/** Contagens de não lidas do escritório aberto, conferidas a cada minuto enquanto o app está em uso. */
export function useAlertCounts() {
  return useQuery({
    queryKey: ['alerts', 'counts'],
    queryFn: ({ signal }) => api.get<AlertCounts>('/alerts/counts', undefined, { signal }),
    refetchInterval: 60_000,
  });
}

/** Notificações não lidas do escritório aberto, conferidas a cada minuto enquanto o app está em uso. */
export function useUnreadCount(): number {
  return useAlertCounts().data?.unread ?? 0;
}
