import { ChartContainer, ChartTooltip, ChartTooltipContent } from '@orvya/ui/shadcn/chart';
import { updatedAt } from '@/lib/format';
import { TYPE_COLOR } from '@/lib/activityAppearance';
import { useState, type ReactNode } from 'react';
import { Bar, BarChart, CartesianGrid, LabelList, XAxis, YAxis } from 'recharts';
import { ACTIVITY_TYPE_LABEL } from '@orvya/shared';
import { Card, EmptyState, Icon, IconButton, Skeleton, Table, COLUMN_WIDTH } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';

export type ActType = 'TASK' | 'EVENT' | 'DEADLINE' | 'HEARING';
export interface ByResp {
  userId: string;
  name: string;
  TASK: number;
  EVENT: number;
  DEADLINE: number;
  HEARING: number;
  total: number;
}
export interface Totals {
  TASK: number;
  EVENT: number;
  DEADLINE: number;
  HEARING: number;
  total: number;
}

export { TYPE_COLOR } from '@/lib/activityAppearance';
/** Ordem dos contadores no original: Prazos / Audiências / Eventos / Tarefas. */
export const TYPE_ORDER: ActType[] = ['DEADLINE', 'HEARING', 'EVENT', 'TASK'];
export const TYPE_PLURAL: Record<ActType, string> = { DEADLINE: 'Prazos', HEARING: 'Audiências', EVENT: 'Eventos', TASK: 'Tarefas' };
/** Uma cor por série, sem repetir; acima disso a distribuição vira lista (`ShareList`). */
export const SERIES = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)'];

/** Classes compartilhadas pelas telas de estatísticas. */
export const dash = {
  grid: 'grid grid-cols-2 items-start gap-4 max-lg:grid-cols-1',
  topbar: 'mb-4 flex flex-wrap items-center justify-between gap-3',
  filters: 'flex flex-wrap items-center gap-2',
  filterLabel: 'text-sm font-normal text-muted-foreground',
  chart: 'h-[240px] w-full min-w-0',
  kpis: 'flex flex-wrap items-baseline gap-x-5 gap-y-1',
  kpi: 'flex items-baseline gap-1.5',
  kpiLabel: 'flex items-center gap-1 text-sm text-muted-foreground',
  kpiValue: 'text-base font-semibold tabular-nums',
  variationUp: 'font-normal text-primary-text',
  variationDown: 'font-normal text-destructive',
};

export const axis = { tick: { fill: 'var(--muted-foreground)' }, stroke: 'var(--input)' };
/** Só linhas horizontais: guiam a leitura das barras verticais sem poluir. */
export const grid = <CartesianGrid vertical={false} strokeDasharray="3 3" stroke="var(--border)" />;
/** Valor no fim da barra horizontal; dispensa eixo X e grade. */
const endLabel = { position: 'right' as const, fill: 'var(--foreground)', fontSize: 12 };
/** Altura das barras horizontais: uma linha de ~30px por responsável. */
export const rowsHeight = (rows: number) => Math.max(96, rows * 30 + 16);

/** Filtros da tela à esquerda; horário da última atualização à direita, uma vez por tela. */
export function DashboardToolbar({ children, updated }: { children?: ReactNode; updated?: string }) {
  return (
    <div className={dash.topbar}>
      <div className={cn(dash.filters, 'min-w-0 flex-1')}>{children}</div>
      <div className="ml-auto flex items-center gap-2">
        {updated && <span className="text-sm whitespace-nowrap text-muted-foreground">{updatedAt(updated)}</span>}
      </div>
    </div>
  );
}

/** Card padrão de indicador: título com ⓘ (ajuda), alternância gráfico ↔ tabela, indicadores, filtros e vazio. */
export function ChartCard({
  title, description, filters, kpis, children, loading, empty, emptyText, emptyDescription, help, className, data,
}: {
  title: string;
  description?: string;
  filters?: ReactNode;
  /** Indicadores exibidos acima do gráfico e da tabela. */
  kpis?: ReactNode;
  children?: ReactNode;
  loading?: boolean;
  empty?: boolean;
  emptyText?: ReactNode;
  /** Texto de apoio do estado vazio; `null` omite (quando o vazio já é o resultado, ex.: nada atrasado). */
  emptyDescription?: ReactNode | null;
  help: string;
  className?: string;
  /** Tabela com os mesmos dados do gráfico, mostrada no lugar dele. */
  data?: ReactNode;
}) {
  const [showHelp, setShowHelp] = useState(false);
  const [table, setTable] = useState(false);
  const ready = !loading && !empty;
  return (
    <Card compact className={className}>
      <div className="flex min-w-0 flex-col gap-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-0.5">
              <h2 className="m-0 text-base font-semibold">{title}</h2>
              <IconButton label="Saiba mais sobre este gráfico" size="icon-xs" aria-expanded={showHelp} onClick={() => setShowHelp((v) => !v)}>
                <Icon name="info" size={16} />
              </IconButton>
            </div>
            {description && <p className="m-0 text-sm text-muted-foreground">{description}</p>}
          </div>
          {ready && data && (
            <IconButton label={table ? 'Ver gráfico' : 'Ver dados em tabela'} size="icon-sm" aria-pressed={table} onClick={() => setTable((v) => !v)}>
              <Icon name={table ? 'bar_chart' : 'table_view'} size={18} />
            </IconButton>
          )}
        </div>
        {showHelp && <p className="m-0 rounded-md bg-muted p-2 text-sm text-muted-foreground">{help}</p>}
        {filters && <div className={dash.filters}>{filters}</div>}
        {loading ? <Skeleton height={220} /> : empty ? <EmptyState compact illustration="chart" title={emptyText ?? 'Ainda não há dados para exibir'} description={emptyDescription === undefined ? 'Os dados aparecem aqui conforme a equipe usa o Orvya.' : (emptyDescription ?? undefined)} /> : (
          <>
            {kpis}
            {table && data ? data : children}
          </>
        )}
      </div>
    </Card>
  );
}

