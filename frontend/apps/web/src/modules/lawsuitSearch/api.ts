import { plural } from '@/lib/format';
import { useRequestIntent } from '@/lib/useRequestIntent';
import { useEffect, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  LAWSUIT_MONITOR_PENDING_STATUSES,
  LAWSUIT_MONITOR_STATUS_LABEL,
  LAWSUIT_SEARCH_KIND,
  lawsuitSearchKindOf,
  lawsuitSearchResultsTab,
  type LawsuitMonitorCreateInput,
  type LawsuitMonitorStatus,
  type SearchCatalog,
  type SearchProvenance,
} from '@orvya/shared';
import { useToast, type BadgeTone, type ToastId } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';

/** Raiz das consultas do módulo: invalidar esta chave atualiza listas, detalhe e vagas. */
export const SEARCH_KEY = ['lawsuit-monitors'] as const;

export type ResultsTab = 'individual' | 'batch' | 'links';
export const RESULTS_TAB_GROUP: Record<ResultsTab, 'INDIVIDUAL' | 'BATCH' | 'LINKS'> = {
  individual: 'INDIVIDUAL',
  batch: 'BATCH',
  links: 'LINKS',
};

export interface SearchResultItem {
  resultIndex: number;
  provenance?: SearchProvenance;
  cnjNumber: string;
  cnjFormatted: string;
  title: string;
  actionType?: string;
  courtBranch?: string;
  courtForum?: string;
  distributedAt?: string;
  /** Último andamento (AAAA-MM-DD), informado pelo JUS.BR ou pelo tribunal. */
  lastMovementAt?: string | null;
  /** Publicação mais recente do processo no DJEN (AAAA-MM-DD). */
  lastPublicationAt?: string | null;
  /** Sem andamento nem publicação há mais de dois anos: aparece no resultado, mas fica fora da importação automática. */
  stale?: boolean;
  importError?: string;
  importedMatterId?: string | null;
  importedMatterTitle?: string | null;
}

/** Busca gravada (`LawsuitMonitor`) ou vínculo de monitoramento (`mode: 'LINK'`, id `monitoring:<id>`). */
export interface LawsuitSearch {
  id: string;
  mode: 'CNJ' | 'COURT_SELECTION' | 'OAB_BATCH' | 'MODALITY' | 'LINK';
  status: LawsuitMonitorStatus;
  pausedAt?: string | null;
  canManage?: boolean;
  canPause?: boolean;
  canResume?: boolean;
  monitoringStatus?: 'SUSPENDED' | 'PENDING' | 'QUEUED' | 'RUNNING' | 'FAILED' | 'LINKED';
  /** Vínculo: recursos e desdobramentos monitorados que a última leitura não encontrou nas consultas públicas. */
  instancesNotFound?: number;
  sourceLabel?: string;
  autoImport?: boolean;
  autoImportPending?: boolean;
  importedCount?: number;
  importFailedCount?: number;
  /** Processos que a importação automática ainda pode adicionar (sem erro e fora do acervo parado). */
  importWaitingCount?: number;
  canRetry?: boolean;
  lastSyncAt?: string | null;
  nextAttemptAt?: string | null;
  cnjNumber: string | null;
  cnjFormatted: string | null;
  oabNumber: string | null;
  oabUf: string | null;
  court: { id: string; code: string | null; name: string | null } | null;
  matterId: string | null;
  matterTitle: string | null;
  result: SearchResultItem[];
  resultCount: number;
  importableCount?: number;
  resultNextCursor?: string | null;
  errorMessage?: string | null;
  /**
   * Na busca por OAB concluída, o aviso que `errorMessage` traz: `SEARCH_PARTIAL` (a lista pode estar incompleta),
   * `SEARCH_WITHOUT_PARTIES` (processos fora da lista por falta das partes) ou `OAB_RERUN_FAILED` (a última releitura
   * semanal não terminou).
   */
  errorCode?: string | null;
  /** No detalhe: todos os números que ficaram fora da lista por falta das partes (`errorMessage` cita só os primeiros). */
  withoutParties?: string[];
  createdAt: string;
  finishedAt?: string | null;
}

export interface MonitoringCredits {
  limit: number;
  used: number;
  active: number;
  suspended: number;
  available: number;
  remaining: number;
  provider: string;
  sandbox?: boolean;
}

