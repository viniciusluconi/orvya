import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { StatusBadge } from '../ui';

/** Planos para filtros e seletores; a referência é liberada a todas as áreas do painel. */
export function usePlanOptions() {
  const q = useQuery({
    queryKey: ['sa', 'plans', 'options'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<{ id: string; code: string; name: string; isActive: boolean }[]>(
        '/superadmin/options/plans',
        undefined,
        { signal },
      ),
    staleTime: 60_000,
  });
  return {
    options: (q.data ?? []).map((p) => ({ value: p.code, label: p.name, isActive: p.isActive, id: p.id })),
    isError: q.isError,
    placeholder: q.isError ? 'Não foi possível carregar' : q.isLoading ? 'Carregando…' : 'Todos',
  };
}

type TrialInfo = { status: string; trialEndsAt?: string | null; suspendedReason?: string | null };

/**
 * Teste grátis do escritório: em andamento (até o fim) ou encerrado — em teste com a data vencida (somente consulta) ou
 * suspenso pelo fim do teste. Nos dois casos, novos dias de teste podem ser concedidos (o servidor aplica a mesma regra).
 */
export function trialState(t: TrialInfo): 'running' | 'finished' | null {
  if (t.status === 'SUSPENDED' && t.suspendedReason === 'TRIAL_EXPIRED') return 'finished';
  if (t.status !== 'TRIAL') return null;
  return t.trialEndsAt && new Date(t.trialEndsAt) <= new Date() ? 'finished' : 'running';
}

/** Rótulo da ação de teste grátis: estender o que está em andamento ou renovar o que já terminou. */
export const trialActionLabel = (t: TrialInfo) =>
  trialState(t) === 'finished' ? 'Renovar teste grátis' : 'Estender teste grátis';

export function TenantStatusBadge({
  t,
}: {
  t: { status: string; deletedAt?: string | null; purgedAt?: string | null; trialEndsAt?: string | null };
}) {
  if (t.deletedAt)
    return <StatusBadge status="DELETED" strike label={t.purgedAt ? 'Excluído' : 'Exclusão pendente'} />;
  if (t.status === 'TRIAL') {
    const expired = trialState(t) === 'finished';
    return (
      <StatusBadge
        status={expired ? 'OVERDUE' : 'TRIAL'}
        label={expired ? 'Teste grátis encerrado — somente consulta' : 'Em teste grátis'}
      />
    );
  }
  return <StatusBadge status={t.status} />;
}
