import { Badge, EmptyState, Kpi, KpiRow } from '@orvya/ui';
import { ChartContainer, ChartTooltip, ChartTooltipContent, ChartLegend, ChartLegendContent } from '@orvya/ui/shadcn/chart';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, Line, LineChart, XAxis, YAxis } from 'recharts';
import { Icon, Card, PageHeader, Skeleton } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { TENANT_STATUS_LABEL } from '@orvya/shared';
import { api } from '@/lib/api';
import { money, relative } from '@/lib/format';
import { ErrorCard, UsageBar } from '../ui';
import type { AuditItem } from '../components/shared';
import { monthLabel, pct } from '../format';

interface Dashboard {
  scoped?: boolean;
  cards?: { label: string; value: string | number; link: string }[];
  kpis: {
    activeTenants: number;
    activeTenantsPrev: number | null;
    trialTenants: number;
    trialExpiring7d: number;
    mrr: string;
    mrrPrev: string | null;
    overdueValue: string;
    delinquentPct: number;
    churn30dPct: number;
    receivedMonth: string;
    receivedPrevMonth: string;
  };
  mrrSeries: { month: string; mrr: string | number }[];
  tenantsByStatus: { status: string; count: number }[];
  newVsCanceled: { month: string; created: number; canceled: number }[];
  revenueByPlan: { plan: string; value: string | number }[];
  health: { agent: { online: boolean; seenAt?: string | null; error?: string; cpuPct?: number; memPct?: number; diskPct?: number }; alertsFiring: number | null };
  pending: { kind: string; label: string; count: number; link: string }[];
  recentAudit: AuditItem[];
  smtpConfigured: boolean;
  billingMode: string;
}

const EMPTY = 'Os dados aparecerão após o primeiro dia de operação.';

function Variation({ cur, prev, money: isMoney }: { cur: number; prev: number | null | undefined; money?: boolean }) {
  if (prev === null || prev === undefined || Number.isNaN(prev) || (!prev && !cur)) return null;
  const diff = cur - prev;
  const p = prev ? (diff / prev) * 100 : 100;
  return (
    <span className={cn(diff > 0 && 'text-primary-text', diff < 0 && 'text-destructive')}>
      <Icon name={diff >= 0 ? 'arrow_upward' : 'arrow_downward'} size={14} aria-label={diff >= 0 ? 'Aumento' : 'Queda'} /> {isMoney ? money(Math.abs(diff)) : Math.abs(diff)} ({p.toLocaleString('pt-BR', { maximumFractionDigits: 0 })}%) em relação ao mês anterior
    </span>
  );
}

function ChartEmpty() {
  return <p className="muted py-9 text-center">{EMPTY}</p>;
}

const tooltipMoney = (v: unknown) => money(Number(v));
const CHART_H = { height: 260 };

