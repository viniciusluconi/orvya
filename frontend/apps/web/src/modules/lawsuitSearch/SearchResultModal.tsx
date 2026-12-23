import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { formatNameCase, lawsuitSearchMonitorsOnImport } from '@orvya/shared';
import {
  Badge,
  Banner,
  BulkBar,
  Button,
  Checkbox,
  EmptyState,
  Icon,
  Modal,
  Pagination,
  Spinner,
  Table,
  TableCount,
  useConfirm,
  useToast,
  COLUMN_WIDTH,
} from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { api, ApiError, errorMessage } from '@/lib/api';
import { useRefreshMe } from '@/lib/auth';
import { jobToastId, useJobPolling } from '@/lib/backgroundJobs';
import { date, dateTime, plural } from '@/lib/format';
import { usePagedQuery } from '@/lib/usePagedQuery';
import {
  canRetrySearch,
  isSearchPending,
  isPaused,
  isSuspended,
  searchKindLabel,
  searchStatus,
  searchTitle,
  SEARCH_KEY,
  useRetrySearch,
  type LawsuitSearch,
  type SearchResultItem,
} from './api';
import { SearchControls } from './SearchControls';

/**
 * Nome da fonte como aparece para o escritório: genérico, sem dizer por qual caminho o dado chegou (tribunal ou base
 * nacional). Só as publicações do DJEN são nomeadas, porque o escritório as reconhece pelo diário.
 */
const sourceLabel = (source: string) => (source === 'DJEN' ? 'DJEN' : 'Poder Judiciário');

const IMPORT_JOB_KEY = 'lawsuit-search.import';
/** Seleção da importação em lote: com `all`, `ids` guarda as exceções (vale também para os itens ainda não carregados). */
type Pick = { all: boolean; ids: Set<number> };
const NO_PICK: Pick = { all: false, ids: new Set() };

const openMatter = (result: SearchResultItem, label = 'Abrir processo') =>
  result.importedMatterId ? <Link to={`/app/matters/${result.importedMatterId}`}>{label}</Link> : null;

/** Detalhe de uma busca (ou vínculo): processos encontrados, importação e nova tentativa. Fechar não interrompe a busca. */
export function SearchResultModal({
  id,
  canCreate,
  onClose,
}: {
  id: string;
  canCreate: boolean;
  onClose: () => void;
}) {
  const {
    query: details,
    rows: results,
    pagination,
  } = usePagedQuery({
    queryKey: [...SEARCH_KEY, 'detail', id],
    paginationKey: `search-detail-${id}`,
    queryFn: async (page, signal) => {
      const search = await api.get<LawsuitSearch>(`/lawsuit-monitors/${encodeURIComponent(id)}`, page, {
        signal,
      });
      return { items: search.result, total: search.resultCount, nextCursor: search.resultNextCursor, search };
    },
    refetchInterval: (data) => (data && isSearchPending(data.search) ? 2500 : false),
  });
  const search = details.data?.search;
  const status = search ? searchStatus(search) : null;
  return (
    <Modal
      open
      onClose={onClose}
      title={search ? searchTitle(search) : 'Resultado da busca'}
      width="min(1240px, calc(100vw - 2rem))"
      headerExtra={
        search && status ? (
          <div className="flex flex-wrap items-center gap-2 pt-2">
            <Badge tone={status.tone}>{status.label}</Badge>
            <span className="text-sm text-muted-foreground">
              {searchKindLabel(search)}
              {search.sourceLabel ? ` · ${search.sourceLabel}` : ''} ·{' '}
              {search.mode === 'LINK' ? 'Monitorado desde' : 'Solicitada em'} {dateTime(search.createdAt)}
            </span>
          </div>
        ) : undefined
      }
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          {search && <SearchControls search={search} canCreate={canCreate} onRemoved={onClose} />}
          <Button variant="outline" className="ml-auto" onClick={onClose}>
            Fechar
          </Button>
        </div>
      }
    >
      {details.isLoading ? (
        <Spinner />
      ) : details.isError && !details.data ? (
        <ErrorCard error={details.error} onRetry={details.refetch} />
      ) : (
        search && (
          <div className="stack-sm">
            {/* Busca por OAB que terminou com algo de fora, ou cuja releitura semanal falhou: a situação dela não muda. */}
            {search.mode === 'OAB_BATCH' &&
              search.errorMessage &&
              search.status !== 'FAILED' &&
              !isPaused(search) && (
                <Banner tone="warning">
                  <span>{search.errorMessage}</span>
                  {search.withoutParties?.some((number) => !search.errorMessage!.includes(number)) && (
                    <span className="mt-2 block">Lista completa: {search.withoutParties.join(', ')}.</span>
                  )}
                </Banner>
              )}
            {search.mode === 'LINK' ? (
              <LinkDetail search={search} results={results} canCreate={canCreate} />
            ) : isPaused(search) ? (
              <PausedSearchDetail
                search={search}
                results={results}
                pagination={<Pagination {...pagination} />}
              />
            ) : search.autoImport ? (
              <AutoImportDetail
                search={search}
                results={results}
                canCreate={canCreate}
                pagination={<Pagination {...pagination} />}
              />
            ) : (
              <SearchDetail
                search={search}
                results={results}
                canCreate={canCreate}
                pagination={<Pagination {...pagination} />}
              />
            )}
          </div>
        )
      )}
    </Modal>
  );
}

