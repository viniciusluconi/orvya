import { PageActionLink } from '@/components/PageActionLink';
import { ChartContainer, ChartTooltip, ChartTooltipContent, ChartLegend, ChartLegendContent } from '@orvya/ui/shadcn/chart';
import { ErrorCard } from '@/components/ErrorCard';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, Navigate, useParams } from 'react-router-dom';
import { Bar, BarChart, Cell, Pie, PieChart, XAxis, YAxis } from 'recharts';
import { ACTIVITY_TYPE_LABEL } from '@orvya/shared';
import { Icon, Autocomplete, MultiAutocomplete, PageHeader, Segmented, Select, Tabs, Tooltip, type AcOption } from '@orvya/ui';
import { api } from '@/lib/api';
import { suggest } from '@/lib/lookups';
import { axis, ByResponsibleChart, ByResponsibleTable, ChartCard, ChartData, dash, DashboardToolbar, grid, RankingChart, SERIES, ShareList, TYPE_COLOR, TYPE_ORDER, TypeKpis, type ByResp, type Totals } from './charts';

type Tab = 'overview' | 'strategic' | 'personal';
export const PERIOD_OPTIONS = [
  { value: 'week', label: 'Esta semana' },
  { value: 'month', label: 'Este mês' },
  { value: 'next30', label: 'Próximos 30 dias' },
  { value: 'last30', label: 'Últimos 30 dias' },
  { value: 'last90', label: 'Últimos 90 dias' },
  { value: 'year', label: 'Este ano' },
];

interface Overview {
  updatedAt: string;
  overdue: { totals: Totals; byResponsible: ByResp[] };
  movement: { periodDays: number; active: number; withMovement: number; withoutMovement: number; weekly: { key: string; label: string; count: number }[]; monthly: { key: string; label: string; count: number }[] };
  matters: { months: { key: string; label: string; count: number; variation: number }[]; current: number; variation: number; lawsuits: number; cases: number };
}
interface Strategic {
  updatedAt: string;
  period: { label: string };
  movementByResponsible: { insufficient: boolean; minimum: number; items: { userId: string; name: string; count: number }[] };
  toDoByResponsible: { totals: Totals; items: ByResp[] };
  activeMattersByResponsible: { total: number; items: { userId: string; name: string; count: number; pct: number }[] };
  doneByResponsible: { totals: Totals; items: ByResp[] };
  mattersCreatedClosed: { key: string; label: string; created: number; closed: number }[];
}
interface Personal {
  updatedAt: string;
  months: ({ key: string; label: string; total: number } & Totals)[];
  totals: Totals;
}

/** Business Intelligence (doc 01 §3.17): Visão geral | Gestão estratégica | Estatísticas pessoais. */
export default function DashboardsPage() {
  const { tab = 'overview' } = useParams();
  if (!['overview', 'strategic', 'personal'].includes(tab)) return <Navigate to="/app/dashboards/overview" replace />;
  return (
    <>
      <PageHeader title="Business Intelligence" actions={<PageActionLink to="/app/dashboards/activities" icon="chart_area">Análise de atividades</PageActionLink>} />
      <div className="stack-sm">
        <Tabs<Tab>
          value={tab as Tab} renderLink={(item, props) => <Link to={`/app/dashboards/${item.key}`} {...props}>{item.label}{item.badge}</Link>}
          items={[
            { key: 'overview', label: 'Visão geral' },
            { key: 'strategic', label: 'Gestão estratégica' },
            { key: 'personal', label: 'Estatísticas pessoais' },
          ]}
        />
        <div style={{ marginTop: "var(--space-4)" }}>
          {tab === 'overview' && <OverviewTab />}
          {tab === 'strategic' && <StrategicTab />}
          {tab === 'personal' && <PersonalTab />}
        </div>
      </div>
    </>
  );
}

function Variation({ v }: { v: number }) {
  return (
    <span className={v > 0 ? dash.variationUp : v < 0 ? dash.variationDown : 'text-muted-foreground'} title="Comparado ao mês anterior">
      {`${v > 0 ? '+' : ''}${v.toLocaleString('pt-BR')}%`}<span className="sr-only"> comparado ao mês anterior</span>
    </span>
  );
}

