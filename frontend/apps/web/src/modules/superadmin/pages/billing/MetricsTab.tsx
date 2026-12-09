import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  ChartLegend,
  ChartLegendContent,
} from '@orvya/ui/shadcn/chart';
import { useMemo } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, Line, LineChart, ReferenceLine, XAxis, YAxis } from 'recharts';
import { Banner, Card, Kpi, KpiRow, Select, Skeleton, CalendarInput, Toolbar } from '@orvya/ui';
import { formatBRL } from '@orvya/shared';
import { api } from '@/lib/api';
import { CsvButton, ErrorCard, useQueryFilters } from '../../ui';
import { monthLabel, pct } from '../../format';

// Resultados financeiros — doc 06 §A.9.8 e §A.10.

interface Metrics {
  current: {
    mrr: string;
    arr: string;
    arpa: string;
    payingTenants: number;
    complimentaryCount: number;
    complimentaryValue: string;
    churnLogosPct: number;
    churnRevenuePct: number;
    delinquencyPct: number;
    overdueValue: string;
    receivedValue: string;
  };
  series: {
    month: string;
    mrr: string;
    newMrr: string;
    expansionMrr: string;
    contractionMrr: string;
    churnedMrr: string;
    received: string;
    overdue: string;
    payingTenants: number;
    byPlan: Record<string, { mrr: string; received: string; count: number }>;
  }[];
}

const ym = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
/** Período da consulta; `null` enquanto o intervalo personalizado não tiver as duas datas. */
function range(period: string, from?: string, to?: string) {
  const now = new Date();
  if (period === 'custom') return from && to ? { from, to } : null;
  const n = period === 'month' ? 0 : Number(period) - 1;
  const start = new Date(now.getFullYear(), now.getMonth() - n, 1);
  return { from: ym(start), to: ym(now) };
}

/** Lê o valor de um token CSS (Recharts precisa da cor resolvida nos atributos SVG). */
function cssVar(name: string) {
  if (typeof window === 'undefined') return '';
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || 'currentColor';
}
const PALETTE = [
  '--chart-4',
  '--chart-2',
  '--chart-1',
  '--chart-5',
  '--chart-3',
  '--destructive',
  '--chart-1',
  '--muted-foreground',
];
const brl = (v: number) => formatBRL(v);
const short = (v: number) =>
  Math.abs(v) >= 1000
    ? `${(v / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil`
    : String(Math.round(v));

