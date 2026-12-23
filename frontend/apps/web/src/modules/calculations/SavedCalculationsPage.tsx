import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Badge,
  Button,
  COLUMN_WIDTH,
  EmptyState,
  FilterButton,
  FilterChips,
  Icon,
  PageHeader,
  Pagination,
  SearchField,
  Sub,
  Table,
  type BadgeTone,
  type Column,
  type FilterGroup,
} from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { api } from '@/lib/api';
import { date } from '@/lib/format';
import { usePagedQuery } from '@/lib/usePagedQuery';
import { titleCell } from '@/modules/matters/styles';
import { STATUS as DEBT_STATUS } from './CalculationsPage';
import {
  brl,
  RGPS_STATUS_LABEL,
  RGPS_STATUS_TONE,
  rgpsPath,
  type RgpsKind,
  type RgpsStatus,
} from './rgps/api';

type SavedType = 'DEBT' | RgpsKind;

type Item = {
  id: string;
  type: SavedType;
  typeLabel: string;
  description: string;
  status: string;
  summaryLabel: string | null;
  summaryValue: string | null;
  matter: { id: string; title: string } | null;
  contact: { id: string; name: string } | null;
  updatedAt: string;
  canManage: boolean;
};
type Page = { items: Item[]; total: number; offset: number; limit: number };

const TYPE_LABEL: Record<SavedType, string> = {
  DEBT: 'Atualização judicial',
  BENEFICIOS: 'RGPS Benefícios',
  ATRASADOS: 'RGPS Atrasados',
  VALOR_CAUSA: 'Valor da causa (RGPS)',
};
const TYPE_TONE: Record<SavedType, BadgeTone> = {
  DEBT: 'neutral',
  BENEFICIOS: 'primary',
  ATRASADOS: 'warning',
  VALOR_CAUSA: 'warning',
};
const DEBT_TONE: Record<string, BadgeTone> = { DRAFT: 'neutral', COMPUTED: 'success', STALE: 'warning' };

const FILTER_GROUPS: FilterGroup[] = [
  {
    key: 'type',
    title: 'Calculadora',
    allLabel: 'Todas as calculadoras',
    options: Object.entries(TYPE_LABEL).map(([value, label]) => ({ value, label })),
  },
];

export const savedPath = (item: Pick<Item, 'id' | 'type'>) =>
  item.type === 'DEBT' ? `/app/calculos/${item.id}` : rgpsPath(item.type, item.id);

