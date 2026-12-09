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
import { useQueryFilters, useSaPerms } from '../ui';
import {
  BASE,
  CourtSwitch,
  CourtTestButton,
  JusbrOnlySwitch,
  PeriodSelect,
  QueryState,
  StateDot,
  courtState,
  useData,
  when,
  type BoardState,
  type Period,
  BOARD_LABELS,
} from './common';

type Row = {
  court: string;
  slug: string;
  acronym: string;
  label: string;
  systemLabel: string;
  jusbrOnly: boolean;
  status: string;
  message: string;
  success: number;
  notFound: number;
  errors: number;
  total: number;
  lastQueryAt: string | null;
};
type Overview = { courts: Row[] };
export type CourtSegment = 'STATE' | 'FEDERAL' | 'SUPERIOR';

const TITLES: Record<CourtSegment, string> = {
  STATE: 'Justiça Estadual',
  FEDERAL: 'Justiça Federal',
  SUPERIOR: 'Tribunais Superiores e Conselhos',
};
const segmentOf = (court: string): CourtSegment | 'LABOR' =>
  court.startsWith('TJ')
    ? 'STATE'
    : court.startsWith('TRT')
      ? 'LABOR'
      : /^(JF|TRF)/.test(court)
        ? 'FEDERAL'
        : 'SUPERIOR';
const STATES: BoardState[] = ['OPERATIONAL', 'SLOW', 'DOWN', 'OFF', 'UNKNOWN'];
const number = (value: number) => value.toLocaleString('pt-BR');

/**
 * Lista compacta dos tribunais de um segmento (estaduais, federais, superiores): situação no ponto colorido, consultas e
 * erros no período, teste e interruptor na linha. Os detalhes (estatísticas, histórico e configuração) ficam na página
 * de cada tribunal; os TRTs têm aba própria, com a configuração única do PJe-JT.
 */
export default function OverviewPage({ segment = 'STATE' }: { segment?: CourtSegment }) {
  const f = useQueryFilters({ period: '7d', q: '', status: '' });
  const period = (['24h', '7d', '30d', 'all'].includes(f.values.period) ? f.values.period : '7d') as Period;
  const search = f.values.q;
  const status = f.values.status === 'ALL' ? '' : f.values.status;
  const perms = useSaPerms();
  const q = useData<Overview>('', { period });
  const courts = (q.data?.courts ?? []).filter((r) => segmentOf(r.court) === segment);
  const rows = courts.filter(
    (r) =>
      (!search || `${r.label} ${r.acronym} ${r.systemLabel}`.toLowerCase().includes(search.toLowerCase())) &&
      (!status || courtState(r.status) === status),
  );
  const groups: FilterGroup[] = [
    {
      key: 'status',
      title: 'Situação',
      allLabel: 'Todas as situações',
      options: STATES.map((value) => ({
        value,
        label: BOARD_LABELS[value],
        count: courts.filter((r) => courtState(r.status) === value).length,
      })),
    },
  ];
  const columns: Column<Row>[] = [
    {
      key: 'court',
      header: 'Tribunal',
      render: (r) => (
        <Link
          to={`${BASE}/tribunais/${r.slug}`}
          className="font-medium text-foreground no-underline hover:underline"
        >
          {r.label}
        </Link>
      ),
    },
    {
      key: 'system',
      header: 'Sistema',
      width: COLUMN_WIDTH.short,
      hideBelow: 'lg',
      render: (r) => (
        <span className="text-muted-foreground">{r.jusbrOnly ? 'Só JUS.BR' : r.systemLabel}</span>
      ),
    },
    {
      key: 'status',
      header: 'Situação',
      width: COLUMN_WIDTH.status,
      render: (r) => <StateDot state={courtState(r.status)} title={r.message} />,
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
    {
      key: 'last',
      header: 'Última consulta',
      width: COLUMN_WIDTH.dateTime,
      hideBelow: 'xl',
      render: (r) => <span className="whitespace-nowrap">{when(r.lastQueryAt)}</span>,
    },
    ...(perms.canWrite
      ? [
          {
            key: 'run',
            header: <span className="sr-only">Testar</span>,
            label: 'Testar',
            width: 96,
            render: (r: Row) => <CourtTestButton slug={r.slug} acronym={r.acronym} />,
          },
          {
            key: 'jusbrOnly',
            header: 'Só JUS.BR',
            width: 96,
            render: (r: Row) => (
              <JusbrOnlySwitch slug={r.slug} acronym={r.acronym} jusbrOnly={!!r.jusbrOnly} />
            ),
          },
          {
            key: 'enabled',
            header: 'Ligado',
            width: 80,
            render: (r: Row) => (
              <CourtSwitch slug={r.slug} acronym={r.acronym} enabled={r.status !== 'DISABLED'} />
            ),
          },
        ]
      : []),
  ];
  const filtered = !!(search || status);
  return (
    <Card
      title={TITLES[segment]}
      meta={`${number(courts.length)} conectores`}
      flush
      action={<PeriodSelect value={period} onChange={(value) => f.set({ period: value })} />}
    >
      <QueryState query={q}>
        <div className="px-5">
          <Toolbar>
            <FilterButton
              title="Filtros dos tribunais"
              groups={groups}
              value={{ status }}
              onApply={(next) => f.set({ status: next.status || null })}
            />
            <SearchBox
              inputLabel="Buscar tribunal"
              placeholder="Tribunal ou sistema"
              value={search}
              onChange={(value) => f.set({ q: value })}
            />
            {filtered && (
              <Button variant="link" size="sm" onClick={() => f.set({ q: null, status: null })}>
                Limpar filtros
              </Button>
            )}
          </Toolbar>
          <FilterChips
            className="-mt-2 mb-4"
            groups={groups}
            value={{ status }}
            onRemove={(key) => f.set({ [key]: null })}
          />
        </div>
        <Table
          caption={TITLES[segment]}
          columns={columns}
          rows={rows}
          rowKey={(r) => r.court}
          empty={<EmptyState compact filtered={filtered} title="Nenhum tribunal encontrado" />}
        />
      </QueryState>
    </Card>
  );
}
