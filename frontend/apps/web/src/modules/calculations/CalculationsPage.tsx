import { collectNumberedResults } from '@/lib/bulkSelection';
import { BulkTable as Table } from '@/components/BulkTable';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { usePagedQuery } from '@/lib/usePagedQuery';
import {
  Badge,
  Button,
  EmptyState,
  FilterButton,
  FilterChips,
  Icon,
  PageHeader,
  Pagination,
  SearchField,
  Sub,
  type BadgeTone,
  type Column,
  type FilterGroup,
  COLUMN_WIDTH,
} from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { api, ApiError } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { titleCell } from '@/modules/matters/styles';

import { AddActionButton } from '@/components/AddButton';
export const STATUS: Record<string, string> = {
  DRAFT: 'Rascunho',
  COMPUTED: 'Calculado',
  STALE: 'Índices revisados — recalcule',
};
const STATUS_TONE: Record<string, BadgeTone> = { DRAFT: 'neutral', COMPUTED: 'success', STALE: 'warning' };
/** Filtro da lista, no botão único "Filtrar" das listagens (com a etiqueta removível do filtro aplicado). */
const FILTER_GROUPS: FilterGroup[] = [
  {
    key: 'status',
    title: 'Situação',
    allLabel: 'Todas as situações',
    options: Object.entries(STATUS).map(([value, label]) => ({ value, label })),
  },
];

type Item = {
  id: string;
  description: string;
  status: string;
  updateDate: string;
  grandTotalDisplay: string | null;
  matter: { title: string } | null;
  contact: { name: string } | null;
  canManage: boolean;
};
type CalcPage = { items: Item[]; total: number; offset: number; limit: number };

const brl = (value: string | null) =>
  value === null ? '—' : Number(value).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/** O servidor limita os PDFs por minuto: numa seleção grande, espera a janela seguinte em vez de falhar. */
async function downloadPdf(id: string) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await api.download(`/calculations/${id}/pdf`);
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 429) || attempt >= 7) throw error;
      await new Promise((resolve) => setTimeout(resolve, 10_000));
    }
  }
}

