import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import type { SupportCounts } from './types';

/** Contadores do Atendimento (o item do menu mostra `attention`); a tela do Atendimento atualiza o mesmo cache. */
export const SUPPORT_COUNTS_KEY = ['sa', 'support', 'counts'] as const;

/** Consulta leve para o menu do painel: a cada 30 s, só com a aba visível. */
export function useSupportCounts(enabled: boolean) {
  return useQuery({
    queryKey: SUPPORT_COUNTS_KEY,
    queryFn: ({ signal }) => api.get<SupportCounts>('/superadmin/support/conversations/counts', undefined, { signal }),
    enabled,
    staleTime: 10_000,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    retry: false,
  });
}
