import { useEffect, useRef } from 'react';
import { useNavigationType, useSearchParams } from 'react-router-dom';
import { useQuery, type QueryKey } from '@tanstack/react-query';
import { DEFAULT_PAGE_SIZE } from '@orvya/ui';

/** Página das listas por cursor (`{ items, nextCursor, total }`), com campos extras de cada tela. */
export interface CursorPage<T> {
  items: T[];
  nextCursor?: string | null;
  total?: number;
}

/**
 * Cursor da API para um deslocamento: o mesmo `{ o }` em base64url de `core/pagination.ts`. Permite
 * abrir qualquer página sem percorrer as anteriores.
 */
export function offsetCursor(offset: number): string | undefined {
  if (offset <= 0) return undefined;
  return btoa(JSON.stringify({ o: offset }))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/** Página de uma rota que ainda responde a lista inteira (API anterior à paginação): fatia aqui, no mesmo formato. */
export function toCursorPage<T>(res: T[] | CursorPage<T>, offset: number, limit: number): CursorPage<T> {
  if (!Array.isArray(res)) return res;
  const end = offset + limit;
  return {
    items: res.slice(offset, end),
    total: res.length,
    nextCursor: end < res.length ? (offsetCursor(end) ?? null) : null,
  };
}

/**
 * Lista paginada (30, 60 ou 100 linhas, começando em 30). Filtros novos (outra `queryKey`) voltam à
 * primeira página. Durante a carga, somente linhas do resultado atual ficam disponíveis. Substitui a lista com
 * "Carregar mais", que acumulava páginas.
 */
export function usePagedQuery<P extends CursorPage<unknown>>({
  queryKey,
  queryFn,
  enabled,
  refetchInterval,
  paginationKey,
}: {
  queryKey: QueryKey;
  paginationKey?: string;
  /** `page` vai direto nos parâmetros (`limit`, `cursor`); `offset` serve às APIs por deslocamento. */
  queryFn: (
    page: { limit: number; cursor: string | undefined },
    signal: AbortSignal,
    offset: number,
  ) => Promise<P>;
  enabled?: boolean;
  refetchInterval?: number | false | ((data: P | undefined) => number | false);
}) {
  const [params, setParams] = useSearchParams();
  const navigationType = useNavigationType();
  const prefix = paginationKey ?? String(queryKey[0]);
  const parsedSize = Number(params.get(`${prefix}.size`));
  const pageSize = [30, 60, 100].includes(parsedSize) ? parsedSize : DEFAULT_PAGE_SIZE;
  const parsedPage = Number(params.get(`${prefix}.page`));
  const storedPage =
    Number.isSafeInteger(parsedPage) && parsedPage > 0 && parsedPage <= 1_000_000 ? parsedPage : 1;
  const scope = JSON.stringify(queryKey);
  const routeFilters = new URLSearchParams(params);
  for (const name of [...routeFilters.keys()])
    if (name.endsWith('.page') || name.endsWith('.size') || ['activity', 'entry', 'search'].includes(name))
      routeFilters.delete(name);
  const routeScope = routeFilters.toString();
  const lastScope = useRef({ query: scope, route: routeScope });
  const changed = lastScope.current.query !== scope;
  const restoring = navigationType === 'POP' && lastScope.current.route !== routeScope;
  const page = changed && !restoring ? 1 : storedPage;
  const update = (nextPage: number, size = pageSize) =>
    setParams(
      (previous) => {
        const copy = new URLSearchParams(previous);
        if (nextPage <= 1) copy.delete(`${prefix}.page`);
        else copy.set(`${prefix}.page`, String(nextPage));
        if (size === DEFAULT_PAGE_SIZE) copy.delete(`${prefix}.size`);
        else copy.set(`${prefix}.size`, String(size));
        return copy;
      },
      { replace: true },
    );
  const setPage = (next: number) => update(next);
  useEffect(() => {
    if (!changed) return;
    lastScope.current = { query: scope, route: routeScope };
    if (!restoring && storedPage !== 1) update(1);
  }, [scope, routeScope, changed, restoring, storedPage]);
  const query = useQuery({
    queryKey: [...queryKey, { page, pageSize }],
    queryFn: ({ signal }) =>
      queryFn(
        { limit: pageSize, cursor: offsetCursor((page - 1) * pageSize) },
        signal,
        (page - 1) * pageSize,
      ),
    enabled,
    refetchInterval:
      typeof refetchInterval === 'function'
        ? (q) => refetchInterval(q.state.data as P | undefined)
        : refetchInterval,
  });
  const data = query.data;
  // Página que ficou vazia (exclusões, filtro mais estreito em outra aba): volta para a última com itens.
  useEffect(() => {
    if (!data || query.isPlaceholderData || page === 1 || data.items.length) return;
    setPage(typeof data.total === 'number' ? Math.max(1, Math.ceil(data.total / pageSize)) : 1);
  }, [data, query.isPlaceholderData, page, pageSize]);
  return {
    query,
    data,
    rows: (data?.items ?? []) as P['items'],
    total: data?.total ?? 0,
    pagination: {
      page,
      pageSize,
      total: data?.total,
      hasMore: !!data?.nextCursor,
      onPage: setPage,
      onPageSize: (size: number) => {
        update(1, size);
      },
    },
  };
}
