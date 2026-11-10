import { ErrorCard } from '@/components/ErrorCard';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { MultiAutocomplete, PageHeader, Select, type AcOption } from '@orvya/ui';
import { api } from '@/lib/api';
import { suggest } from '@/lib/lookups';
import { ByResponsibleChart, ByResponsibleTable, ChartCard, dash, DashboardToolbar, TypeKpis, type ByResp, type Totals } from './charts';
import { PERIOD_OPTIONS } from './DashboardsPage';

interface Analysis {
  updatedAt: string;
  period: { label: string };
  toDo: { totals: Totals; byResponsible: ByResp[] };
  done: { totals: Totals; byResponsible: ByResp[] };
}

/** Análise de atividades (dashboard/activities): a concluir no período e concluídas nos últimos 3 meses. */
export default function ActivitiesAnalysisPage() {
  const [period, setPeriod] = useState('week');
  const [resp, setResp] = useState<AcOption[]>([]);
  const ids = resp.map((r) => r.id);
  const q = useQuery({ queryKey: ['dashboards', 'activities', period, ids], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<Analysis>('/dashboards/activities', { period, responsibleIds: ids.join(',') }, { signal }) });
  const d = q.data;
  if (q.isError) return <><PageHeader title="Análise de atividades" /><ErrorCard error={q.error} onRetry={() => q.refetch()} /></>;
  return (
    <>
      <PageHeader
        title="Análise de atividades"
      />
      <DashboardToolbar updated={d?.updatedAt}>
        <span className={dash.filterLabel}>Filtrar por</span>
        <div style={{ width: 190 }}>
          <Select aria-label="Período" value={period} onChange={(e) => setPeriod(e.target.value)} options={PERIOD_OPTIONS} />
        </div>
        <div style={{ minWidth: 280 }}>
          <MultiAutocomplete values={resp} onChange={setResp} load={suggest('user')} placeholder="Responsáveis" />
        </div>
      </DashboardToolbar>
      <div className="stack-sm">
        <ChartCard
          title="Atividades a concluir"
          description={`Em aberto, previstas para ${d?.period.label.toLowerCase() ?? 'o período'}.`}
          loading={q.isLoading}
          empty={!!d && d.toDo.totals.total === 0}
          emptyText="Nenhuma atividade a concluir no período"
          help="Atividades não concluídas com data (prazo/vencimento ou início) dentro do período selecionado."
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
          help="Atividades concluídas desde o início do mês de dois meses atrás até hoje, por responsável e tipo."
          kpis={d && <TypeKpis totals={d.done.totals} />}
          data={d && <ByResponsibleTable rows={d.done.byResponsible} />}
        >
          {d && <ByResponsibleChart rows={d.done.byResponsible} />}
        </ChartCard>
      </div>
    </>
  );
}