function OverviewTab() {
  const [client, setClient] = useState<AcOption | null>(null);
  const [period, setPeriod] = useState('30');
  const [gran, setGran] = useState<'weekly' | 'monthly'>('weekly');
  const q = useQuery({ queryKey: ['dashboards', 'overview', client?.id, period], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<Overview>('/dashboards/overview', { clientId: client?.id, period }, { signal }) });
  const d = q.data;
  if (q.isError) return <ErrorCard error={q.error} onRetry={() => q.refetch()} />;
  return (
    <>
      <DashboardToolbar updated={d?.updatedAt}>
        <span className={dash.filterLabel}>Cliente</span>
        <Tooltip content="Aplica-se aos processos e seus andamentos. Os indicadores de atividades mantêm o escopo do escritório.">
          <span className="flex text-muted-foreground" role="img" aria-label="Sobre o filtro de cliente"><Icon name="info" size={16} /></span>
        </Tooltip>
        <div style={{ flex: 1, minWidth: 220, maxWidth: 420 }}>
          <Autocomplete value={client} onChange={setClient} load={suggest('client')} placeholder="Digite e selecione o nome do cliente" aria-label="Filtrar por cliente" />
        </div>
      </DashboardToolbar>
      <div className={dash.grid}>
        <ChartCard
          title="Atividades atrasadas do escritório"
          description="Em aberto com data anterior a hoje."
          loading={q.isLoading}
          empty={!!d && d.overdue.totals.total === 0}
          emptyText="Nenhuma atividade atrasada."
          emptyDescription={null}
          help="Considera tarefas, eventos, prazos e audiências não concluídos cuja data (prazo/vencimento ou início) é anterior ao dia de hoje. O filtro de cliente não se aplica a este gráfico."
          kpis={d && <TypeKpis totals={d.overdue.totals} />}
          data={d && <ByResponsibleTable rows={d.overdue.byResponsible} />}
        >
          {d && <ByResponsibleChart rows={d.overdue.byResponsible} />}
        </ChartCard>
        <ChartCard
          title="Movimentação de processos do escritório"
          data={d && <ChartData caption="Movimentação de processos do escritório" rows={gran === 'weekly' ? d.movement.weekly : d.movement.monthly} columns={[['label', 'Período'], ['count', 'Andamentos']]} />}
          loading={q.isLoading}
          empty={!!d && d.movement.active === 0}
          emptyText="Nenhum processo ativo"
          filters={
            <>
              <div style={{ width: 170 }}>
                <Select aria-label="Período" value={period} onChange={(e) => setPeriod(e.target.value)} options={[{ value: '30', label: 'Últimos 30 dias' }, { value: '60', label: 'Últimos 60 dias' }, { value: '90', label: 'Últimos 90 dias' }]} />
              </div>
              <Segmented value={gran} onChange={setGran} ariaLabel="Agrupamento" options={[{ value: 'weekly', label: 'Por semana' }, { value: 'monthly', label: 'Por mês' }]} />
            </>
          }
          help="Com movimentação: processos ativos com ao menos um andamento (manual, automático ou de publicação) no período. O gráfico mostra a quantidade de andamentos registrados por semana (últimas 12) ou por mês (últimos 12)."
          kpis={d && (
            <div className={dash.kpis}>
              <div className={dash.kpi}>
                <span className={dash.kpiLabel}>Com movimentação</span>
                <span className={dash.kpiValue}>{d.movement.withMovement.toLocaleString('pt-BR')}</span>
              </div>
              <div className={dash.kpi}>
                <span className={dash.kpiLabel}>Sem movimentação</span>
                <span className={dash.kpiValue}>{d.movement.withoutMovement.toLocaleString('pt-BR')}</span>
              </div>
            </div>
          )}
        >
          {d && (
            <div className={dash.chart}>
              <ChartContainer config={{}} className="h-full w-full aspect-auto">
                <BarChart data={gran === 'weekly' ? d.movement.weekly : d.movement.monthly} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
                  {grid}
                  <XAxis dataKey="label" {...axis} />
                  <YAxis allowDecimals={false} {...axis} />
                  <ChartTooltip content={<ChartTooltipContent />} />
                  <Bar dataKey="count" name="Andamentos" fill="var(--chart-3)" maxBarSize={32} radius={[4, 4, 0, 0]} />
                </BarChart>
              </ChartContainer>
            </div>
          )}
        </ChartCard>
        <ChartCard
          className="col-span-full"
          title="Processos do escritório"
          description="Ativos ao fim de cada mês."
          loading={q.isLoading}
          help="Quantidade de processos ativos ao fim de cada mês (no mês atual, até agora), com a variação percentual em relação ao mês anterior."
        >
          {d && (
            <div className="flex flex-wrap items-baseline justify-between gap-x-8 gap-y-2">
              <ul className="m-0 flex list-none flex-wrap items-baseline gap-x-8 gap-y-2 p-0">
                {d.matters.months.map((m) => (
                  <li key={m.key} className="flex items-baseline gap-2">
                    <span className="text-sm text-muted-foreground">{m.label}</span>
                    <span className={dash.kpiValue}>{m.count.toLocaleString('pt-BR')}</span>
                    <span className="text-sm"><Variation v={m.variation} /></span>
                  </li>
                ))}
              </ul>
              <p className="m-0 text-sm text-muted-foreground">
                Hoje: {d.matters.lawsuits} processo(s) judicial(is) e {d.matters.cases} extrajudicial(is) ativos.
              </p>
            </div>
          )}
        </ChartCard>
      </div>
    </>
  );
}