/** Resultados da plataforma: receita recorrente, cancelamentos e inadimplência por período, com exportação. */
export function MetricsTab() {
  const f = useQueryFilters({ period: '12', from: '', to: '' });
  const r = range(f.values.period, f.values.from, f.values.to);
  const q = useQuery({
    queryKey: ['sa', 'metrics', r],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<Metrics>('/superadmin/billing/metrics', r!, { signal }),
    placeholderData: keepPreviousData,
    enabled: !!r,
  });
  const colors = useMemo(
    () => Object.fromEntries([...PALETTE, '--border', '--muted-foreground'].map((v) => [v, cssVar(v)])),
    [],
  );

  const data = q.data;
  const plans = useMemo(
    () => [...new Set((data?.series ?? []).flatMap((s) => Object.keys(s.byPlan ?? {})))],
    [data],
  );
  const series = useMemo(
    () =>
      (data?.series ?? []).map((s) => ({
        label: monthLabel(s.month),
        mrr: Number(s.mrr),
        received: Number(s.received),
        newMrr: Number(s.newMrr),
        expansionMrr: Number(s.expansionMrr),
        contractionMrr: -Math.abs(Number(s.contractionMrr)),
        churnedMrr: -Math.abs(Number(s.churnedMrr)),
        ...Object.fromEntries(plans.map((p) => [p, Number(s.byPlan?.[p]?.received ?? 0)])),
      })),
    [data, plans],
  );
  const c = data?.current;
  const axis = { stroke: colors['--muted-foreground'] };

  return (
    <>
      {/* Período do relatório (não é filtro de lista): o mesmo seletor de período das Consultas judiciais. */}
      <Toolbar>
        <Select
          aria-label="Período"
          value={f.values.period}
          onChange={(e) => f.set({ period: e.target.value })}
          options={[
            { value: 'month', label: 'Mês atual' },
            { value: '3', label: 'Últimos 3 meses' },
            { value: '6', label: 'Últimos 6 meses' },
            { value: '12', label: 'Últimos 12 meses' },
            { value: 'custom', label: 'Escolher período' },
          ]}
        />
        {f.values.period === 'custom' && (
          <>
            <span aria-hidden className="text-sm text-muted-foreground">
              de
            </span>
            <CalendarInput
              aria-label="Mês inicial"
              type="month"
              className="w-40"
              value={f.values.from}
              onChange={(next) => f.set({ from: next })}
            />
            <span aria-hidden className="text-sm text-muted-foreground">
              até
            </span>
            <CalendarInput
              aria-label="Mês final"
              type="month"
              className="w-40"
              value={f.values.to}
              onChange={(next) => f.set({ to: next })}
            />
          </>
        )}
        {r && (
          <div className="ml-auto">
            <CsvButton path="/superadmin/billing/metrics/export.csv" query={r} name="resultados" />
          </div>
        )}
      </Toolbar>
      {!r ? (
        <Banner title="Escolha o período">Informe o mês inicial e o mês final para ver os resultados.</Banner>
      ) : q.isError ? (
        <ErrorCard error={q.error} onRetry={q.refetch} />
      ) : !data || !c ? (
        <Skeleton height={300} />
      ) : (
        <div className="stack">
          <KpiRow>
            <Kpi label="Receita recorrente mensal" value={brl(Number(c.mrr))} />
            <Kpi label="Receita recorrente anual" value={brl(Number(c.arr))} />
            <Kpi label="Receita média por escritório" value={brl(Number(c.arpa))} />
            <Kpi label="Assinaturas pagantes" value={c.payingTenants} />
            <Kpi label="Receita recebida" value={brl(Number(c.receivedValue))} tone="success" />
          </KpiRow>
          <KpiRow>
            <Kpi
              label="Escritórios cancelados"
              value={pct(c.churnLogosPct)}
              tone={c.churnLogosPct > 0 ? 'danger' : undefined}
            />
            <Kpi
              label="Receita cancelada"
              value={pct(c.churnRevenuePct)}
              tone={c.churnRevenuePct > 0 ? 'danger' : undefined}
            />
            <Kpi
              label="Inadimplência"
              value={`${pct(c.delinquencyPct)} · ${brl(Number(c.overdueValue))}`}
              tone={Number(c.overdueValue) > 0 ? 'danger' : undefined}
            />
            <Kpi
              label="Cortesias"
              value={`${c.complimentaryCount} · ${brl(Number(c.complimentaryValue))}/mês`}
            />
          </KpiRow>
          {series.length === 0 ? (
            <Card>
              <p className="muted">Os dados aparecerão após o primeiro dia de operação.</p>
            </Card>
          ) : (
            <>
              <Card title="Receita recorrente mensal">
                <div className="h-70">
                  <ChartContainer config={{}} className="h-full w-full aspect-auto">
                    <LineChart data={series}>
                      <CartesianGrid stroke={colors['--border']} strokeDasharray="3 3" />
                      <XAxis dataKey="label" {...axis} />
                      <YAxis tickFormatter={short} {...axis} width={70} />
                      <ChartTooltip content={<ChartTooltipContent />} formatter={(v) => brl(Number(v))} />
                      <Line
                        type="monotone"
                        dataKey="mrr"
                        name="Receita recorrente"
                        stroke={colors['--chart-4']}
                        strokeWidth={2}
                        dot={false}
                      />
                    </LineChart>
                  </ChartContainer>
                </div>
              </Card>
              <div className="grid-2">
                <Card title="Receita recebida por plano">
                  <div className="h-70">
                    <ChartContainer config={{}} className="h-full w-full aspect-auto">
                      <BarChart data={series}>
                        <CartesianGrid stroke={colors['--border']} strokeDasharray="3 3" />
                        <XAxis dataKey="label" {...axis} />
                        <YAxis tickFormatter={short} {...axis} width={70} />
                        <ChartTooltip content={<ChartTooltipContent />} formatter={(v) => brl(Number(v))} />
                        <ChartLegend content={<ChartLegendContent />} />
                        {plans.map((p, i) => (
                          <Bar
                            key={p}
                            dataKey={p}
                            stackId="plan"
                            name={p}
                            fill={colors[PALETTE[i % PALETTE.length]]}
                          />
                        ))}
                      </BarChart>
                    </ChartContainer>
                  </div>
                </Card>
                <Card title="Variação da receita recorrente">
                  <div className="h-70">
                    <ChartContainer config={{}} className="h-full w-full aspect-auto">
                      <BarChart data={series} stackOffset="sign">
                        <CartesianGrid stroke={colors['--border']} strokeDasharray="3 3" />
                        <XAxis dataKey="label" {...axis} />
                        <YAxis tickFormatter={short} {...axis} width={70} />
                        <ChartTooltip content={<ChartTooltipContent />} formatter={(v) => brl(Number(v))} />
                        <ChartLegend content={<ChartLegendContent />} />
                        <ReferenceLine y={0} stroke={colors['--muted-foreground']} />
                        <Bar
                          dataKey="newMrr"
                          name="Novas assinaturas"
                          stackId="m"
                          fill={colors['--chart-2']}
                        />
                        <Bar dataKey="expansionMrr" name="Aumentos" stackId="m" fill={colors['--chart-4']} />
                        <Bar
                          dataKey="contractionMrr"
                          name="Reduções"
                          stackId="m"
                          fill={colors['--chart-1']}
                        />
                        <Bar
                          dataKey="churnedMrr"
                          name="Cancelamentos"
                          stackId="m"
                          fill={colors['--destructive']}
                        />
                      </BarChart>
                    </ChartContainer>
                  </div>
                </Card>
              </div>
            </>
          )}
        </div>
      )}
    </>
  );
}
