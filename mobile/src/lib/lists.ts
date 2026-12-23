import {
  keepPreviousData,
  useInfiniteQuery,
  type InfiniteData,
  type QueryKey,
  type UseInfiniteQueryResult,
  type UseQueryResult,
} from '@tanstack/react-query';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

/** Página das listas da API. `nextCursor` volta como veio, em `cursor`; `null` é o fim. */
export interface CursorPage<T> {
  items: T[];
  nextCursor: string | null;
  total?: number;
}

export interface CursorList<T, P extends CursorPage<T> = CursorPage<T>> {
  items: T[];
  total: number | undefined;
  /** Primeira página, com os campos extras de cada lista (contagens, permissões). */
  first: P | undefined;
  query: UseInfiniteQueryResult<InfiniteData<P>>;
  /** Pede a próxima página; pode ser chamado à vontade no fim da rolagem. */
  loadMore: () => void;
}

/**
 * Lista que continua ao rolar. O cursor do servidor é uma posição: se um item sai no meio da leitura, os seguintes
 * andam, e um deles pode vir repetido; por isso os itens saem sem repetição.
 */
export function useCursorList<T extends { id: string }, P extends CursorPage<T> = CursorPage<T>>({
  queryKey,
  fetchPage,
  enabled,
  keepPrevious = true,
}: {
  queryKey: QueryKey;
  fetchPage: (cursor: string | undefined, signal: AbortSignal) => Promise<P>;
  enabled?: boolean;
  /** Ao mudar um filtro, mantém a lista anterior na tela até a nova chegar. */
  keepPrevious?: boolean;
}): CursorList<T, P> {
  const query = useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam, signal }) => fetchPage(pageParam, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: keepPrevious ? keepPreviousData : undefined,
    enabled,
  });
  const pages = query.data?.pages;
  const items = useMemo(() => {
    const seen = new Set<string>();
    return (pages ?? []).flatMap((page) =>
      page.items.filter((item) => !seen.has(item.id) && !!seen.add(item.id)),
    );
  }, [pages]);
  const { hasNextPage, isFetching, isFetchingNextPage, isFetchNextPageError, fetchNextPage } = query;
  const canLoadMore = hasNextPage && !isFetchNextPageError;
  // Pedir uma página durante uma atualização a cancelaria, e o cursor antigo pularia os itens que saíram da lista: o
  // pedido espera a atualização terminar.
  const waiting = useRef(false);
  const loadMore = useCallback(() => {
    if (!canLoadMore || isFetchingNextPage) return;
    if (isFetching) waiting.current = true;
    else void fetchNextPage();
  }, [canLoadMore, isFetching, isFetchingNextPage, fetchNextPage]);
  useEffect(() => {
    if (isFetching || !waiting.current) return;
    waiting.current = false;
    if (canLoadMore) void fetchNextPage();
  }, [canLoadMore, isFetching, fetchNextPage]);
  return { items, total: pages?.[0]?.total, first: pages?.[0], query, loadMore };
}

/** Puxar para atualizar: gira só enquanto a pessoa pediu, não nas atualizações de fundo. */
export function useRefresh(refresh: () => Promise<unknown>) {
  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = useCallback(() => {
    setRefreshing(true);
    void refresh().finally(() => setRefreshing(false));
  }, [refresh]);
  return { refreshing, onRefresh };
}

/** Quando a tela volta a aparecer, busca de novo o que tem mais de um minuto. */
export function useRefetchOnFocus({
  dataUpdatedAt,
  refetch,
}: Pick<UseQueryResult, 'dataUpdatedAt' | 'refetch'>) {
  useFocusEffect(
    useCallback(() => {
      if (dataUpdatedAt && Date.now() - dataUpdatedAt > 60_000) void refetch();
    }, [dataUpdatedAt, refetch]),
  );
}
