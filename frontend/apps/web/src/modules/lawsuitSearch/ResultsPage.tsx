import type { ReactNode } from 'react';
import { useUrlState } from '@/lib/useUrlState';
import { collectCursorResults } from '@/lib/bulkSelection';
import { BulkTable as Table } from '@/components/BulkTable';
import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { LAWSUIT_SEARCH_STATUS_FILTERS, type LawsuitSearchStatusFilter } from '@orvya/shared';
import {
  Badge,
  Button,
  EmptyState,
  Icon,
  IconButton,
  PageHeader,
  Pagination,
  SearchField,
  Select,
  Sub,
  TableCount,
  TabPanel,
  Tabs,
  useToast,
  COLUMN_WIDTH,
} from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { api } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { dateTime, plural } from '@/lib/format';
import { useDebounced } from '@/lib/useDebounced';
import { usePagedQuery } from '@/lib/usePagedQuery';
import {
  isLink,
  isSearchPending,
  isPaused,
  isSuspended,
  canManageSearch,
  canPauseSearch,
  canResumeSearch,
  canRetrySearch,
  RESULTS_TAB_GROUP,
  searchKindLabel,
  searchResultSummary,
  searchStatus,
  searchTitle,
  SEARCH_KEY,
  useRetrySearch,
  type LawsuitSearch,
  type ResultsTab,
} from './api';
import { SearchResultModal } from './SearchResultModal';
import { REMOVE_SEARCH_MESSAGE, SearchControls } from './SearchControls';

const TABS = 'lawsuit-search-results';
const TAB_ITEMS: { key: ResultsTab; label: string; icon: ReactNode }[] = [
  { key: 'individual', label: 'Consulta processual', icon: <Icon name="search" /> },
  { key: 'batch', label: 'Consulta por advogado', icon: <Icon name="id-card" /> },
  { key: 'links', label: 'Em monitoramento', icon: <Icon name="monitor-cloud" /> },
];
const STATUS_FILTERS: { value: LawsuitSearchStatusFilter; label: string }[] = [
  { value: 'PENDING', label: 'Em andamento' },
  { value: 'PAUSED', label: 'Pausadas' },
  { value: 'FOUND', label: 'Com resultados' },
  { value: 'LINKED', label: 'Importadas' },
  { value: 'NOT_FOUND', label: 'Sem resultados' },
  { value: 'FAILED', label: 'Com falha' },
];
const parseTab = (value: string | null): ResultsTab =>
  TAB_ITEMS.some((item) => item.key === value) ? (value as ResultsTab) : 'individual';

