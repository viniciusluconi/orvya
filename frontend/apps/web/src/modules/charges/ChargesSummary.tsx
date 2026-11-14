import { ErrorCard } from '@/components/ErrorCard';
import { useQuery } from '@tanstack/react-query';
import { Bar, BarChart, Cell, LabelList, XAxis, YAxis } from 'recharts';
import { Button, Card, Dropdown, Icon, Kpi, KpiRow, Switch } from '@orvya/ui';
import { ChartContainer, ChartTooltip, ChartTooltipContent } from '@orvya/ui/shadcn/chart';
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
              <Button variant="outline" icon={<Icon name="calendar_today" />} iconRight={<Icon name="keyboard_arrow_down" />} {...p}>
                {PERIOD_LABEL[filters.period]}
              </Button>
            )}
            items={(Object.keys(PERIOD_LABEL) as ChargePeriod[]).map((period) => ({
              label: PERIOD_LABEL[period],
              icon: <Icon name={period === filters.period ? 'check' : 'radio_button_unchecked'} />,
              onClick: () => onFilters({ ...filters, period }),
            }))}
          />
        </div>
      }
    >
      {summary.isError ? (
        <ErrorCard error={summary.error} onRetry={() => summary.refetch()} />
      ) : !data ? (
        <KpiRow>{CHARGE_GROUPS.map((g) => <Kpi key={g} label={CHARGE_GROUP_LABEL[g]} value="" loading />)}</KpiRow>
      ) : filters.chart ? (
        <SummaryChart data={data} onOpenGroup={onOpenGroup} />
      ) : (
        <KpiRow>
          {CHARGE_GROUPS.map((g) => <GroupKpi key={g} group={g} data={data.groups[g]} onOpen={() => onOpenGroup(g)} />)}
        </KpiRow>
      )}
    </Card>
  );
}

/** Indicador de uma situação: valor, líquido, clientes e cobranças, e a participação no valor do período; abre a lista do grupo. */
function GroupKpi({ group, data, onOpen }: { group: ChargeGroup; data: ChargeSummary['groups'][ChargeGroup]; onOpen: () => void }) {
  const label = CHARGE_GROUP_LABEL[group];
  const customers = plural(data.customers, 'cliente', 'clientes');
  const charges = plural(data.count, 'cobrança', 'cobranças');
  return (
    <Kpi
      label={label}
      help={GROUP_HELP[group]}
      value={formatBRL(data.value)}
      hint={`${formatBRL(data.netValue)} líquido · ${customers} · ${charges}`}
      srLabel={`${label}: ${charges} de ${customers}, ${formatBRL(data.value)} (${formatBRL(data.netValue)} líquido), ${Math.round(data.share * 100)}% do valor do período`}
      share={data.share}
      tone={GROUP_TONE[group].tone}
      onClick={onOpen}
      disabled={data.count === 0}
    />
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
