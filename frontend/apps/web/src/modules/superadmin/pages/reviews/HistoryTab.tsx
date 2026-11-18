import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Badge, Button, EmptyState, FilterButton, FilterChips, Pagination, SearchBox, Table, Toolbar, type Column, type FilterGroup } from '@orvya/ui';
import { api } from '@/lib/api';
import { dateTime, relative } from '@/lib/format';
import { ErrorCard, type AdminPage } from '../../ui';
import { useListParams } from '../../kit';
import { isReviewActive, REVIEW_KIND_LABEL, REVIEW_STATUS_LABEL, REVIEW_STATUS_TONE, type ReviewCatalog, type ReviewRow } from './reviewTypes';

const FILTERS = ['q', 'status', 'target'] as const;

/** Histórico de todas as revisões, com a situação, o resultado, quem pediu e quando; a linha abre o relatório. */
export function HistoryTab({ catalog, onOpen }: { catalog?: ReviewCatalog; onOpen: (id: string) => void }) {
  const list = useListParams(FILTERS);
  const history = useQuery({
    queryKey: ['sa', 'reviews', 'list', list.apiQuery],
    queryFn: ({ signal }) => api.get<AdminPage<ReviewRow>>('/superadmin/reviews', list.apiQuery, { signal }),
    placeholderData: keepPreviousData,
    refetchInterval: catalog?.running ? 10_000 : false,
  });
  const targets = catalog?.targets ?? [];
  const targetName = new Map(targets.map((t) => [t.key, t.name]));
  const groups: FilterGroup[] = [
    { key: 'status', title: 'Situação', allLabel: 'Todas as situações', options: Object.entries(REVIEW_STATUS_LABEL).map(([value, label]) => ({ value, label })) },
    { key: 'target', title: 'Alvo', allLabel: 'Todos os alvos', options: targets.map((t) => ({ value: t.key, label: t.name })) },
  ];
  const columns: Column<ReviewRow>[] = [
    { key: 'target', header: 'Alvo', render: (r) => <span><span className="font-semibold">{r.targetName}</span><span className="block text-xs text-muted-foreground">{REVIEW_KIND_LABEL[r.kind] ?? REVIEW_KIND_LABEL.module}</span></span> },
    { key: 'status', header: 'Situação', render: (r) => <Badge tone={REVIEW_STATUS_TONE[r.status]}>{REVIEW_STATUS_LABEL[r.status]}</Badge> },
    { key: 'summary', header: 'Resultado', hideBelow: 'lg', render: (r) => <span className="line-clamp-2 max-w-md text-muted-foreground">{r.summary ?? (isReviewActive(r.status) ? 'Em andamento…' : '—')}</span> },
    { key: 'requestedBy', header: 'Pedida por', hideBelow: 'xl', render: (r) => r.requestedBy?.name ?? '—' },
    { key: 'queuedAt', header: 'Quando', render: (r) => <span className="whitespace-nowrap text-muted-foreground" title={dateTime(r.queuedAt)}>{relative(r.queuedAt)}</span> },
  ];
  const rows = history.data?.data;
  return (
    <>
      <Toolbar>
        <FilterButton title="Filtros do histórico" groups={groups} value={list.filters} onApply={(next) => list.setFilter({ status: next.status || null, target: next.target || null })} />
        <SearchBox autoComplete="off" inputLabel="Resultado da revisão" placeholder="Resultado da revisão" value={list.filters.q} onCommit={(value) => list.setFilter({ q: value })} minLength={2} />
        {list.hasFilters && <Button variant="link" size="sm" onClick={list.clear}>Limpar filtros</Button>}
      </Toolbar>
      <FilterChips className="-mt-2 mb-4" groups={groups} value={list.filters} onRemove={(key) => list.setFilter({ [key]: null })} />
      <Table<ReviewRow>
        caption="Histórico de revisões"
        columns={columns}
        rows={rows ?? []}
        rowKey={(r) => r.id}
        loading={history.isLoading}
        refreshing={history.isPlaceholderData}
        error={history.isError && !rows ? <ErrorCard error={history.error} onRetry={history.refetch} /> : undefined}
        onRowClick={(r) => onOpen(r.id)}
        rowLabel={(r) => `Abrir revisão de ${targetName.get(r.targetKey) ?? r.targetName}`}
        empty={list.hasFilters
          ? <EmptyState compact illustration="filter" title="Nenhuma revisão encontrada" description="Verifique os filtros selecionados." />
          : <EmptyState compact illustration="history" title="Nenhuma revisão feita ainda" description="Escolha um alvo na aba Alvos e use Revisar." />}
      />
      {history.data && <Pagination page={history.data.page} pageSize={history.data.pageSize} total={history.data.total} onPage={list.setPage} onPageSize={list.setPageSize} />}
    </>
  );
}
