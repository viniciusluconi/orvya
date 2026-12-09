import { ErrorCard } from '@/components/ErrorCard';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Navigate } from 'react-router-dom';
import { api } from '@/lib/api';
import {
  ByResponsibleChart,
  ByResponsibleTable,
  ChartCard,
  DashboardFilters,
  DashboardToolbar,
  TypeKpis,
  type ByResp,
  type DashboardFilterValue,
  type Totals,
} from './charts';
import { PERIOD_OPTIONS } from './DashboardsPage';

interface Analysis {
  updatedAt: string;
  period: { label: string };
  toDo: { totals: Totals; byResponsible: ByResp[] };
  done: { totals: Totals; byResponsible: ByResp[] };
}

/** Análise de atividades (dashboard/activities): a concluir no período e concluídas nos últimos 3 meses. */
/** Endereço antigo (/app/dashboards/activities): segue para o item do menu de Relatórios (desde 05/12/2026). */
export default function ActivitiesAnalysisPage() {
  return <Navigate to="/app/reports?tab=analysis" replace />;
}

export function ActivitiesAnalysisPanel() {
  const [filters, setFilters] = useState<DashboardFilterValue>({ period: 'week', people: [], client: null });
  const { period } = filters;
  const ids = filters.people.map((r) => r.id);
  const q = useQuery({
    queryKey: ['dashboards', 'activities', period, ids],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<Analysis>('/dashboards/activities', { period, responsibleIds: ids.join(',') }, { signal }),
  });
  const d = q.data;
  if (q.isError)
    return (
      <>
        <ErrorCard error={q.error} onRetry={() => q.refetch()} />
      </>
    );
  return (
    <>
      <DashboardToolbar updated={d?.updatedAt}>
        <DashboardFilters
          title="Filtros da análise de atividades"
          periods={PERIOD_OPTIONS}
          defaultPeriod="week"
          people
          value={filters}
          onChange={setFilters}
        />
      </DashboardToolbar>
      <div className="stack-sm">
        <ChartCard
          title="Atividades a concluir"
          description={d && `${d.period.label}.`}
          loading={q.isLoading}
          empty={!!d && d.toDo.totals.total === 0}
          emptyText="Nenhuma atividade a concluir no período"
          kpis={d && <TypeKpis totals={d.toDo.totals} />}
          data={d && <ByResponsibleTable rows={d.toDo.byResponsible} />}
        >
          {d && <ByResponsibleChart rows={d.toDo.byResponsible} />}
        </ChartCard>
        <ChartCard
          title="Atividades concluídas"
          description="Últimos 3 meses."
          loading={q.isLoading}
          empty={!!d && d.done.totals.total === 0}
          emptyText="Nenhuma atividade concluída nos últimos 3 meses"
          kpis={d && <TypeKpis totals={d.done.totals} />}
          data={d && <ByResponsibleTable rows={d.done.byResponsible} />}
        >
          {d && <ByResponsibleChart rows={d.done.byResponsible} />}
        </ChartCard>
      </div>
    </>
  );
}