export const isLink = (search: LawsuitSearch) => search.mode === 'LINK';
export const isSuspended = (search: LawsuitSearch) => search.monitoringStatus === 'SUSPENDED';
export const isPaused = (search: LawsuitSearch) => search.status === 'PAUSED' || !!search.pausedAt;
export const canManageSearch = (search: LawsuitSearch) => !isLink(search) && search.canManage !== false;
/** Repetir segue a mesma regra das outras ações: no vínculo, quem edita o processo; na busca, quem a gerencia. */
export const canRetrySearch = (search: LawsuitSearch) =>
  isLink(search) ? search.canRetry !== false : canManageSearch(search);
export const canPauseSearch = (search: LawsuitSearch) =>
  canManageSearch(search) && !isPaused(search) && (search.canPause ?? isSearchPending(search));
export const canResumeSearch = (search: LawsuitSearch) => canManageSearch(search) && isPaused(search);

/** A busca (ou a coleta do vínculo, ou a importação automática) ainda está em execução no servidor. */
export const isSearchPending = (search: LawsuitSearch) =>
  !isSuspended(search) &&
  !isPaused(search) &&
  (!!search.autoImportPending ||
    LAWSUIT_MONITOR_PENDING_STATUSES.includes(search.status) ||
    search.monitoringStatus === 'PENDING');

export type SearchActivity = 'running' | 'found' | 'partial' | 'failed' | null;

/** Janela das buscas concluídas que colorem o ponto do Monitor de buscas, no cabeçalho. */
const ACTIVITY_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * Situação das buscas: em andamento (alguma busca na fila, em execução ou importando), ou, entre as concluídas nas
 * últimas 24 horas, encontradas, encontradas e com falhas ou só com falhas. Sincronizações de monitoramento (links) não
 * contam. Usa a mesma lista da tela de resultados. Colore o ponto do botão Monitor de buscas, no cabeçalho.
 */
export function searchActivity(items: LawsuitSearch[], now = Date.now()): SearchActivity {
  const searches = items.filter((s) => !isLink(s));
  if (searches.some(isSearchPending)) return 'running';
  const recent = searches.filter(
    (s) => now - new Date(s.finishedAt ?? s.createdAt).getTime() <= ACTIVITY_WINDOW_MS,
  );
  const found = recent.some((s) => s.status === 'FOUND' || s.status === 'LINKED');
  const failed = recent.some((s) => s.status === 'FAILED');
  return found && failed ? 'partial' : found ? 'found' : failed ? 'failed' : null;
}

export function useSearchActivity(enabled: boolean) {
  const q = useQuery({
    queryKey: [...SEARCH_KEY, 'activity'],
    queryFn: ({ signal }) =>
      api.get<{ items: LawsuitSearch[] }>('/lawsuit-monitors', { limit: 30 }, { signal }),
    enabled,
    refetchInterval: (query) => (query.state.data?.items.some(isSearchPending) ? 5000 : 60_000),
  });
  return q.data ? searchActivity(q.data.items) : null;
}

/** Nome da busca: o número, a inscrição ou o processo vinculado. */
export const searchTitle = (search: LawsuitSearch) =>
  search.cnjFormatted ??
  (search.oabNumber
    ? `OAB ${search.oabNumber}/${search.oabUf}`
    : (search.matterTitle ?? 'Busca de processos'));

export const searchKindLabel = (search: LawsuitSearch) => {
  const kind = lawsuitSearchKindOf(search.mode);
  return kind ? LAWSUIT_SEARCH_KIND[kind].label : 'Monitoramento';
};

const LINK_STATUS: Record<
  NonNullable<LawsuitSearch['monitoringStatus']>,
  { label: string; tone: BadgeTone }
> = {
  SUSPENDED: { label: 'Suspenso pela cota', tone: 'warning' },
  PENDING: { label: 'Aguardando primeira coleta', tone: 'warning' },
  QUEUED: { label: 'Sincronização agendada', tone: 'warning' },
  RUNNING: { label: 'Sincronizando', tone: 'warning' },
  FAILED: { label: 'Falha na sincronização', tone: 'danger' },
  LINKED: { label: 'Monitorando', tone: 'success' },
};