function PausedSearchDetail({
  search,
  results,
  pagination,
}: {
  search: LawsuitSearch;
  results: SearchResultItem[];
  pagination: React.ReactNode;
}) {
  return (
    <>
      <Banner tone="warning">
        Busca pausada. Os resultados recebidos e os processos já importados foram mantidos.
      </Banner>
      <TableCount>
        {plural(search.resultCount, 'processo encontrado', 'processos encontrados')} ·{' '}
        {plural(search.importedCount ?? 0, 'importado', 'importados')}
      </TableCount>
      <Table<SearchResultItem>
        caption="Resultados da busca pausada"
        rows={results}
        rowKey={(result) => String(result.resultIndex)}
        columns={[
          {
            key: 'title',
            header: 'Processo',
            render: (result) => <span className="font-medium">{formatNameCase(result.title)}</span>,
          },
          { key: 'number', header: 'Número CNJ', render: (result) => result.cnjFormatted },
          {
            key: 'state',
            header: 'Cadastro',
            render: (result) => (result.importedMatterId ? 'Importado' : 'Pendente'),
          },
        ]}
        actions={(result) => openMatter(result)}
      />
      {pagination}
    </>
  );
}

function LinkDetail({
  search,
  results,
  canCreate,
}: {
  search: LawsuitSearch;
  results: SearchResultItem[];
  canCreate: boolean;
}) {
  const retry = useRetrySearch();
  return (
    <>
      {isSuspended(search) ? (
        <Banner tone="warning">
          O monitoramento está suspenso pela cota. Libere uma vaga para retomar a coleta.
        </Banner>
      ) : isSearchPending(search) ? (
        <Banner tone="progress">
          {search.monitoringStatus === 'RUNNING'
            ? 'Sincronizando os andamentos…'
            : 'Aguardando a próxima coleta de andamentos.'}
        </Banner>
      ) : (
        search.status === 'FAILED' && (
          <Banner
            tone="danger"
            action={
              <Button
                variant="outline"
                disabled={!canCreate || !canRetrySearch(search)}
                loading={retry.isPending}
                onClick={() => retry.mutate(search.id)}
              >
                Tentar sincronizar novamente
              </Button>
            }
          >
            {search.errorMessage ?? 'Não foi possível sincronizar os andamentos deste processo.'}
          </Banner>
        )
      )}
      {!!search.instancesNotFound && (
        <Banner tone="warning">
          {plural(
            search.instancesNotFound,
            'recurso ou desdobramento cadastrado não apareceu',
            'recursos ou desdobramentos cadastrados não apareceram',
          )}{' '}
          nas consultas públicas. O restante segue monitorado, e a procura se repete a cada coleta.
        </Banner>
      )}
      <p className="m-0 text-sm text-muted-foreground">
        {search.lastSyncAt ? `Última coleta: ${dateTime(search.lastSyncAt)}.` : 'Primeira coleta pendente.'}
        {search.nextAttemptAt &&
          !isSuspended(search) &&
          ` Próxima tentativa: ${dateTime(search.nextAttemptAt)}.`}
      </p>
      <Table<SearchResultItem>
        caption="Processos vinculados"
        rows={results}
        rowKey={(result) => result.importedMatterId ?? String(result.resultIndex)}
        columns={[
          {
            key: 'title',
            header: 'Processo',
            render: (result) => (
              <span className="font-medium">
                {formatNameCase(result.title) || search.matterTitle || 'Processo cadastrado'}
              </span>
            ),
          },
          {
            key: 'number',
            header: 'Número CNJ',
            width: COLUMN_WIDTH.code,
            render: (result) => result.cnjFormatted,
          },
        ]}
        actions={(result) => openMatter(result)}
      />
    </>
  );
}

