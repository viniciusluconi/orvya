import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Button,
  CalendarInput,
  Card,
  COLUMN_WIDTH,
  Dropdown,
  EmptyState,
  Field,
  Icon,
  MultiAutocomplete,
  Table,
  useToast,
  type AcOption,
} from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { api, errorMessage } from '@/lib/api';
import { date } from '@/lib/format';
import { suggest } from '@/lib/lookups';
import { dash } from './charts';

type MetricKey =
  | 'activitiesDone'
  | 'deadlinesDone'
  | 'activitiesCreated'
  | 'mattersCreated'
  | 'mattersClosed'
  | 'movements'
  | 'consultationsCreated';

export interface CompareData {
  period: { from: string; to: string; days: number };
  previous: { from: string; to: string };
  metrics: { key: MetricKey; label: string; current: number; previous: number; variation: number | null }[];
  rows: { key: string; name: string; values: Record<MetricKey, { current: number; previous: number }> }[];
}

/** Colunas da tabela por responsável: os indicadores mais usados; a planilha leva todos. */
const TABLE_METRICS: MetricKey[] = ['activitiesDone', 'deadlinesDone', 'mattersCreated', 'movements'];

const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function variationText(v: number | null) {
  if (v === null) return 'sem base';
  return `${v > 0 ? '+' : ''}${v.toLocaleString('pt-BR')}%`;
}

function Variation({ v }: { v: number | null }) {
  return (
    <span
      className={
        v === null || v === 0 ? 'text-muted-foreground' : v > 0 ? dash.variationUp : dash.variationDown
      }
    >
      {variationText(v)}
    </span>
  );
}

/**
 * Comparativo (Business Intelligence): período livre comparado ao anterior de mesma duração, com a variação, o corte por
 * responsáveis e equipes e a exportação em CSV e XLSX. Conta só o que a pessoa vê.
 */
export function CompareTab() {
  const toast = useToast();
  const today = new Date();
  const [from, setFrom] = useState(iso(new Date(today.getFullYear(), today.getMonth(), 1)));
  const [to, setTo] = useState(iso(today));
  const [people, setPeople] = useState<AcOption[]>([]);
  const query = {
    from,
    to,
    userIds:
      people
        .filter((p) => p.kind !== 'TEAM')
        .map((p) => p.id)
        .join(',') || undefined,
    teamIds:
      people
        .filter((p) => p.kind === 'TEAM')
        .map((p) => p.id)
        .join(',') || undefined,
  };
  const valid = !!from && !!to && from <= to;
  const q = useQuery({
    queryKey: ['dashboards', 'compare', query],
    queryFn: ({ signal }) => api.get<CompareData>('/dashboards/compare', query, { signal }),
    enabled: valid,
  });
  const d = q.data;
  const exportAs = async (format: 'csv' | 'xlsx') => {
    try {
      await api.download('/dashboards/compare/export', { ...query, format }, `comparativo.${format}`);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="De" htmlFor="cmp-from">
          <CalendarInput id="cmp-from" type="date" value={from} max={to} onChange={setFrom} />
        </Field>
        <Field label="Até" htmlFor="cmp-to">
          <CalendarInput id="cmp-to" type="date" value={to} min={from} onChange={setTo} />
        </Field>
        <div className="min-w-64 flex-1">
          <Field label="Responsáveis e equipes">
            <MultiAutocomplete
              aria-label="Responsáveis e equipes"
              placeholder="Todo o escritório"
              values={people}
              onChange={setPeople}
              load={suggest('responsible')}
            />
          </Field>
        </div>
        <Dropdown
          align="end"
          trigger={(p) => (
            <Button variant="outline" icon={<Icon name="download" />} disabled={!d} {...p}>
              Exportar
            </Button>
          )}
          items={[
            { label: 'Planilha (XLSX)', onClick: () => void exportAs('xlsx') },
            { label: 'CSV', onClick: () => void exportAs('csv') },
          ]}
        />
      </div>
      {!valid && <p className="text-sm text-destructive">A data final vem depois da inicial.</p>}
      {d && (
        <p className="text-sm text-muted-foreground">
          {date(d.period.from)} a {date(d.period.to)} ({d.period.days} {d.period.days === 1 ? 'dia' : 'dias'}
          ), comparado a {date(d.previous.from)} a {date(d.previous.to)}.
        </p>
      )}
      {q.isError ? (
        <ErrorCard error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4" aria-busy={q.isLoading}>
            {(d?.metrics ?? []).map((m) => (
              <Card key={m.key}>
                <div className="flex flex-col gap-1">
                  <span className="text-sm text-muted-foreground">{m.label}</span>
                  <span className="text-2xl font-semibold tabular-nums">
                    {m.current.toLocaleString('pt-BR')}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    <Variation v={m.variation} /> · antes {m.previous.toLocaleString('pt-BR')}
                  </span>
                </div>
              </Card>
            ))}
          </div>
          <Table<CompareData['rows'][number]>
            caption="Comparativo por responsável"
            rows={d?.rows ?? []}
            loading={q.isLoading}
            rowKey={(r) => r.key}
            columns={[
              {
                key: 'name',
                header: 'Responsável',
                width: COLUMN_WIDTH.secondary,
                render: (r) => <span className="list-title">{r.name}</span>,
              },
              ...TABLE_METRICS.map((key) => ({
                key,
                header: d?.metrics.find((m) => m.key === key)?.label ?? key,
                render: (r: CompareData['rows'][number]) => (
                  <span className="tabular-nums">
                    {r.values[key].current.toLocaleString('pt-BR')}{' '}
                    <span className="text-xs">
                      (<Variation v={variationFor(r.values[key].current, r.values[key].previous)} />)
                    </span>
                  </span>
                ),
              })),
            ]}
            empty={
              <EmptyState
                compact
                illustration="inbox"
                title="Nada no período"
                description="Escolha outro período ou outros responsáveis."
              />
            }
          />
        </>
      )}
    </div>
  );
}

/** Mesma regra do servidor: sem base (anterior zero), "sem base". */
export function variationFor(current: number, previous: number): number | null {
  if (previous === 0) return current === 0 ? 0 : null;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}
