import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

/** Notificações não lidas do escritório aberto, conferidas a cada minuto enquanto o app está em uso. */
export function useUnreadCount(): number {
  const query = useQuery({
    queryKey: ['alerts', 'counts'],
    queryFn: ({ signal }) => api.get<{ unread: number }>('/alerts/counts', undefined, { signal }),
    refetchInterval: 60_000,
  });
  return query.data?.unread ?? 0;
}