/** Total em destaque e um contador por tipo; o ponto colorido serve de legenda do gráfico. */
export function TypeKpis({ totals }: { totals: Totals }) {
  return (
    <div className={dash.kpis}>
      <div className={dash.kpi}>
        <span className="text-sm text-muted-foreground">Total</span>
        <span className="text-lg font-semibold tabular-nums">{totals.total.toLocaleString('pt-BR')}</span>
      </div>
      {TYPE_ORDER.map((t) => (
        <div key={t} className={dash.kpi}>
          <span className={dash.kpiLabel}>
            <span className="inline-block size-2.5 rounded-full" style={{ background: TYPE_COLOR[t] }} aria-hidden />
            {TYPE_PLURAL[t]}
          </span>
          <span className={cn(dash.kpiValue, !totals[t] && 'font-normal text-muted-foreground')}>{totals[t].toLocaleString('pt-BR')}</span>
        </div>
      ))}
    </div>
  );
}

/** Barras horizontais empilhadas por tipo de atividade, uma linha por responsável, com o total no fim. */
export function ByResponsibleChart({ rows }: { rows: ByResp[] }) {
  return (
    <div style={{ width: '100%', height: rowsHeight(rows.length) }}>
      <ChartContainer config={{}} className="h-full w-full aspect-auto">
        <BarChart data={rows} layout="vertical" margin={{ left: 0, right: 32, top: 0, bottom: 0 }} barCategoryGap={6}>
          <XAxis type="number" hide allowDecimals={false} />
          <YAxis type="category" dataKey="name" width={130} axisLine={false} tickLine={false} tick={axis.tick} />
          <ChartTooltip content={<ChartTooltipContent />} cursor={{ fill: 'var(--muted)' }} />
          {TYPE_ORDER.map((t, i) => (
            <Bar key={t} dataKey={t} name={ACTIVITY_TYPE_LABEL[t]} stackId="a" fill={TYPE_COLOR[t]} maxBarSize={20}>
              {i === TYPE_ORDER.length - 1 && <LabelList dataKey="total" {...endLabel} />}
            </Bar>
          ))}
        </BarChart>
      </ChartContainer>
    </div>
  );
}

export function ByResponsibleTable({ rows }: { rows: ByResp[] }) {
  return <Table caption="Atividades por responsável e tipo" rows={rows} rowKey={(row) => row.userId} columns={[{ key: 'name', header: 'Responsável', width: COLUMN_WIDTH.person, render: (row) => row.name }, ...TYPE_ORDER.map((type) => ({ key: type, header: TYPE_PLURAL[type], render: (row: ByResp) => row[type] })), { key: 'total', header: 'Total', render: (row) => row.total }]} />;
}

/** Uma barra horizontal por item, com o valor no fim (ex.: andamentos por responsável). */
export function RankingChart<T extends object>({ rows, dataKey, nameKey, name }: { rows: T[]; dataKey: string; nameKey: string; name: string }) {
  return (
    <div style={{ width: '100%', height: rowsHeight(rows.length) }}>
      <ChartContainer config={{}} className="h-full w-full aspect-auto">
        <BarChart data={rows} layout="vertical" margin={{ left: 0, right: 32, top: 0, bottom: 0 }} barCategoryGap={6}>
          <XAxis type="number" hide allowDecimals={false} />
          <YAxis type="category" dataKey={nameKey} width={130} axisLine={false} tickLine={false} tick={axis.tick} />
          <ChartTooltip content={<ChartTooltipContent />} cursor={{ fill: 'var(--muted)' }} />
          <Bar dataKey={dataKey} name={name} fill="var(--chart-3)" maxBarSize={20} radius={[0, 4, 4, 0]}>
            <LabelList dataKey={dataKey} {...endLabel} />
          </Bar>
        </BarChart>
      </ChartContainer>
    </div>
  );
}

/** Participação de cada item no total: nome, barra proporcional, quantidade e percentual. */
export function ShareList({ items, unit }: { items: { userId: string; name: string; count: number; pct: number }[]; unit: string }) {
  return (
    <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
      {items.map((item) => (
        <li key={item.userId} className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)_auto] items-center gap-3 text-sm" aria-label={`${item.name}: ${item.count} ${unit} (${item.pct}%)`}>
          <span className="truncate text-muted-foreground" title={item.name}>{item.name}</span>
          <span className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden>
            <span className="block h-full rounded-full bg-[var(--chart-3)]" style={{ width: `${item.pct}%` }} />
          </span>
          <span className="tabular-nums" aria-hidden><strong>{item.count.toLocaleString('pt-BR')}</strong> <span className="text-muted-foreground">({item.pct.toLocaleString('pt-BR')}%)</span></span>
        </li>
      ))}
    </ul>
  );
}

export function ChartData<T extends object>({ rows, columns, caption }: { rows: T[]; columns: [string, string][]; caption: string }) {
  const items: Record<string, unknown>[] = rows.map(row => Object.fromEntries(Object.entries(row)));
  return <Table<Record<string, unknown>> caption={caption} rows={items} rowKey={row => String(row.userId ?? row.key ?? row.name ?? row.label)} columns={columns.map(([key, header]) => ({ key, header, render: row => typeof row[key] === 'number' ? Number(row[key]).toLocaleString('pt-BR') : String(row[key] ?? '—') }))} />;
}