/** Histórico persistente das buscas e vínculos; abrir ou fechar o detalhe nunca interrompe a consulta. */
export default function ResultsPage() {
  const navigate = useNavigate();
  const perms = usePerms();
  const qc = useQueryClient();
  const toast = useToast();
  const [sp, setSp] = useSearchParams();
  const tab = parseTab(sp.get('tab'));
  const selectedId = sp.get('search');
  const [status, setStatus] = useUrlState<LawsuitSearchStatusFilter | ''>(
    'status',
    '',
    (value): value is LawsuitSearchStatusFilter | '' =>
      ['', ...LAWSUIT_SEARCH_STATUS_FILTERS].includes(value),
  );
  const [text, setText] = useUrlState('q', '');
  const q = useDebounced(text.trim(), 350);
  const canCreate = perms.feature('lawsuitSearch') && !perms.readOnly && perms.can('records.create');
  const links = tab === 'links';
  const open = (id: string | null) => {
    const next = new URLSearchParams(sp);
    if (id) next.set('search', id);
    else next.delete('search');
    setSp(next, { replace: true });
  };
  const {
    query: list,
    rows,
    total,
    pagination,
  } = usePagedQuery({
    queryKey: [...SEARCH_KEY, 'list', tab, links ? '' : status, q],
    queryFn: (page, signal) =>
      api.get<{ items: LawsuitSearch[]; nextCursor: string | null; total: number }>(
        '/lawsuit-monitors',
        { mode: RESULTS_TAB_GROUP[tab], status: links ? undefined : status, q, ...page },
        { signal },
      ),
    refetchInterval: (data) => (data?.items.some(isSearchPending) ? 2500 : false),
  });
  const retry = useRetrySearch();

  // Avisa quando uma busca acompanhada nesta tela sai de "em andamento" (o sino recebe o alerta em qualquer tela).
  // Guarda se cada busca estava pendente (fila, execução, importação automática ou monitoramento a confirmar): uma busca
  // OAB termina como FOUND com importação ainda pendente, e o aviso vem quando essa pendência acaba.
  const wasPending = useRef(new Map<string, boolean>());
  useEffect(() => {
    let finished = false;
    for (const search of rows) {
      const before = wasPending.current.get(search.id);
      const pending = isSearchPending(search);
      wasPending.current.set(search.id, pending);
      if (!before || pending || isPaused(search) || isSuspended(search)) continue;
      finished = true;
      const title = searchTitle(search);
      const view =
        selectedId === search.id ? undefined : { label: 'Ver resultado', onClick: () => open(search.id) };
      if (isLink(search))
        search.status === 'FAILED'
          ? toast.warning(
              `Não foi possível sincronizar ${title}: ${search.errorMessage ?? 'tente novamente.'}`,
              view,
            )
          : toast.success(`Monitoramento de ${title} sincronizado.`, view);
      else if (search.status === 'FAILED')
        toast.warning(`Busca ${title} não concluída: ${search.errorMessage ?? 'tente novamente.'}`, view);
      else
        toast[search.errorCode === 'SEARCH_PARTIAL' ? 'warning' : 'success'](
          `Busca ${title} concluída${search.errorCode === 'SEARCH_PARTIAL' ? ' em parte' : ''}: ${search.status === 'NOT_FOUND' ? 'nenhum processo encontrado' : `${plural(search.resultCount, 'processo encontrado', 'processos encontrados')}`}.`,
          view,
        );
    }
    if (finished) void qc.invalidateQueries({ queryKey: ['alerts'] });
    // Reage só a cada nova lista recebida; `open` e `toast` são lidos no momento do aviso.
  }, [rows]);

  const newSearch = () => navigate(`/app/lawsuit-search/new?mode=${tab === 'batch' ? 'OAB' : 'CNJ'}`);
  const filtered = !!q || (!links && !!status);
  return (
    <>
      {/* O mesmo nome do item do menu lateral. */}
      <PageHeader
        title="Monitor de buscas"
        actions={
          perms.feature('lawsuitSearch') && (
            <Button onClick={newSearch} disabled={!canCreate} icon={<Icon name="search" />}>
              Buscar processos
            </Button>
          )
        }
      />
      <div>
        {/* Mesmos espaços das outras páginas: 20 px entre as abas e o conteúdo e 16 px entre filtros, contagem e lista. */}
        <Tabs<ResultsTab>
          idPrefix={TABS}
          className="mb-5"
          ariaLabel="Seções do Monitor de buscas"
          value={tab}
          onChange={(value) =>
            setSp(
              (previous) => {
                const copy = new URLSearchParams(previous);
                copy.set('tab', value);
                copy.delete('search');
                copy.delete(`${SEARCH_KEY[0]}.page`);
                return copy;
              },
              { replace: true },
            )
          }
          items={TAB_ITEMS}
        />
        <TabPanel idPrefix={TABS} value={tab}>
          <div className="stack-sm">
            <SearchField
              inputLabel={
                links
                  ? 'Pesquisar processos em monitoramento pelo número CNJ'
                  : 'Pesquisar buscas pelo número CNJ ou pela OAB'
              }
              value={text}
              onChange={(value) => setText(value)}
              onClear={() => setText('')}
              filters={
                !links && (
                  <div className="w-full sm:w-56">
                    <Select
                      aria-label="Situação"
                      value={status}
                      placeholder="Todas as situações"
                      options={STATUS_FILTERS}
                      onChange={(event) => setStatus(event.target.value as LawsuitSearchStatusFilter | '')}
                    />
                  </div>
                )
              }
            />
            {links && <TableCount>{plural(total, 'processo', 'processos')} em monitoramento</TableCount>}
            <Table<LawsuitSearch>
              selectionScope={{ tab, q, status }}
              selectionTotal={total}
              loadAll={(signal) =>
                collectCursorResults(
                  (cursor) =>
                    api.get<{ items: LawsuitSearch[]; nextCursor: string | null }>(
                      '/lawsuit-monitors',
                      {
                        mode: RESULTS_TAB_GROUP[tab],
                        status: links ? undefined : status,
                        q,
                        cursor,
                        limit: 100,
                      },
                      { signal },
                    ),
                  signal,
                )
              }
              onBulkComplete={() => {
                void qc.invalidateQueries({ queryKey: ['onboarding', 'welcome-oab'] });
                return qc.invalidateQueries({ queryKey: SEARCH_KEY });
              }}
              bulkActions={[
                {
                  label: 'Tentar novamente',
                  when: (row) => canCreate && row.status === 'FAILED' && canRetrySearch(row),
                  run: (row) => api.post(`/lawsuit-monitors/${row.id}/retry`),
                },
                {
                  label: 'Pausar buscas',
                  one: 'Pausar busca',
                  when: (row) => canCreate && canPauseSearch(row),
                  run: (row) => api.post(`/lawsuit-monitors/${row.id}/pause`),
                },
                {
                  label: 'Retomar buscas',
                  one: 'Retomar busca',
                  when: (row) => canCreate && canResumeSearch(row),
                  run: (row) => api.post(`/lawsuit-monitors/${row.id}/resume`),
                },
                {
                  label: 'Remover buscas',
                  one: 'Remover busca',
                  danger: true,
                  when: (row) => !perms.readOnly && canManageSearch(row),
                  confirmation: REMOVE_SEARCH_MESSAGE,
                  run: (row) => api.del(`/lawsuit-monitors/${row.id}`),
                },
              ]}
              caption="Buscas de processos"
              rowKey={(search) => search.id}
              rows={rows}
              loading={list.isLoading || list.isPlaceholderData || text.trim() !== q}
              onRowClick={(search) => open(search.id)}
              error={
                list.isError && !list.data ? (
                  <ErrorCard error={list.error} onRetry={list.refetch} />
                ) : undefined
              }
              empty={
                filtered ? (
                  <EmptyState filtered title="Nenhum registro encontrado" />
                ) : (
                  <EmptyState
                    illustration="search"
                    title={links ? 'Nenhum processo em monitoramento' : 'Nenhuma consulta feita'}
                    description={
                      links ? 'Vincule um processo ao tribunal para acompanhá-lo aqui.' : undefined
                    }
                    action={
                      !links ? (
                        <Button onClick={newSearch} disabled={!canCreate}>
                          Buscar processos
                        </Button>
                      ) : undefined
                    }
                  />
                )
              }
              columns={[
                {
                  key: 'date',
                  width: 160,
                  header: links ? 'Monitorado desde' : 'Data',
                  render: (search) => <span className="whitespace-nowrap">{dateTime(search.createdAt)}</span>,
                },
                {
                  key: 'query',
                  header: links ? 'Processo' : 'Busca',
                  render: (search) => (
                    <>
                      <Button
                        variant="link"
                        size="inline"
                        // O número do processo não quebra no meio (a célula da tabela quebra em qualquer
                        // ponto): conferir e copiar um CNJ partido em duas linhas é o erro que esta coluna
                        // mais provocava.
                        className="h-auto justify-start text-left whitespace-nowrap [overflow-wrap:normal]"
                        onClick={() => open(search.id)}
                      >
                        {searchTitle(search)}
                      </Button>
                      <Sub>{links ? search.matterTitle : searchKindLabel(search)}</Sub>
                    </>
                  ),
                },
                {
                  key: 'source',
                  header: 'Fonte',
                  width: 184,
                  render: (search) => search.sourceLabel ?? '—',
                },
                {
                  key: 'status',
                  header: 'Situação',
                  width: COLUMN_WIDTH.status,
                  render: (search) => {
                    const value = searchStatus(search);
                    return <Badge tone={value.tone}>{value.label}</Badge>;
                  },
                },
                {
                  key: 'results',
                  width: 112,
                  header: links ? 'Cadastros vinculados' : 'Resultados',
                  render: searchResultSummary,
                },
              ]}
              actions={(search) => (
                <>
                  <IconButton
                    label="Abrir resultado"
                    aria-label={`Abrir resultado de ${searchTitle(search)}`}
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => open(search.id)}
                  >
                    <Icon name="eye" />
                  </IconButton>
                  {search.status === 'FAILED' && (
                    <IconButton
                      label={isLink(search) ? 'Tentar sincronizar novamente' : 'Tentar novamente'}
                      variant="ghost"
                      size="icon-sm"
                      disabled={!canCreate || !canRetrySearch(search) || retry.isPending}
                      onClick={() => retry.mutate(search.id)}
                    >
                      <Icon name="sync-alt" />
                    </IconButton>
                  )}
                  <SearchControls
                    search={search}
                    canCreate={canCreate}
                    compact
                    onRemoved={() => {
                      if (selectedId === search.id) open(null);
                    }}
                  />
                </>
              )}
            />
            <Pagination {...pagination} />
          </div>
        </TabPanel>
      </div>
      {selectedId && (
        <SearchResultModal
          key={selectedId}
          id={selectedId}
          canCreate={canCreate}
          onClose={() => open(null)}
        />
      )}
    </>
  );
}
