import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { findByChannel } from '@/features/contatos/find';
import { matchText } from '@/features/contatos/labels';
import { api } from '@/lib/api';
import { canSearch } from './rules';
import type { SearchResult, SearchType } from './types';

async function search(term: string, type: SearchType | 'all', signal: AbortSignal): Promise<SearchResult[]> {
  const [results, contacts] = await Promise.all([
    api.get<SearchResult[]>('/search', { q: term, type }, { signal }),
    // Complemento: sem ele, a pesquisa segue com o que o servidor achou.
    type === 'all' || type === 'contact' ? findByChannel(term, signal).catch(() => []) : [],
  ]);
  const known = new Set(results.map(({ id }) => id));
  return [
    ...results,
    ...contacts
      .filter(({ id }) => !known.has(id))
      .map(({ id, name, matches }) => ({
        id,
        title: name,
        type: 'contact' as const,
        subtitle: `Tem ${matchText(matches)}`,
        link: `/app/contacts/${id}/data`,
      })),
  ];
}

export function useSearch(term: string, type: SearchType | 'all') {
  return useQuery({
    queryKey: ['search', term, type],
    queryFn: ({ signal }) => search(term, type, signal),
    enabled: canSearch(term),
    // Enquanto a pessoa digita, os resultados anteriores ficam na tela, apagados.
    placeholderData: keepPreviousData,
  });
}

const RECENT = ['search-recent'];
const RECENT_LIMIT = 8;

/**
 * Pesquisas recentes, só na memória: o que se procura é dado de cliente. Ficam com as consultas da sessão, que somem ao sair
 * da conta, ao trocar de escritório e ao fechar o app.
 */
export function useRecentSearches() {
  const client = useQueryClient();
  const { data: terms } = useQuery<string[]>({
    queryKey: RECENT,
    queryFn: () => client.getQueryData<string[]>(RECENT) ?? [],
    initialData: [],
    staleTime: Infinity,
    gcTime: Infinity,
  });
  const change = (update: (current: string[]) => string[]) =>
    client.setQueryData<string[]>(RECENT, (current = []) => update(current).slice(0, RECENT_LIMIT));
  return {
    terms,
    add: (term: string) => change((current) => [term, ...current.filter((other) => other !== term)]),
    remove: (term: string) => change((current) => current.filter((other) => other !== term)),
    clear: () => change(() => []),
  };
}
