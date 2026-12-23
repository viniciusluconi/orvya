import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api, type Query } from '@/lib/api';

/** Um painel com os filtros dele. Ao mudar um filtro, os números anteriores ficam na tela até os novos chegarem. */
export const useDashboard = <T>(name: string, query: Query = {}) =>
  useQuery({
    queryKey: ['dashboards', name, query],
    queryFn: ({ signal }) => api.get<T>(`/dashboards/${name}`, query, { signal }),
    placeholderData: keepPreviousData,
  });
