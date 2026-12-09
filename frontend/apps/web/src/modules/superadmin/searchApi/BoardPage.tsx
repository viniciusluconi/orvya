import { Link } from 'react-router-dom';
import {
  Button,
  Card,
  EmptyState,
  FilterButton,
  FilterChips,
  SearchBox,
  Table,
  Toolbar,
  type Column,
  type FilterGroup,
  COLUMN_WIDTH,
} from '@orvya/ui';
import { ExternalLink } from '@orvya/ui/icons';
import { useQueryFilters } from '../ui';
import {
  BASE,
  BOARD_LABELS,
  PeriodSelect,
  QueryState,
  StateDot,
  useData,
  when,
  type BoardState,
  type Period,
} from './common';

type Item = {
  key: string;
  name: string;
  group: string;
  state: BoardState;
  message: string;
  total: number;
  errors: number;
  path: string;
};
type Board = {
  at: string;
  summary: {
    operational: number;
    slow: number;
    down: number;
    off: number;
    unknown: number;
    total: number;
    errors: number;
  };
  groups: { key: string; label: string }[];
  items: Item[];
};

const STATES: BoardState[] = ['OPERATIONAL', 'SLOW', 'DOWN', 'OFF', 'UNKNOWN'];
const number = (value: number) => value.toLocaleString('pt-BR');
/** Problemas primeiro: fora do ar, lentidão, sem verificação, funcionando e desligados por último. */
const ORDER: Record<BoardState, number> = { DOWN: 0, SLOW: 1, UNKNOWN: 2, OPERATIONAL: 3, OFF: 4 };

/**
 * Visão geral das consultas judiciais: uma lista única com todas as integrações (tribunais, JUS.BR, fontes do CNJ e
 * auxiliares), o estado em verde, amarelo ou vermelho e o total de consultas e de erros no período.
 */
export default function BoardPage() {
  const f = useQueryFilters({ period: 'all', q: '', state: '', group: '' });
  const period = (['24h', '7d', '30d', 'all'].includes(f.values.period) ? f.values.period : 'all') as Period;
  const { q: search, state, group } = f.values;
  const q = useData<Board>('/board', { period });
  const d = q.data;
  const items = d?.items ?? [];
  const label = (key: string) => d?.groups.find((g) => g.key === key)?.label ?? key;
  const rows = items
    .filter(
      (r) =>
        (!search || r.name.toLowerCase().includes(search.toLowerCase())) &&
        (!state || r.state === state) &&
        (!group || r.group === group),
    )
    .sort((a, b) => ORDER[a.state] - ORDER[b.state] || a.name.localeCompare(b.name, 'pt-BR'));
  const groups: FilterGroup[] = [
    {
      key: 'state',
      title: 'Situação',
      allLabel: 'Todas as situações',
      options: STATES.map((value) => ({
        value,
        label: BOARD_LABELS[value],
        count: items.filter((r) => r.state === value).length,
      })),
    },
    {
      key: 'group',
      title: 'Grupo',
      allLabel: 'Todos os grupos',
      options: (d?.groups ?? []).map((g) => ({
        value: g.key,
        label: g.label,
        count: items.filter((r) => r.group === g.key).length,
      })),
    },
  ];
  const columns: Column<Item>[] = [
    {
      key: 'state',
      header: 'Situação',
      width: COLUMN_WIDTH.status,
      render: (r) => <StateDot state={r.state} title={r.message} />,
    },
    {
      key: 'name',
      header: 'Integração',
      render: (r) => (
        <Link
          to={`${BASE}/${r.path}`}
          title={r.message}
          className="font-medium text-foreground no-underline hover:underline"
        >
          {r.name}
        </Link>
      ),
    },
    {
      key: 'group',
      header: 'Grupo',
      hideBelow: 'lg',
      render: (r) => <span className="text-muted-foreground">{label(r.group)}</span>,
    },
    {
      key: 'total',
      header: 'Consultas',
      width: COLUMN_WIDTH.number,
      align: 'right',
      render: (r) => number(r.total),
    },
    {
      key: 'errors',
      header: 'Erros',
      width: COLUMN_WIDTH.number,
      align: 'right',
      render: (r) => <span className={r.errors ? 'text-destructive' : undefined}>{number(r.errors)}</span>,
    },
  ];
  const filtered = !!(search || state || group);
  const counts: Record<BoardState, number> = d
    ? {
        OPERATIONAL: d.summary.operational,
        SLOW: d.summary.slow,
        DOWN: d.summary.down,
        OFF: d.summary.off,
        UNKNOWN: d.summary.unknown,
      }
    : { OPERATIONAL: 0, SLOW: 0, DOWN: 0, OFF: 0, UNKNOWN: 0 };
  return (
    <QueryState query={q}>
      {d && (
        <>
          <Card
            title="Visão geral"
            meta={`Atualizado em ${when(d.at)}`}
            action={
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" size="sm" asChild>
                  <a href="https://status.orvya.net/" target="_blank" rel="noreferrer">
                    Página pública
                    <ExternalLink aria-hidden />
                  </a>
                </Button>
                <PeriodSelect value={period} onChange={(value) => f.set({ period: value })} />
              </div>
            }
            rows={[
              ['Consultas', number(d.summary.total)],
              [
                'Com erro',
                <span key="e" className={d.summary.errors ? 'text-destructive' : undefined}>
                  {number(d.summary.errors)}
                </span>,
              ],
              [
                'Integrações',
                <span key="s" className="flex flex-wrap gap-x-5 gap-y-1">
                  {STATES.filter(
                    (value) => ['OPERATIONAL', 'SLOW', 'DOWN'].includes(value) || counts[value] > 0,
                  ).map((value) => (
                    <span key={value} className="inline-flex items-center gap-1.5">
                      <StateDot state={value} />{' '}
                      <span className="font-medium tabular-nums">{number(counts[value])}</span>
                    </span>
                  ))}
                </span>,
              ],
            ]}
          />
          <Card title="Integrações" meta={`${number(items.length)} no total`} flush>
            <div className="px-5">
              <Toolbar>
                <FilterButton
                  title="Filtros das integrações"
                  groups={groups}
                  value={{ state, group }}
                  onApply={(next) => f.set({ state: next.state || null, group: next.group || null })}
                />
                <SearchBox
                  inputLabel="Buscar integração"
                  placeholder="Tribunal ou fonte"
                  value={search}
                  onChange={(value) => f.set({ q: value })}
                />
                {filtered && (
                  <Button
                    variant="link"
                    size="sm"
                    onClick={() => f.set({ q: null, state: null, group: null })}
                  >
                    Limpar filtros
                  </Button>
                )}
              </Toolbar>
              <FilterChips
                className="-mt-2 mb-4"
                groups={groups}
                value={{ state, group }}
                onRemove={(key) => f.set({ [key]: null })}
              />
            </div>
            <Table
              caption="Integrações"
              columns={columns}
              rows={rows}
              rowKey={(r) => r.key}
              empty={<EmptyState compact filtered={filtered} title="Nenhuma integração encontrada" />}
            />
          </Card>
        </>
      )}
    </QueryState>
  );
}