/** Situação apresentada nas listas e no detalhe: uma regra para buscas, importação automática e vínculos. */
export function searchStatus(search: LawsuitSearch): { label: string; tone: BadgeTone } {
  if (isLink(search)) return LINK_STATUS[search.monitoringStatus ?? 'PENDING'];
  if (isPaused(search)) return { label: 'Pausada', tone: 'warning' };
  if (search.autoImport && search.status === 'LINKED')
    return { label: 'Adicionados ao escritório', tone: 'success' };
  const label = LAWSUIT_MONITOR_STATUS_LABEL[search.status] ?? search.status;
  if (search.status === 'FAILED') return { label, tone: 'danger' };
  if (isSearchPending(search)) return { label, tone: 'warning' };
  return {
    label,
    tone: search.status === 'LINKED' ? 'success' : search.status === 'FOUND' ? 'info' : 'neutral',
  };
}

/** Resumo dos resultados para a coluna da lista. */
export function searchResultSummary(search: LawsuitSearch) {
  if (isLink(search)) return `${plural(search.resultCount, 'vínculo', 'vínculos')}`;
  if (search.autoImport)
    return `${plural(search.importedCount ?? 0, 'adicionado', 'adicionados')} · ${plural(search.resultCount, 'encontrado', 'encontrados')}`;
  if (isSearchPending(search)) return '—';
  const imported = search.resultCount - (search.importableCount ?? search.resultCount);
  return `${plural(search.resultCount, 'processo', 'processos')}${imported > 0 ? ` · ${plural(imported, 'importado', 'importados')}` : ''}`;
}

export const useMonitorCredits = () =>
  useQuery({
    queryKey: [...SEARCH_KEY, 'credits'],
    queryFn: ({ signal }) => api.get<MonitoringCredits>('/lawsuit-monitors/quota', undefined, { signal }),
    refetchInterval: 30_000,
  });

/** Catálogo da API Buscas com a disponibilidade de agora (o servidor guarda por 60 s). */
export const useSearchCatalog = () =>
  useQuery({
    queryKey: [...SEARCH_KEY, 'catalog'],
    queryFn: ({ signal }) => api.get<SearchCatalog>('/lawsuit-monitors/catalog', undefined, { signal }),
    staleTime: 60_000,
  });

/** Repete a busca com falha ou reagenda a coleta do vínculo; o desfecho chega pela atualização da lista. */
export function useRetrySearch() {
  const toast = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post(`/lawsuit-monitors/${id}/retry`),
    onMutate: (id) =>
      toast.loading(id.startsWith('monitoring:') ? 'Reagendando sincronização…' : 'Reiniciando a busca…'),
    onSuccess: (_result, id, toastId) => {
      toast.info(
        id.startsWith('monitoring:')
          ? 'Sincronização agendada. O monitoramento continua em segundo plano.'
          : 'Busca reiniciada. Avisaremos quando o resultado estiver pronto.',
        { id: toastId },
      );
      void qc.invalidateQueries({ queryKey: SEARCH_KEY });
    },
    onError: (error, _id, toastId) => toast.error(errorMessage(error), { id: toastId }),
  });
}

/**
 * Inicia a busca. A busca segue no servidor: a pessoa só é levada aos resultados se ainda estiver no
 * formulário quando a resposta chegar. `onError` recebe o aviso da operação (erros nos campos ou geral).
 */
export function useCreateSearch(
  onError: (error: unknown, toastId?: ToastId) => void,
  onAccepted?: () => void,
) {
  const navigate = useNavigate();
  const location = useLocation();
  const toast = useToast();
  const qc = useQueryClient();
  const intent = useRequestIntent();
  const here = useRef(location.key);
  here.current = location.key;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return useMutation({
    mutationFn: (body: LawsuitMonitorCreateInput) => {
      // A URL muda antes de a nova rota montar: só a chave do React Router chegaria tarde demais.
      const origin = { key: here.current, href: window.location.href };
      return api
        .post<{ items: { id: string; mode: string }[] }>('/lawsuit-monitors', body, undefined, {
          headers: intent.headers(body),
        })
        .then((result) => ({ result, origin }));
    },
    onMutate: () => toast.loading('Iniciando a busca de processos…'),
    onSuccess: ({ result, origin }, body, id) => {
      intent.commit();
      onAccepted?.();
      toast.success(
        `${plural(result.items.length, 'busca iniciada', 'buscas iniciadas')}. Acompanhe no Monitor de buscas.`,
        { id },
      );
      void qc.invalidateQueries({ queryKey: SEARCH_KEY });
      if (mounted.current && origin.key === here.current && origin.href === window.location.href)
        navigate(
          `/app/lawsuit-search/results?tab=${lawsuitSearchResultsTab(result.items[0]?.mode ?? body.mode)}`,
        );
    },
    onError: (error, _body, id) => onError(error, id),
  });
}