function AutoImportDetail({
  search,
  results,
  canCreate,
  pagination,
}: {
  search: LawsuitSearch;
  results: SearchResultItem[];
  canCreate: boolean;
  pagination: React.ReactNode;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const retry = useRetrySearch();
  const retryAuto = useMutation({
    mutationFn: () => api.post(`/lawsuit-monitors/${search.id}/retry-auto-import`),
    onMutate: () => toast.loading('Reenviando os processos pendentes…'),
    onSuccess: (_r, _v, id) => {
      toast.info('Os processos pendentes serão adicionados em segundo plano.', { id });
      void qc.invalidateQueries({ queryKey: SEARCH_KEY });
    },
    onError: (error, _v, id) => toast.error(errorMessage(error), { id }),
  });
  const pending = isSearchPending(search);
  const waiting = pending ? 0 : (search.importWaitingCount ?? 0);
  const missing = waiting + (search.importFailedCount ?? 0);
  // Um aviso por fato: a falha e os pendentes têm o próprio bloco (com a ação), a busca sem resultado fica no estado
  // vazio e "Adicionados ao escritório" já está na situação do cabeçalho.
  const message = pending
    ? 'Os processos são adicionados automaticamente e monitorados até o limite do plano. Você pode fechar esta janela.'
    : missing || ['FAILED', 'NOT_FOUND', 'LINKED'].includes(search.status)
      ? null
      : 'Os processos elegíveis foram adicionados ao escritório.';
  return (
    <>
      {message && <Banner tone={pending ? 'progress' : 'info'}>{message}</Banner>}
      {search.status === 'FAILED' && (
        <Banner
          tone="danger"
          action={
            <Button
              variant="outline"
              disabled={!canCreate || !canRetrySearch(search)}
              loading={retry.isPending}
              onClick={() => retry.mutate(search.id)}
            >
              Retomar busca
            </Button>
          }
        >
          {search.errorMessage ?? 'A pesquisa foi interrompida.'}
        </Banner>
      )}
      {missing > 0 && (
        <Banner
          tone="warning"
          action={
            <Button
              variant="outline"
              disabled={!canCreate || !canRetrySearch(search)}
              loading={retryAuto.isPending}
              onClick={() => retryAuto.mutate()}
            >
              Tentar adicionar pendentes
            </Button>
          }
        >
          {waiting
            ? plural(missing, 'processo ainda não foi adicionado', 'processos ainda não foram adicionados')
            : plural(missing, 'processo não pôde ser adicionado', 'processos não puderam ser adicionados')}
          .
          {(search.importedCount ?? 0) + missing === search.resultCount &&
            !!search.importedCount &&
            ' Os demais já estão no escritório.'}
        </Banner>
      )}
      <TableCount>
        {plural(search.importedCount ?? 0, 'processo adicionado', 'processos adicionados')} ·{' '}
        {plural(search.resultCount, 'encontrado', 'encontrados')}
      </TableCount>
      {search.status === 'NOT_FOUND' ? (
        <EmptyState illustration="search" title="Nenhum processo encontrado" />
      ) : (
        <>
          <Table<SearchResultItem>
            caption="Processos encontrados automaticamente"
            rows={results}
            rowKey={(result) => String(result.resultIndex)}
            columns={[
              {
                key: 'title',
                header: 'Processo',
                render: (result) => <span className="font-medium">{formatNameCase(result.title)}</span>,
              },
              {
                key: 'cnj',
                header: 'Número CNJ',
                width: COLUMN_WIDTH.code,
                render: (result) => result.cnjFormatted,
              },
              {
                key: 'state',
                header: 'Cadastro',
                width: COLUMN_WIDTH.status,
                render: (result) =>
                  result.importedMatterId
                    ? 'Adicionado'
                    : (result.importError ??
                      (result.stale
                        ? 'Sem movimentação há mais de dois anos: não entra sozinho'
                        : pending
                          ? 'Adicionando automaticamente…'
                          : 'Ainda não adicionado')),
              },
            ]}
            actions={(result) => openMatter(result)}
          />
          {pagination}
        </>
      )}
    </>
  );
}

function SearchDetail({
  search,
  results,
  canCreate,
  pagination,
}: {
  search: LawsuitSearch;
  results: SearchResultItem[];
  canCreate: boolean;
  pagination: React.ReactNode;
}) {
  const navigate = useNavigate();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const refreshMe = useRefreshMe();
  const retry = useRetrySearch();
  const monitorsOnImport = lawsuitSearchMonitorsOnImport(search.mode);
  const [monitor, setMonitor] = useState(monitorsOnImport);
  // A busca pelo número monitora por padrão no servidor: desmarcar precisa ir explícito.
  const monitoring = { monitor, ...(monitorsOnImport && !monitor ? { skipMonitoring: true } : {}) };
  const [pick, setPick] = useState<Pick>(NO_PICK);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: SEARCH_KEY });
    void refreshMe();
  };
  const importOne = useMutation({
    mutationFn: (index: number) =>
      api.post<{
        id: string;
        created: boolean;
        movements: number;
        movementsPending?: boolean;
        monitoring?: boolean;
      }>(`/lawsuit-monitors/${search.id}/import`, { resultIndex: index, ...monitoring }),
    onMutate: () => toast.loading('Importando processo…'),
    onSuccess: (result, _index, id) => {
      const action = { label: 'Abrir processo', onClick: () => navigate(`/app/matters/${result.id}`) };
      if (result.movementsPending)
        toast.warning(
          result.monitoring
            ? 'Processo importado. Os andamentos serão buscados na próxima sincronização.'
            : 'Processo importado com os dados disponíveis, sem monitoramento ativo.',
          { id, action },
        );
      else if (result.monitoring === false && monitor)
        toast.warning(
          'Processo cadastrado sem monitoramento. Confira as vagas do plano e a situação do processo.',
          { id, action },
        );
      else
        toast.success(
          result.created
            ? `Processo importado com ${plural(result.movements, 'andamento', 'andamentos')}.`
            : 'Processo já cadastrado atualizado com os dados disponíveis.',
          { id, action },
        );
      refresh();
    },
    onError: (error, _index, id) =>
      error instanceof ApiError && error.code === 'MONITOR_ALREADY_IMPORTED'
        ? toast.info('Este processo já foi importado.', { id })
        : toast.error(errorMessage(error), { id }),
  });
  const importJob = useJobPolling(
    (job) => {
      const result = job.result as
        | (typeof job.result & { pendingMovements?: number; unmonitored?: number; interrupted?: boolean })
        | null;
      setPick(NO_PICK);
      void refreshMe();
      void qc.invalidateQueries({ queryKey: ['alerts'] });
      if (result?.interrupted)
        return {
          tone: 'warning',
          message: `Importação interrompida. ${plural(result.done, 'processo importado foi preservado', 'processos importados foram preservados')}.`,
        };
      if (job.state === 'failed' || !result || result.failed > 0) return; // desfecho padrão (falha ou parcial)
      if (result.unmonitored)
        return {
          tone: 'warning',
          message: `${result.done} processos importados; ${result.unmonitored} sem monitoramento por falta de vagas.`,
        };
      return {
        tone: 'success',
        message: `${result.done} ${result.done === 1 ? 'processo importado' : 'processos importados'} com sucesso.`,
        description: result.pendingMovements
          ? `Os andamentos de ${result.pendingMovements} serão buscados na próxima sincronização.`
          : undefined,
      };
    },
    { key: IMPORT_JOB_KEY, invalidate: [[...SEARCH_KEY], ['matters']] },
  );
  const importBatch = useMutation({
    mutationFn: (body: {
      all: boolean;
      resultIndexes: number[];
      exclude: number[];
      monitor: boolean;
      skipMonitoring?: boolean;
    }) => api.post<{ jobId: string; total: number }>(`/lawsuit-monitors/${search.id}/import-batch`, body),
    onMutate: () => toast.loading('Enviando processos para importação…', { id: jobToastId(IMPORT_JOB_KEY) }),
    // O mesmo aviso segue com o andamento real do job até a conclusão.
    onSuccess: (result) =>
      importJob.start(result.jobId, {
        running: `Importando ${result.total} ${result.total === 1 ? 'processo' : 'processos'}`,
        done: ['processo importado', 'processos importados'],
      }),
    onError: (error, _v, id) => toast.error(errorMessage(error), { id }),
  });

  if (isSearchPending(search))
    return (
      <div role="status" className="flex flex-col items-center gap-3 py-8 text-center">
        <Spinner />
        <strong>Busca em andamento</strong>
        <p className="m-0 text-sm text-muted-foreground">
          Você pode fechar esta janela; o resultado fica salvo aqui.
        </p>
      </div>
    );
  if (search.status === 'FAILED')
    return (
      <Banner
        tone="danger"
        action={
          <Button
            variant="outline"
            disabled={!canCreate || !canRetrySearch(search)}
            loading={retry.isPending}
            onClick={() => retry.mutate(search.id)}
          >
            Tentar novamente
          </Button>
        }
      >
        {search.errorMessage ?? 'Não foi possível concluir a busca.'}
      </Banner>
    );
  if (search.status === 'NOT_FOUND')
    return <EmptyState illustration="search" title="Nenhum processo encontrado" />;

  const importable = search.importableCount ?? results.filter((result) => !result.importedMatterId).length;
  const importedNow = new Set(
    results.filter((result) => result.importedMatterId).map((result) => result.resultIndex),
  );
  const isPicked = (result: SearchResultItem) =>
    !result.importedMatterId &&
    (pick.all ? !pick.ids.has(result.resultIndex) : pick.ids.has(result.resultIndex));
  const pickedCount = pick.all
    ? Math.max(0, importable - pick.ids.size)
    : [...pick.ids].filter((index) => !importedNow.has(index)).length;
  const onPickChange = (keys: string[]) => {
    const chosen = new Set(keys.map(Number));
    setPick((current) => {
      const ids = new Set(current.ids);
      for (const result of results) {
        if (result.importedMatterId) continue;
        const on = chosen.has(result.resultIndex);
        if (current.all ? !on : on) ids.add(result.resultIndex);
        else ids.delete(result.resultIndex);
      }
      return { all: current.all, ids };
    });
  };
  const runImportBatch = async () => {
    if (!pickedCount) return;
    const confirmed = await confirm({
      title: `Importar ${plural(pickedCount, 'processo', 'processos')}?`,
      message: `O cadastro é feito em segundo plano, com os andamentos disponíveis. ${monitor ? 'Sem vaga no plano, o processo entra sem monitoramento.' : 'Eles não serão monitorados.'}`,
      confirmLabel: 'Importar processos',
    });
    if (!confirmed) return;
    importBatch.mutate(
      pick.all
        ? { ...monitoring, all: true, resultIndexes: [], exclude: [...pick.ids] }
        : {
            ...monitoring,
            all: false,
            resultIndexes: [...pick.ids].filter((index) => !importedNow.has(index)),
            exclude: [],
          },
    );
  };
  const canImport = canCreate && importable > 0;
  // Importação individual e em lote disputam os mesmos resultados: uma de cada vez.
  const importBusy = !!importJob.running || importBatch.isPending || importOne.isPending;
  return (
    <>
      <TableCount>
        {plural(search.resultCount, 'processo encontrado', 'processos encontrados')}
        {importable < search.resultCount ? ` · ${importable} a importar` : ''}
      </TableCount>
      {canImport && (
        <>
          <Checkbox
            label="Monitorar os processos importados (usa uma vaga por CNJ distinto)"
            checked={monitor}
            onCheckedChange={(value) => setMonitor(value === true)}
          />
          {monitor && (
            <p className="m-0 text-sm text-muted-foreground">
              Sem vaga no plano, o processo entra sem monitoramento. Quando houver vaga, ative-o no processo.
            </p>
          )}
        </>
      )}
      <BulkBar
        count={pickedCount}
        onClear={() => setPick(NO_PICK)}
        total={importable}
        onSelectAll={canCreate ? () => setPick({ all: true, ids: new Set() }) : undefined}
        disabled={importBusy}
        actions={[
          {
            label: 'Importar selecionados',
            icon: <Icon name="download" />,
            disabled: !canCreate,
            onClick: () => void runImportBatch(),
          },
        ]}
      >
        {pick.all && pick.ids.size === 0 && (
          <span className="text-muted-foreground">
            Todos os {importable} processos a importar estão selecionados, inclusive os das outras páginas.
          </span>
        )}
      </BulkBar>
      <Table<SearchResultItem>
        caption="Processos encontrados"
        rows={results}
        rowKey={(result) => String(result.resultIndex)}
        getRowLabel={(result) => result.cnjFormatted}
        selectable={canImport}
        isRowSelectable={(result) => !result.importedMatterId}
        selected={results.filter(isPicked).map((result) => String(result.resultIndex))}
        onSelectedChange={onPickChange}
        contextMenu={
          canImport
            ? (result) =>
                importBusy
                  ? []
                  : [
                      {
                        label: 'Importar processo',
                        icon: <Icon name="download" />,
                        onClick: () => importOne.mutate(result.resultIndex),
                      },
                    ]
            : undefined
        }
        columns={[
          {
            key: 'title',
            header: 'Processo',
            render: (result) => (
              <>
                <strong>{formatNameCase(result.title)}</strong>
                {result.provenance && (
                  <div className="text-xs text-muted-foreground">
                    Fonte: {sourceLabel(result.provenance.source)}
                    {result.provenance.system ? ` · ${result.provenance.system}` : ''}
                    {!result.provenance.complete && ' · dados parciais'}
                    {result.lastMovementAt
                      ? ` · último andamento em ${date(result.lastMovementAt)}`
                      : result.lastPublicationAt &&
                        ` · última publicação em ${date(result.lastPublicationAt)}`}
                  </div>
                )}
                {result.stale && (
                  <div className="text-xs text-muted-foreground">
                    Sem andamento nem publicação há mais de dois anos: fica fora da importação automática.
                  </div>
                )}
              </>
            ),
          },
          {
            key: 'cnj',
            header: 'Número CNJ',
            width: COLUMN_WIDTH.code,
            render: (result) => <span className="lg:whitespace-nowrap">{result.cnjFormatted}</span>,
          },
          {
            key: 'action',
            header: 'Classe / Assunto',
            render: (result) => formatNameCase(result.actionType) || '—',
          },
          {
            key: 'court',
            header: 'Juízo',
            render: (result) =>
              [result.courtBranch, result.courtForum].filter(Boolean).map(formatNameCase).join(' · ') || '—',
          },
          {
            key: 'date',
            header: 'Distribuição',
            width: COLUMN_WIDTH.date,
            render: (result) => (
              <span className="whitespace-nowrap">
                {result.distributedAt ? date(result.distributedAt) : '—'}
              </span>
            ),
          },
        ]}
        actions={(result) =>
          openMatter(result, 'Ver processo importado') ?? (
            <Button
              size="sm"
              disabled={!canCreate || importBusy}
              aria-label={`Importar processo ${result.cnjFormatted}`}
              loading={importOne.isPending && importOne.variables === result.resultIndex}
              onClick={() => importOne.mutate(result.resultIndex)}
            >
              Importar processo
            </Button>
          )
        }
      />
      {pagination}
    </>
  );
}