function StrategicTab() {
  const [period, setPeriod] = useState('month');
  const [resp, setResp] = useState<AcOption[]>([]);
  const ids = resp.map((r) => r.id);
  const q = useQuery({ queryKey: ['dashboards', 'strategic', period, ids], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<Strategic>('/dashboards/strategic', { period, responsibleIds: ids.join(',') }, { signal }) });
  const d = q.data;
  if (q.isError) return <ErrorCard error={q.error} onRetry={() => q.refetch()} />;
  const periodLabel = d?.period.label.toLowerCase();
  return (
    <>
      <DashboardToolbar updated={d?.updatedAt}>
        <span className={dash.filterLabel}>Filtrar por</span>
        <div style={{ width: 190 }}>
          <Select aria-label="Período" value={period} onChange={(e) => setPeriod(e.target.value)} options={PERIOD_OPTIONS} />
        </div>
        <div style={{ minWidth: 280 }}>
          <MultiAutocomplete values={resp} onChange={setResp} load={suggest('user')} placeholder="Responsáveis" />
        </div>
      </DashboardToolbar>
      <div className={dash.grid}>
        <ChartCard
          title="Movimentação por responsável"
          description={periodLabel && `Andamentos no período (${periodLabel}).`}
          data={d && <ChartData caption="Movimentação por responsável" rows={d.movementByResponsible.items} columns={[['name', 'Responsável'], ['count', 'Andamentos']]} />}
          loading={q.isLoading}
          empty={!!d && (d.movementByResponsible.insufficient || d.movementByResponsible.items.length === 0)}
          emptyText={d?.movementByResponsible.insufficient ? 'Não há responsáveis suficientes para exibir este gráfico. São necessários ao menos 3 responsáveis com processos ativos.' : 'Nenhuma movimentação no período'}
          help="Soma os andamentos registrados no período nos processos de cada responsável. Para preservar a comparação, o gráfico só é exibido com ao menos 3 responsáveis."
        >
          {d && <RankingChart rows={d.movementByResponsible.items} dataKey="count" nameKey="name" name="Andamentos" />}
        </ChartCard>
        <ChartCard
          title="Atividades a concluir por responsável"
          description={periodLabel && `Em aberto, previstas para o período (${periodLabel}).`}
          loading={q.isLoading}
          empty={!!d && d.toDoByResponsible.totals.total === 0}
          emptyText="Nenhuma atividade a concluir no período"
          help="Atividades não concluídas cuja data (prazo/vencimento ou início) está dentro do período selecionado, agrupadas por responsável e tipo."
          kpis={d && <TypeKpis totals={d.toDoByResponsible.totals} />}
          data={d && <ByResponsibleTable rows={d.toDoByResponsible.items} />}
        >
          {d && <ByResponsibleChart rows={d.toDoByResponsible.items} />}
        </ChartCard>
        <ChartCard
          title="Distribuição de processos ativos por responsável"
          description={d ? `${d.activeMattersByResponsible.total.toLocaleString('pt-BR')} processos ativos, independentemente do período.` : undefined}
          data={d && <ChartData caption="Distribuição de processos ativos" rows={d.activeMattersByResponsible.items} columns={[['name', 'Responsável'], ['count', 'Processos'], ['pct', 'Percentual']]} />}
          loading={q.isLoading}
          empty={!!d && d.activeMattersByResponsible.total === 0}
          emptyText="Nenhum processo ativo"
          help="Participação de cada responsável no total de processos ativos (independe do período)."
        >
          {d && (d.activeMattersByResponsible.items.length > SERIES.length ? (
            <ShareList items={d.activeMattersByResponsible.items} unit="processos" />
          ) : (
            <div className="h-[220px] w-full min-w-0">
              {/* A legenda lê o nome de cada fatia na config do gráfico. */}
              <ChartContainer config={Object.fromEntries(d.activeMattersByResponsible.items.map((item) => [item.name, { label: item.name }]))} className="h-full w-full aspect-auto">
                <PieChart>
                  <Pie data={d.activeMattersByResponsible.items} dataKey="count" nameKey="name" innerRadius={50} outerRadius={85} paddingAngle={d.activeMattersByResponsible.items.length > 1 ? 2 : 0}>
                    {d.activeMattersByResponsible.items.map((item, i) => (
                      <Cell key={i} fill={SERIES[i]} role="img" aria-label={`${item.name}: ${item.count} processos (${item.pct}%)`} />
                    ))}
                  </Pie>
                  <ChartTooltip content={<ChartTooltipContent />} formatter={(v, _n, p) => [`${Number(v)} (${(p?.payload as { pct: number })?.pct ?? 0}%)`, 'Processos']} />
                  <ChartLegend content={<ChartLegendContent nameKey="name" />} />
                </PieChart>
              </ChartContainer>
            </div>
          ))}
        </ChartCard>
        <ChartCard
          title="Atividades concluídas por responsável"
          description={periodLabel && `Concluídas no período (${periodLabel}).`}
          loading={q.isLoading}
          empty={!!d && d.doneByResponsible.totals.total === 0}
          emptyText="Nenhuma atividade concluída no período"
          help="Atividades concluídas com data de conclusão dentro do período selecionado, por responsável e tipo."
          kpis={d && <TypeKpis totals={d.doneByResponsible.totals} />}
          data={d && <ByResponsibleTable rows={d.doneByResponsible.items} />}
        >
          {d && <ByResponsibleChart rows={d.doneByResponsible.items} />}
        </ChartCard>
        <ChartCard
          className="col-span-full"
          title="Processos cadastrados e encerrados"
          description="Últimos 6 meses."
          data={d && <ChartData caption="Processos cadastrados e encerrados" rows={d.mattersCreatedClosed} columns={[['label', 'Período'], ['created', 'Cadastrados'], ['closed', 'Encerrados']]} />}
          loading={q.isLoading}
          empty={!!d && d.mattersCreatedClosed.every((m) => !m.created && !m.closed)}
          help="Cadastrados: pela data de criação no Orvya. Encerrados: pela data de encerramento. O filtro de responsáveis considera o responsável atual do processo."
        >
          {d && (
            <div className={dash.chart}>
              <ChartContainer config={{ created: { label: 'Cadastrados' }, closed: { label: 'Encerrados' } }} className="h-full w-full aspect-auto">
                <BarChart data={d.mattersCreatedClosed} margin={{ top: 8, right: 8, bottom: 0, left: -16 }} barGap={2}>
                  {grid}
                  <XAxis dataKey="label" {...axis} />
                  <YAxis allowDecimals={false} {...axis} />
                  <ChartTooltip content={<ChartTooltipContent />} />
                  <ChartLegend content={<ChartLegendContent />} />
                  <Bar dataKey="created" name="Cadastrados" fill="var(--chart-2)" maxBarSize={24} radius={[4, 4, 0, 0]} />
                  <Bar dataKey="closed" name="Encerrados" fill="var(--chart-5)" maxBarSize={24} radius={[4, 4, 0, 0]} />
                </BarChart>
              </ChartContainer>
            </div>
          )}
        </ChartCard>
      </div>
    </>
  );
}