/** Lista de cálculos no mesmo padrão da listagem de processos (cabeçalho, busca com filtros, contador e tabela). */
export default function CalculationsPage() {
  const navigate = useNavigate();
  const perms = usePerms();
  const [sp, setSp] = useSearchParams();
  const status = sp.get('status') ?? '';
  const appliedQ = sp.get('q') ?? '';
  const [q, setQ] = useState(appliedQ);
  const queryTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    clearTimeout(queryTimer.current);
    setQ(appliedQ);
  }, [appliedQ]);
  useEffect(() => () => clearTimeout(queryTimer.current), []);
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
    clearTimeout(queryTimer.current);
    queryTimer.current = setTimeout(() => setParam('q', text.trim()), 350);
  };
  const links = { matterId: sp.get('matterId'), contactId: sp.get('contactId') };

  const {
    query,
    rows: items,
    total,
    pagination,
  } = usePagedQuery({
    queryKey: ['calculations', appliedQ, status, links.matterId, links.contactId],
    queryFn: ({ limit }, signal, offset) =>
      api.get<CalcPage>(
        '/calculations',
        { q: appliedQ || undefined, status: status || undefined, ...links, offset, limit },
        { signal },
      ),
  });
  // Total sem filtros: decide entre o estado vazio do módulo e "nenhum resultado" e alimenta o "X de Y".
  const grand = useQuery({
    queryKey: ['calculations', 'grand-total'],
    queryFn: ({ signal }) => api.get<CalcPage>('/calculations', { limit: 1 }, { signal }),
  });
  const grandTotal = grand.data?.total ?? total;
  const filtering = !!appliedQ || !!status || !!links.matterId || !!links.contactId;
  const moduleEmpty = !query.isLoading && !query.isError && grand.data?.total === 0;
  const add = () =>
    navigate(
      `/app/calculos/novo?${new URLSearchParams(Object.entries(links).filter(([, v]) => v) as [string, string][])}`,
    );
  const addButton = (
    <Button icon={<Icon name="plus" />} disabled={perms.readOnly} onClick={add}>
      Adicionar cálculo
    </Button>
  );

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
      key: 'status',
      header: 'Situação',
      width: COLUMN_WIDTH.status,
      render: (r) => <Badge tone={STATUS_TONE[r.status] ?? 'neutral'}>{STATUS[r.status] ?? r.status}</Badge>,
    },
    {
      key: 'updateDate',
      header: 'Data de atualização',
      width: COLUMN_WIDTH.date,
      render: (r) => r.updateDate.slice(0, 10).split('-').reverse().join('/'),
    },
    {
      key: 'total',
      header: 'Total',
      width: COLUMN_WIDTH.money,
      align: 'right',
      render: (r) => <span className="whitespace-nowrap tabular-nums">{brl(r.grandTotalDisplay)}</span>,
    },
  ];

  return (
    <>
      <PageHeader
        title="Cálculos"
        actions={<AddActionButton text="Novo cálculo" disabled={perms.readOnly} onClick={add} />}
      />

      {moduleEmpty && !filtering ? (
        <EmptyState
          illustration="calculations"
          title="Faça cálculos de débitos no Orvya"
          description="Corrija valores, aplique juros e gere a memória de cálculo."
          action={addButton}
        />
      ) : (
        <>
          <SearchField
            inputLabel="Pesquisar cálculos"
            onClear={() => updateQ('')}
            value={q}
            onChange={(value) => updateQ(value)}
            filters={
              <FilterButton
                title="Filtros dos cálculos"
                groups={FILTER_GROUPS}
                value={{ status }}
                onApply={(next) => setParam('status', next.status ?? '')}
              />
            }
          />
          <FilterChips
            className="mt-2"
            groups={FILTER_GROUPS}
            value={{ status }}
            onRemove={() => setParam('status', '')}
          />

          {/* Contador só com busca/filtro ativo; o espaçamento acima da tabela se mantém. */}
          <div
            className={
              filtering ? 'mt-5 mb-3 flex flex-wrap items-center gap-2 text-sm text-muted-foreground' : 'mt-5'
            }
          >
            {filtering && (
              <>
                <Icon name="list-ul" size="sm" aria-hidden />
                <span>
                  {total} de {grandTotal} cálculos
                </span>
              </>
            )}
          </div>

          <Table
            selectionScope={{ appliedQ, status, ...links }}
            selectionTotal={total}
            loadAll={(signal) =>
              collectNumberedResults(async (page) => {
                const result = await api.get<CalcPage>(
                  '/calculations',
                  {
                    q: appliedQ || undefined,
                    status: status || undefined,
                    ...links,
                    offset: (page - 1) * 100,
                    limit: 100,
                  },
                  { signal },
                );
                return { ...result, pageSize: 100 };
              }, signal)
            }
            onBulkComplete={() => {
              void query.refetch();
              void grand.refetch();
            }}
            bulkActions={
              perms.readOnly
                ? []
                : [
                    {
                      label: 'Baixar PDFs',
                      one: 'Baixar PDF',
                      when: (row) => row.status !== 'DRAFT',
                      run: (row) => downloadPdf(row.id),
                    },
                    {
                      label: 'Duplicar cálculos',
                      one: 'Duplicar cálculo',
                      run: (row) => api.post(`/calculations/${row.id}/duplicate`),
                    },
                    {
                      label: 'Recalcular',
                      when: (row) => row.canManage,
                      run: (row) => api.post(`/calculations/${row.id}/run`),
                    },
                    {
                      label: 'Excluir cálculos',
                      one: 'Excluir cálculo',
                      danger: true,
                      when: (row) => row.canManage,
                      run: (row) => api.del(`/calculations/${row.id}`),
                    },
                  ]
            }
            caption="Cálculos"
            columns={columns}
            rows={items}
            rowKey={(r) => r.id}
            loading={query.isLoading || query.isPlaceholderData}
            error={
              query.isError ? <ErrorCard error={query.error} onRetry={() => query.refetch()} /> : undefined
            }
            onRowClick={(r) => navigate(`/app/calculos/${r.id}`)}
            getRowLabel={(r) => r.description || 'Cálculo sem descrição'}
            empty={<EmptyState compact illustration="filter" title="Nenhum cálculo encontrado" />}
          />
          <Pagination {...pagination} />
        </>
      )}
    </>
  );
}
