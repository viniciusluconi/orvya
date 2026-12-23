import { ErrorCard } from '@/components/ErrorCard';
import { useQuery } from '@tanstack/react-query';
import { Bar, BarChart, Cell, LabelList, XAxis, YAxis } from 'recharts';
import { Button, Card, Dropdown, Icon, Kpi, KpiRow, Segmented } from '@orvya/ui';
import { ChartContainer, ChartTooltip, ChartTooltipContent } from '@orvya/ui/shadcn/chart';
import { CHARGE_GROUP_LABEL, CHARGE_GROUPS, formatBRL, type ChargeGroup } from '@orvya/shared';
import { api } from '@/lib/api';
import { plural } from '@/lib/format';
import { axis } from '../dashboards/charts';
import { PERIOD_LABEL, type ChargePeriod, type ChargeSummary } from './api';
import { GROUP_TONE } from './chargeGroups';
import { MirrorCoverage } from './MirrorNotice';

export interface SummaryFilters {
  period: ChargePeriod;
  chart: boolean;
}

/** Exibição (indicadores ou gráfico) e período da situação das cobranças, à esquerda na linha da conta (ChargesTab). */
export function SummaryControls({
  filters,
  onFilters,
}: {
  filters: SummaryFilters;
  onFilters: (f: SummaryFilters) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Segmented
        value={filters.chart ? 'chart' : 'kpis'}
        onChange={(view) => onFilters({ ...filters, chart: view === 'chart' })}
        ariaLabel="Exibição da situação das cobranças"
        options={[
          { value: 'kpis', label: 'Indicadores' },
          { value: 'chart', label: 'Gráfico' },
        ]}
      />
      <Dropdown
        align="start"
        trigger={(p) => (
          <Button
            variant="outline"
            icon={<Icon name="calendar" />}
            iconRight={<Icon name="angle-down" />}
            aria-label={`Período: ${PERIOD_LABEL[filters.period]}`}
            {...p}
          >
            {PERIOD_LABEL[filters.period]}
          </Button>
        )}
        items={(Object.keys(PERIOD_LABEL) as ChargePeriod[]).map((period) => ({
          label: PERIOD_LABEL[period],
          icon: <Icon name={period === filters.period ? 'check' : 'circle'} />,
          onClick: () => onFilters({ ...filters, period }),
        }))}
      />
    </div>
  );
}

/** Bloco 1 — Situação das cobranças: Recebidas, Confirmadas, Aguardando pagamento e Vencidas (indicadores ou gráfico). */
export function ChargesSummary({
  accountId,
  range,
  chart,
  onOpenGroup,
}: {
  accountId: string;
  range: { from?: string; to?: string };
  chart: boolean;
  onOpenGroup: (group: ChargeGroup) => void;
}) {
  const query = { accountId, ...range };
  const summary = useQuery({
    queryKey: ['financial', 'charges', 'summary', query],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<ChargeSummary>('/financial/charges/summary', query, { signal }),
    refetchInterval: ({ state }) => (state.data?.mirror?.problem === 'BUSY' ? 15_000 : false),
  });
  const data = summary.data;
  if (summary.isError) return <ErrorCard error={summary.error} onRetry={() => summary.refetch()} />;
  if (!data)
    return (
      <KpiRow>
        {CHARGE_GROUPS.map((g) => (
          <Kpi key={g} label={CHARGE_GROUP_LABEL[g]} value="" loading />
        ))}
      </KpiRow>
    );
  return (
    <>
      {chart ? (
        <Card>
          <SummaryChart data={data} onOpenGroup={onOpenGroup} />
        </Card>
      ) : (
        <KpiRow>
          {CHARGE_GROUPS.map((g) => (
            <GroupKpi key={g} group={g} data={data.groups[g]} onOpen={() => onOpenGroup(g)} />
          ))}
        </KpiRow>
      )}
      <MirrorCoverage mirror={data.mirror} from={range.from} />
    </>
  );
}

/** Indicador de uma situação: valor, quantidade e participação no valor do período; abre a lista do grupo. */
function GroupKpi({
  group,
  data,
  onOpen,
}: {
  group: ChargeGroup;
  data: ChargeSummary['groups'][ChargeGroup];
  onOpen: () => void;
}) {
  const label = CHARGE_GROUP_LABEL[group];
  const charges = plural(data.count, 'cobrança', 'cobranças');
  return (
    <Kpi
      label={label}
      value={formatBRL(data.value)}
      hint={charges}
      srLabel={`${label}: ${charges}, ${formatBRL(data.value)}, ${Math.round(data.share * 100)}% do valor do período`}
      share={data.share}
      tone={GROUP_TONE[group].tone}
      onClick={onOpen}
      disabled={data.count === 0}
    />
  );
}

function SummaryChart({ data, onOpenGroup }: { data: ChargeSummary; onOpenGroup: (g: ChargeGroup) => void }) {
  const rows = CHARGE_GROUPS.map((g) => ({
    group: g,
    name: CHARGE_GROUP_LABEL[g],
    value: Number(data.groups[g].value),
    count: data.groups[g].count,
  }));
  return (
    <div className="h-[260px] w-full min-w-0">
      <ChartContainer config={{ value: { label: 'Valor' } }} className="aspect-auto h-full w-full">
        <BarChart data={rows} margin={{ left: 8, right: 8, top: 24, bottom: 0 }}>
          <XAxis dataKey="name" axisLine={false} tickLine={false} tick={axis.tick} />
          <YAxis hide />
          <ChartTooltip
            cursor={{ fill: 'var(--muted)' }}
            content={
              <ChartTooltipContent
                formatter={(v, _n, item) =>
                  `${formatBRL(Number(v))} · ${plural(item.payload.count, 'cobrança', 'cobranças')}`
                }
              />
            }
          />
          <Bar
            dataKey="value"
            name="Valor"
            radius={[4, 4, 0, 0]}
            maxBarSize={72}
            className="cursor-pointer"
            onClick={(d: { payload?: { group: ChargeGroup } }) => d.payload && onOpenGroup(d.payload.group)}
          >
            {rows.map((r) => (
              <Cell key={r.group} fill={GROUP_TONE[r.group].fill} />
            ))}
            <LabelList
              dataKey="value"
              position="top"
              formatter={(v) => formatBRL(Number(v))}
              fill="var(--foreground)"
              fontSize={12}
            />
          </Bar>
        </BarChart>
      </ChartContainer>
    </div>
  );
}
