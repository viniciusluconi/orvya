import {
  keepPreviousData,
  useQuery,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
} from '@tanstack/react-query';
import { useIsFocused } from 'expo-router';
import { useAssistant } from '@/features/assistente/status';
import { api } from '@/lib/api';
import type { ListContext } from './rules';
import type {
  ListAnalysis,
  PublicationAnalysis,
  PublicationCounts,
  PublicationDetail,
  PublicationKind,
  PublicationNeighbors,
  PublicationSearches,
  PublicationsPage,
  PublicationSuggestion,
} from './types';

export const LISTS = ['publications', 'list'] as const;
export const detailKey = (id: string) => ['publications', 'detail', id] as const;

/** Quantas há em cada situação, por aba. A pesquisa e o período não entram. */
export function useCounts(
  kind: PublicationKind,
  options: { enabled?: boolean; refetchInterval?: number } = {},
) {
  return useQuery({
    queryKey: ['publications', 'counts', kind],
    queryFn: ({ signal }) => api.get<PublicationCounts>('/publications/counts', { kind }, { signal }),
    ...options,
  });
}

/** Selo da aba: quantas esperam tratamento, como no menu do web. `enabled`: a pessoa vê a área; sem isso, nada é pedido. */
export function useReceivedBadge(enabled: boolean): string | undefined {
  const received = useCounts('ALL', { enabled, refetchInterval: 300_000 }).data?.RECEIVED ?? 0;
  return received > 99 ? '99+' : received ? String(received) : undefined;
}

/** Item já baixado por alguma lista: abre a publicação na hora, enquanto o resto chega. */
function fromLists(client: QueryClient, id: string): PublicationDetail | undefined {
  for (const [, data] of client.getQueriesData<InfiniteData<PublicationsPage>>({ queryKey: LISTS }))
    for (const page of data?.pages ?? []) {
      const item = page.items.find((publication) => publication.id === id);
      if (item) return { ...item, search: null, activities: [] };
    }
  return undefined;
}

export function usePublication(id: string) {
  const client = useQueryClient();
  return useQuery<PublicationDetail>({
    queryKey: detailKey(id),
    queryFn: ({ signal }) => api.get<PublicationDetail>(`/publications/${id}`, undefined, { signal }),
    placeholderData: () => fromLists(client, id),
  });
}

export function useNeighbors(id: string, { status, kind, q, period }: ListContext) {
  return useQuery({
    queryKey: ['publications', 'neighbors', id, status, kind, q, period],
    queryFn: ({ signal }) =>
      api.get<PublicationNeighbors>(`/publications/${id}/neighbors`, { status, kind, q, period }, { signal }),
    retry: false,
  });
}

/** Prazos e audiências que o servidor leu no texto. Só para as recebidas; o resultado não muda. */
export function useSuggestions(id: string, enabled: boolean) {
  return useQuery({
    queryKey: ['publications', 'suggestions', id],
    queryFn: async ({ signal }) => {
      type Answer = { suggestions: PublicationSuggestion[] };
      return (await api.get<Answer>(`/publications/${id}/suggestions`, undefined, { signal })).suggestions;
    },
    enabled,
    retry: false,
    staleTime: Infinity,
  });
}

export const SEARCHES = ['publications', 'searches'] as const;

/** Nomes acompanhados nos diários oficiais. */
export function useSearches() {
  return useQuery({
    queryKey: SEARCHES,
    queryFn: ({ signal }) => api.get<PublicationSearches>('/publication-searches', undefined, { signal }),
  });
}

export const analysisKey = (id: string) => ['captain', 'publication', id] as const;

/** Leitura do Assistente já guardada para a publicação; `null` quando ainda não há. Consultar não gasta nada. */
export function useAnalysis(id: string, enabled: boolean) {
  return useQuery({
    queryKey: analysisKey(id),
    queryFn: async ({ signal }) => {
      type Answer = { triage: PublicationAnalysis | null };
      return (await api.get<Answer>(`/captain/publications/${id}/triage`, undefined, { signal })).triage;
    },
    enabled,
    retry: false,
    staleTime: Infinity,
    gcTime: 30 * 60_000,
  });
}

/** Por pedido: os identificadores vão no endereço, que tem tamanho limitado. */
const ANALYSES_PER_REQUEST = 30;
const NO_ANALYSES: Record<string, ListAnalysis> = {};

/** Leituras do Assistente das publicações da lista. As novas chegam alguns minutos depois da publicação. */
export function useListAnalyses(ids: string[]): Record<string, ListAnalysis> {
  const assistant = useAssistant();
  const focused = useIsFocused();
  const query = useQuery({
    queryKey: ['captain', 'publications', ids.join(',')],
    queryFn: async ({ signal }) => {
      const requests: Promise<{ items: Record<string, ListAnalysis> }>[] = [];
      for (let start = 0; start < ids.length; start += ANALYSES_PER_REQUEST)
        requests.push(
          api.get(
            '/captain/publications/triage',
            { ids: ids.slice(start, start + ANALYSES_PER_REQUEST).join(',') },
            { signal },
          ),
        );
      const pages = await Promise.all(requests);
      return Object.assign({}, ...pages.map((page) => page.items)) as Record<string, ListAnalysis>;
    },
    enabled: assistant.visible('publications') && ids.length > 0,
    retry: false,
    staleTime: 60_000,
    refetchInterval: focused ? 120_000 : false,
    // Quando a lista muda, as leituras já conhecidas continuam na tela até as novas chegarem.
    placeholderData: keepPreviousData,
  });
  return query.data ?? NO_ANALYSES;
}