/** Meus cálculos: os de atualização judicial e os previdenciários numa lista só, com busca e filtro por calculadora. */
export default function SavedCalculationsPage() {
  const navigate = useNavigate();
  const [sp, setSp] = useSearchParams();
  const type = sp.get('type') ?? '';
  const appliedQ = sp.get('q') ?? '';
  const [q, setQ] = useState(appliedQ);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    clearTimeout(timer.current);
    setQ(appliedQ);
  }, [appliedQ]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const setParam = (key: string, value: string) =>
    setSp(
      (previous) => {
        const copy = new URLSearchParams(previous);
        if (value) copy.set(key, value);
        else copy.delete(key);
        return copy;
      },
      { replace: true },
    );
  const updateQ = (text: string) => {
    setQ(text);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setParam('q', text.trim()), 350);
  };
  // Cálculos de um processo ou de uma pessoa, pelo endereço (`?matterId=` ou `?contactId=`).
  const links = { matterId: sp.get('matterId'), contactId: sp.get('contactId') };
  const { query, rows, total, pagination } = usePagedQuery({
    queryKey: ['saved-calculations', appliedQ, type, links.matterId, links.contactId],
    queryFn: ({ limit }, signal, offset) =>
      api.get<Page>(
        '/saved-calculations',
        { q: appliedQ || undefined, type: type || undefined, ...links, offset, limit },
        { signal },
      ),
  });
  const grand = useQuery({
    queryKey: ['saved-calculations', 'grand-total'],
    queryFn: ({ signal }) => api.get<Page>('/saved-calculations', { limit: 1 }, { signal }),
  });
  const filtering = !!appliedQ || !!type || !!links.matterId || !!links.contactId;
  const empty = !query.isLoading && !query.isError && grand.data?.total === 0;
  const columns: Column<Item>[] = [
    {
      key: 'description',
      header: 'Descrição',
      render: (r) => (
        <span className={titleCell}>
          <strong className="list-title">{r.description || 'Cálculo sem descrição'}</strong>
          {(r.matter || r.contact) && (
            <Sub>{[r.matter?.title, r.contact?.name].filter(Boolean).join(' · ')}</Sub>
          )}
        </span>
      ),
    },
    {
      key: 'type',
      header: 'Calculadora',
      width: COLUMN_WIDTH.code,
      render: (r) => <Badge tone={TYPE_TONE[r.type]}>{TYPE_LABEL[r.type] ?? r.typeLabel}</Badge>,
    },
    {
      key: 'status',
      header: 'Situação',
      width: COLUMN_WIDTH.status,
      render: (r) =>
        r.type === 'DEBT' ? (
          <Badge tone={DEBT_TONE[r.status] ?? 'neutral'}>{DEBT_STATUS[r.status] ?? r.status}</Badge>
        ) : (
          <Badge tone={RGPS_STATUS_TONE[r.status as RgpsStatus] ?? 'neutral'}>
            {RGPS_STATUS_LABEL[r.status as RgpsStatus] ?? r.status}
          </Badge>
        ),
    },
    {
      key: 'updatedAt',
      header: 'Atualização',
      width: COLUMN_WIDTH.date,
      render: (r) => date(r.updatedAt),
    },
    {
      key: 'summary',
      header: 'Resultado',
      width: COLUMN_WIDTH.money,
      align: 'right',
      render: (r) =>
        r.summaryLabel ? (
          <span className="flex flex-col items-end">
            {r.summaryValue !== null && (
              <span className="whitespace-nowrap tabular-nums">{brl(r.summaryValue)}</span>
            )}
            <Sub>{r.summaryLabel}</Sub>
          </span>
        ) : (
          '—'
        ),
    },
  ];
  return (
    <>
      <PageHeader
        title="Meus cálculos"
        actions={
          <Button icon={<Icon name="plus" />} onClick={() => navigate('/app/calculos')}>
            Novo cálculo
          </Button>
        }
      />
      {empty && !filtering ? (
        <EmptyState
          illustration="calculations"
          title="Nenhum cálculo salvo"
          action={
            <Button icon={<Icon name="calculator" />} onClick={() => navigate('/app/calculos')}>
              Escolher calculadora
            </Button>
          }
        />
      ) : (
        <>
          <SearchField
            inputLabel="Pesquisar cálculos"
            value={q}
            onClear={() => updateQ('')}
            onChange={(value) => updateQ(value)}
            filters={
              <FilterButton
                title="Filtros dos cálculos"
                groups={FILTER_GROUPS}
                value={{ type }}
                onApply={(next) => setParam('type', next.type ?? '')}
              />
            }
          />
          <FilterChips
            className="mt-2"
            groups={FILTER_GROUPS}
            value={{ type }}
            onRemove={() => setParam('type', '')}
          />
          <div
            className={
              filtering ? 'mt-5 mb-3 flex flex-wrap items-center gap-2 text-sm text-muted-foreground' : 'mt-5'
            }
          >
            {filtering && (
              <>
                <Icon name="list-ul" size="sm" aria-hidden />
                <span>
                  {total} de {grand.data?.total ?? total} cálculos
                </span>
              </>
            )}
          </div>
          <Table
            caption="Meus cálculos"
            columns={columns}
            rows={rows}
            rowKey={(r) => `${r.type}-${r.id}`}
            loading={query.isLoading || query.isPlaceholderData}
            error={
              query.isError ? <ErrorCard error={query.error} onRetry={() => query.refetch()} /> : undefined
            }
            onRowClick={(r) => navigate(savedPath(r))}
            getRowLabel={(r) => r.description || 'Cálculo sem descrição'}
            empty={<EmptyState compact illustration="filter" title="Nenhum cálculo encontrado" />}
          />
          <Pagination {...pagination} />
        </>
      )}
    </>
  );
}
