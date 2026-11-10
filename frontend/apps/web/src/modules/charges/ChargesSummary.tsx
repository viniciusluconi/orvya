import { ErrorCard } from '@/components/ErrorCard';
import { useQuery } from '@tanstack/react-query';
import { Bar, BarChart, Cell, LabelList, XAxis, YAxis } from 'recharts';
import { Button, Card, Dropdown, Icon, IconButton, ProgressBar, Skeleton, Switch } from '@orvya/ui';
import { ChartContainer, ChartTooltip, ChartTooltipContent } from '@orvya/ui/shadcn/chart';
import { cn } from '@orvya/ui/lib/utils';
import { CHARGE_GROUP_LABEL, CHARGE_GROUPS, formatBRL, type ChargeGroup } from '@orvya/shared';
import { api } from '@/lib/api';
import { axis } from '../dashboards/charts';
import { PERIOD_LABEL, type ChargePeriod, type ChargeSummary } from './api';
import { GROUP_HELP, GROUP_TONE } from './chargeGroups';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export interface SummaryFilters {
  period: ChargePeriod;
  chart: boolean;
}

/** Bloco 1 — Situação das cobranças: Recebidas, Confirmadas, Aguardando pagamento e Vencidas. */
export function ChargesSummary({
  accountId, range, filters, onFilters, onOpenGroup,
}: {
  accountId: string;
  range: { from?: string; to?: string };
  filters: SummaryFilters;
  onFilters: (f: SummaryFilters) => void;
  onOpenGroup: (group: ChargeGroup) => void;
}) {
  const query = { accountId, ...range };
  const summary = useQuery({
    queryKey: ['financial', 'charges', 'summary', query],
    queryFn: ({ signal }: { signal: AbortSignal }) => api.get<ChargeSummary>('/financial/charges/summary', query, { signal }),
  });
  const data = summary.data;
  return (
    <Card
      title="Situação das cobranças"
      action={
        <div className="flex flex-wrap items-center gap-3">
          <Switch checked={filters.chart} onChange={(chart) => onFilters({ ...filters, chart })} label="Versão gráfico" />
          <Dropdown
            align="end"
            trigger={(p) => (
              <Button variant="outline" icon={<Icon name="calendar_today" size={16} />} iconRight={<Icon name="keyboard_arrow_down" size={14} />} {...p}>
                {PERIOD_LABEL[filters.period]}
              </Button>
            )}
            items={(Object.keys(PERIOD_LABEL) as ChargePeriod[]).map((period) => ({
              label: PERIOD_LABEL[period],
              icon: <Icon name={period === filters.period ? 'check' : 'radio_button_unchecked'} size={16} />,
              onClick: () => onFilters({ ...filters, period }),
            }))}
          />
        </div>
      }
    >
      {summary.isError ? (
        <ErrorCard error={summary.error} onRetry={() => summary.refetch()} />
      ) : !data ? (
        <div className="grid grid-cols-4 gap-4 max-xl:grid-cols-2 max-sm:grid-cols-1">{CHARGE_GROUPS.map((g) => <Skeleton key={g} height={168} />)}</div>
      ) : filters.chart ? (
        <SummaryChart data={data} onOpenGroup={onOpenGroup} />
      ) : (
        <div className="grid grid-cols-4 gap-4 max-xl:grid-cols-2 max-sm:grid-cols-1">
          {CHARGE_GROUPS.map((g) => <GroupCard key={g} group={g} data={data.groups[g]} onOpen={() => onOpenGroup(g)} />)}
        </div>
      )}
    </Card>
  );
}

function GroupCard({ group, data, onOpen }: { group: ChargeGroup; data: ChargeSummary['groups'][ChargeGroup]; onOpen: () => void }) {
  const tone = GROUP_TONE[group];
  const empty = data.count === 0;
  const link = 'flex w-full items-center gap-2 rounded-sm py-1 text-left text-sm disabled:cursor-default disabled:text-muted-foreground disabled:opacity-60 transition-colors enabled:hover:[color:color-mix(in_oklch,currentColor_72%,white)] focus-visible:outline-2 focus-visible:outline-ring';
  return (
    <section className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-card p-4" aria-label={CHARGE_GROUP_LABEL[group]}>
      <div className="flex items-start justify-between gap-2">
        <h4 className="m-0 text-sm font-semibold">{CHARGE_GROUP_LABEL[group]}</h4>
        <IconButton label={GROUP_HELP[group]} variant="ghost" size="icon-xs"><Icon name="info" size={16} /></IconButton>
      </div>
      <div>
        <div className={cn('text-2xl font-semibold tabular-nums', tone.text)}>{formatBRL(data.value)}</div>
        <div className="text-xs text-muted-foreground tabular-nums">{formatBRL(data.netValue)} líquido</div>
      </div>
      <ProgressBar
        value={data.share * 100}
        label={`${CHARGE_GROUP_LABEL[group]}: ${Math.round(data.share * 100)}% do valor do período`}
        className={cn('h-3 flex-none', tone.bar, empty && 'bg-[repeating-linear-gradient(135deg,var(--muted)_0_6px,var(--border)_6px_12px)]')}
      />
      <div className={cn('flex flex-col', !empty && tone.text)}>
        <button type="button" className={link} disabled={empty} onClick={onOpen}>
          <Icon name="person" size={16} />
          <span className="flex-1">{plural(data.customers, 'cliente', 'clientes')}</span>
          <Icon name="chevron_right" size={16} />
        </button>
        <button type="button" className={link} disabled={empty} onClick={onOpen}>
          <Icon name="receipt_long" size={16} />
          <span className="flex-1">{plural(data.count, 'cobrança', 'cobranças')}</span>
          <Icon name="chevron_right" size={16} />
        </button>
      </div>
    </section>
  );
}

function SummaryChart({ data, onOpenGroup }: { data: ChargeSummary; onOpenGroup: (g: ChargeGroup) => void }) {
  const rows = CHARGE_GROUPS.map((g) => ({ group: g, name: CHARGE_GROUP_LABEL[g], value: Number(data.groups[g].value), count: data.groups[g].count }));
  return (
    <div className="h-[260px] w-full min-w-0">
      <ChartContainer config={{ value: { label: 'Valor' } }} className="aspect-auto h-full w-full">
        <BarChart data={rows} margin={{ left: 8, right: 8, top: 24, bottom: 0 }}>
          <XAxis dataKey="name" axisLine={false} tickLine={false} tick={axis.tick} />
          <YAxis hide />
          <ChartTooltip cursor={{ fill: 'var(--muted)' }} content={<ChartTooltipContent formatter={(v, _n, item) => `${formatBRL(Number(v))} · ${plural(item.payload.count, 'cobrança', 'cobranças')}`} />} />
          <Bar dataKey="value" name="Valor" radius={[4, 4, 0, 0]} maxBarSize={72} className="cursor-pointer" onClick={(d: { payload?: { group: ChargeGroup } }) => d.payload && onOpenGroup(d.payload.group)}>
            {rows.map((r) => <Cell key={r.group} fill={GROUP_TONE[r.group].fill} />)}
            <LabelList dataKey="value" position="top" formatter={(v) => formatBRL(Number(v))} fill="var(--foreground)" fontSize={12} />
          </Bar>
        </BarChart>
      </ChartContainer>
    </div>
  );
}
