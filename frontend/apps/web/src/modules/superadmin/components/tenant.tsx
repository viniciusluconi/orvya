import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { StatusBadge } from '../ui';

/** Planos para filtros e seletores; a referência é liberada a todas as áreas do painel. */
export function usePlanOptions() {
  const q = useQuery({
    queryKey: ['sa', 'plans', 'options'],
    queryFn: ({ signal }: { signal: AbortSignal }) => api.get<{ id: string; code: string; name: string; isActive: boolean }[]>('/superadmin/options/plans', undefined, { signal }),
    staleTime: 60_000,
  });
  return {
    options: (q.data ?? []).map((p) => ({ value: p.code, label: p.name, isActive: p.isActive, id: p.id })),
    isError: q.isError,
    placeholder: q.isError ? 'Não foi possível carregar' : q.isLoading ? 'Carregando…' : 'Todos',
  };
}

export function TenantStatusBadge({ t }: { t: { status: string; deletedAt?: string | null; purgedAt?: string | null; trialEndsAt?: string | null } }) {
  if (t.deletedAt) return <StatusBadge status="DELETED" strike label={t.purgedAt ? 'Excluído' : 'Exclusão pendente'} />;
  if (t.status === 'TRIAL') {
    const expired = !!t.trialEndsAt && new Date(t.trialEndsAt) <= new Date();
    return <StatusBadge status={expired ? 'OVERDUE' : 'TRIAL'} label={expired ? 'Avaliação encerrada — somente consulta' : 'Em avaliação'} />;
  }
  return <StatusBadge status={t.status} />;
}