export default function DashboardPage() {
  const q = useQuery({ queryKey: ['sa', 'dashboard'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<Dashboard>('/superadmin/dashboard', undefined, { signal }), refetchInterval: 60_000 });
  const d = q.data;
  const header = <PageHeader title="Visão geral" subtitle="Situação da plataforma e o que precisa de atenção." />;
  if (q.isError)
    return (
      <>
        {header}
        <ErrorCard error={q.error} onRetry={q.refetch} />
      </>
    );
  if (!d)
    return (
      <>
        {header}
        <KpiRow>
          {Array.from({ length: 6 }, (_, i) => (
            <Card key={i} compact>
              <Skeleton height={48} />
            </Card>
          ))}
        </KpiRow>
        <div className="mt-6">
          <Skeleton height={260} />
        </div>
      </>
    );
  if (d.scoped) return <>{header}<div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{d.cards?.map(card => <Card key={card.link} title={card.label}><p className="text-2xl font-semibold">{card.value}</p><Link to={card.link}>Abrir e resolver pendências</Link></Card>)}</div></>;
  const k = d.kpis;
  const mrrSeries = d.mrrSeries.map((x) => ({ month: monthLabel(x.month), mrr: Number(x.mrr) }));
  const hasMrr = mrrSeries.some((x) => x.mrr > 0);
  const nvc = d.newVsCanceled.map((x) => ({ ...x, month: monthLabel(x.month) }));
  const hasNvc = nvc.some((x) => x.created || x.canceled);
  const byPlan = d.revenueByPlan.map((x) => ({ plan: x.plan, value: Number(x.value) }));
  const byStatus = d.tenantsByStatus.map((x) => ({ status: TENANT_STATUS_LABEL[x.status as keyof typeof TENANT_STATUS_LABEL] ?? x.status, count: x.count }));
  const agent = d.health.agent;
  const pending = [...d.pending, ...(!d.smtpConfigured && !d.pending.some((p) => p.kind.toLowerCase().includes('smtp')) ? [{ kind: 'smtp', label: 'E-mail de envio não configurado: convites e redefinições de senha não serão enviados', count: 0, link: '/superadmin/integrations?tab=smtp' }] : [])];
  return (
    <>
      {header}
      <div className="stack">
        <KpiRow>
          <Kpi label="Escritórios ativos" value={k.activeTenants} hint={<Variation cur={k.activeTenants} prev={k.activeTenantsPrev} />} />
          <Kpi label="Em avaliação" value={k.trialTenants} hint={`${k.trialExpiring7d} ${k.trialExpiring7d === 1 ? 'termina' : 'terminam'} em 7 dias`} />
          <Kpi label="Receita mensal recorrente" value={money(k.mrr)} hint={<Variation cur={Number(k.mrr)} prev={k.mrrPrev === null ? null : Number(k.mrrPrev)} money />} />
          <Kpi label="Inadimplência" value={money(k.overdueValue)} hint={`${pct(k.delinquentPct)} dos escritórios`} />
          <Kpi label="Cancelamentos em 30 dias" value={pct(k.churn30dPct)} />
          <Kpi label="Recebido no mês" value={money(k.receivedMonth)} hint={<Variation cur={Number(k.receivedMonth)} prev={Number(k.receivedPrevMonth)} money />} />
        </KpiRow>

        <div className="grid items-start gap-4 lg:grid-cols-2 xl:grid-cols-3">
          <Card title="O que precisa de atenção" className="h-full">
            {pending.length === 0 ? (
              <EmptyState compact illustration="tasks" title="Nenhuma pendência no momento." />
            ) : (
              <ul className="stack-sm m-0 list-none p-0" aria-label="Pendências operacionais">
                {pending.map((p) => (
                  <li key={p.kind} className="flex items-start justify-between gap-3">
                    <Link to={p.link}>{p.label}</Link>
                    {p.count > 0 && <Badge tone="warning">{p.count}</Badge>}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title="Saúde da plataforma" className="h-full">
            <div className="stack-sm">
              <div className="row">
                <span aria-hidden className={cn('inline-block size-2.5 rounded-full', agent.online ? 'bg-primary-action' : 'bg-destructive')} />
                <strong>{agent.online ? 'Monitoramento do servidor ativo' : 'Monitoramento do servidor fora do ar'}</strong>
                {agent.seenAt && <span className="muted">verificado {relative(agent.seenAt)}</span>}
              </div>
              {!agent.online && agent.error && <span className="muted">{agent.error}</span>}
              {agent.online && (
                <>
                  <UsageBar used={agent.cpuPct ?? 0} max={100} label={`Processador: ${Math.round(agent.cpuPct ?? 0)}%`} />
                  <UsageBar used={agent.memPct ?? 0} max={100} label={`Memória: ${Math.round(agent.memPct ?? 0)}%`} />
                  <UsageBar used={agent.diskPct ?? 0} max={100} label={`Disco: ${Math.round(agent.diskPct ?? 0)}%`} />
                </>
              )}
              <div>
                Alertas ativos: <Link className="inline-link" to="/superadmin/ops/alerts">{d.health.alertsFiring ?? '—'}</Link>
              </div>
              <div className="muted">
                Cobrança: {d.billingMode === 'SIMULATED' ? 'modo de testes (sem provedor configurado)' : d.billingMode === 'SANDBOX' ? 'provedor em modo de testes' : 'provedor em produção'}
              </div>
            </div>
          </Card>
          <Card title="Atividade recente" className="h-full">
            {d.recentAudit.length === 0 ? (
              <EmptyState compact illustration="tasks" title="Nenhuma atividade registrada." />
            ) : (
              <ul className="stack-sm m-0 list-none p-0">
                {d.recentAudit.map((a) => (
                  <li key={a.id}>
                    <strong>{a.actor?.name ?? (a as AuditItem & { actorName?: string }).actorName ?? 'Sistema'}</strong> — {a.actionLabel ?? a.action}
                    {a.tenant ? ` · ${a.tenant.name}` : (a as AuditItem & { tenantName?: string }).tenantName ? ` · ${(a as AuditItem & { tenantName?: string }).tenantName}` : ''}
                    <div className="muted">{relative(a.createdAt)}</div>
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-4">
              <Link to="/superadmin/audit">Ver histórico completo</Link>
            </div>
          </Card>
        </div>

        <div className="grid-main-side">
          <Card title="Receita recorrente — últimos 12 meses">
            {hasMrr ? (
              <ChartContainer config={{}} className="h-full w-full aspect-auto" style={CHART_H}>
                <LineChart data={mrrSeries}>
                  <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" />
                  <XAxis dataKey="month" tick={{ fill: 'var(--muted-foreground)' }} />
                  <YAxis tick={{ fill: 'var(--muted-foreground)' }} tickFormatter={(v) => `R$ ${Number(v).toLocaleString('pt-BR')}`} width={90} />
                  <ChartTooltip content={<ChartTooltipContent />} formatter={tooltipMoney} />
                  <Line type="monotone" dataKey="mrr" name="Receita recorrente" stroke="var(--primary)" strokeWidth={2} dot={false} />
                </LineChart>
              </ChartContainer>
            ) : (
              <ChartEmpty />
            )}
          </Card>
          <Card title="Escritórios por status">
            {byStatus.some((x) => x.count) ? (
              <ChartContainer config={{}} className="h-full w-full aspect-auto" style={CHART_H}>
                <BarChart data={byStatus} layout="vertical" margin={{ left: 16 }}>
                  <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" />
                  <XAxis type="number" allowDecimals={false} tick={{ fill: 'var(--muted-foreground)' }} />
                  <YAxis type="category" dataKey="status" tick={{ fill: 'var(--muted-foreground)' }} width={90} />
                  <ChartTooltip content={<ChartTooltipContent />} />
                  <Bar dataKey="count" name="Escritórios" fill="var(--primary)" />
                </BarChart>
              </ChartContainer>
            ) : (
              <ChartEmpty />
            )}
          </Card>
        </div>

        <div className="grid-2">
          <Card title="Novos × cancelados por mês">
            {hasNvc ? (
              <ChartContainer config={{}} className="h-full w-full aspect-auto" style={{ height: 240 }}>
                <BarChart data={nvc}>
                  <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" />
                  <XAxis dataKey="month" tick={{ fill: 'var(--muted-foreground)' }} />
                  <YAxis allowDecimals={false} tick={{ fill: 'var(--muted-foreground)' }} />
                  <ChartTooltip content={<ChartTooltipContent />} />
                  <ChartLegend content={<ChartLegendContent />} />
                  <Bar dataKey="created" name="Novos" fill="var(--primary)" />
                  <Bar dataKey="canceled" name="Cancelados" fill="var(--destructive)" />
                </BarChart>
              </ChartContainer>
            ) : (
              <ChartEmpty />
            )}
          </Card>
          <Card title="Receita por plano no mês">
            {byPlan.some((x) => x.value > 0) ? (
              <ChartContainer config={{}} className="h-full w-full aspect-auto" style={{ height: 240 }}>
                <BarChart data={byPlan}>
                  <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" />
                  <XAxis dataKey="plan" tick={{ fill: 'var(--muted-foreground)' }} />
                  <YAxis tick={{ fill: 'var(--muted-foreground)' }} width={80} />
                  <ChartTooltip content={<ChartTooltipContent />} formatter={tooltipMoney} />
                  <Bar dataKey="value" name="Receita" fill="var(--primary)" />
                </BarChart>
              </ChartContainer>
            ) : (
              <ChartEmpty />
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