function PersonalTab() {
  const q = useQuery({ queryKey: ['dashboards', 'personal'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<Personal>('/dashboards/personal', undefined, { signal }) });
  const d = q.data;
  if (q.isError) return <ErrorCard error={q.error} onRetry={() => q.refetch()} />;
  return (
    <>
      <DashboardToolbar updated={d?.updatedAt} />
      <ChartCard
        title="Atividades concluídas de sua responsabilidade"
        description="Últimos 12 meses."
        data={d && <ChartData caption="Atividades concluídas de sua responsabilidade" rows={d.months} columns={[['label', 'Mês'], ['DEADLINE', 'Prazos'], ['HEARING', 'Audiências'], ['EVENT', 'Eventos'], ['TASK', 'Tarefas'], ['total', 'Total']]} />}
        loading={q.isLoading}
        empty={!!d && d.totals.total === 0}
        emptyText="Você ainda não concluiu atividades nos últimos 12 meses"
        help="Atividades em que você é o responsável, contadas no mês em que foram concluídas."
        kpis={d && <TypeKpis totals={d.totals} />}
      >
        {d && (
          <div className={dash.chart}>
            <ChartContainer config={{}} className="h-full w-full aspect-auto">
              <BarChart data={d.months} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
                {grid}
                <XAxis dataKey="label" {...axis} />
                <YAxis allowDecimals={false} {...axis} />
                <ChartTooltip content={<ChartTooltipContent />} />
                {TYPE_ORDER.map((t) => (
                  <Bar key={t} dataKey={t} name={ACTIVITY_TYPE_LABEL[t]} stackId="a" fill={TYPE_COLOR[t]} maxBarSize={32} />
                ))}
              </BarChart>
            </ChartContainer>
          </div>
        )}
      </ChartCard>
    </>
  );
}
