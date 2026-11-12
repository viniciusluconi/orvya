import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';

export type SortDir = 'asc' | 'desc';
/** Ordenação no formato da `Table` de `@orvya/ui` e da API (`sort=chave:dir`). */
export interface SortState { key: string; dir: SortDir }

/** Parâmetros de navegação que não são filtros: sobrevivem a "Limpar filtros". */
const NAVIGATION = ['tab', 'page', 'pageSize', 'sort', 'new', 'edit', 'view'];

export interface ListParams<F extends string> {
  /** Filtros aplicados, já sem vazios. */
  filters: Record<F, string>;
  page: number;
  pageSize: number;
  sort: SortState | null;
  hasFilters: boolean;
  /** Query enviada à API: filtros, página, tamanho e ordenação. */
  apiQuery: Record<string, string>;
  setFilter: (patch: Partial<Record<F, string | null>>) => void;
  setPage: (page: number) => void;
  setPageSize: (size: number) => void;
  setSort: (sort: SortState) => void;
  clear: () => void;
}

/**
 * Estado de uma listagem refletido na URL (link compartilhável, voltar do navegador): busca, filtros, página,
 * tamanho e ordenação. Mudar filtro ou ordenação volta à primeira página.
 */
export function useListParams<F extends string>(keys: readonly F[], options: { defaultSort?: SortState; pageSize?: number } = {}): ListParams<F> {
  const [params, setParams] = useSearchParams();
  const keyList = keys.join();
  const filters = useMemo(() => {
    const out = {} as Record<F, string>;
    for (const key of keyList.split(',') as F[]) out[key] = params.get(key) ?? '';
    return out;
  }, [params, keyList]);
  const page = Math.max(1, Number(params.get('page')) || 1);
  const pageSize = Number(params.get('pageSize')) || options.pageSize || 30;
  const sortParam = params.get('sort');
  const sort = useMemo<SortState | null>(() => {
    if (!sortParam) return options.defaultSort ?? null;
    const [key, dir] = sortParam.split(':');
    return { key, dir: dir === 'desc' ? 'desc' : 'asc' };
  }, [sortParam, options.defaultSort]);
  const update = useCallback((mutate: (query: URLSearchParams) => void) => {
    setParams((previous) => {
      const query = new URLSearchParams(previous);
      mutate(query);
      return query;
    }, { replace: true });
  }, [setParams]);
  const setFilter = useCallback((patch: Partial<Record<F, string | null>>) => update((query) => {
    for (const [key, value] of Object.entries(patch) as [string, string | null | undefined][]) {
      if (value === undefined || value === null || value === '') query.delete(key); else query.set(key, value);
    }
    query.delete('page');
  }), [update]);
  const setPage = useCallback((next: number) => update((query) => { if (next <= 1) query.delete('page'); else query.set('page', String(next)); }), [update]);
  const setPageSize = useCallback((size: number) => update((query) => { query.set('pageSize', String(size)); query.delete('page'); }), [update]);
  const setSort = useCallback((next: SortState) => update((query) => { query.set('sort', `${next.key}:${next.dir}`); query.delete('page'); }), [update]);
  const clear = useCallback(() => update((query) => {
    for (const key of [...query.keys()]) if (!NAVIGATION.includes(key)) query.delete(key);
    query.delete('page');
  }), [update]);
  const hasFilters = (keyList.split(',') as F[]).some((key) => !!filters[key]);
  const apiQuery = useMemo(() => {
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(filters) as [string, string][]) if (value) out[key] = value;
    out.page = String(page);
    out.pageSize = String(pageSize);
    if (sort) out.sort = `${sort.key}:${sort.dir}`;
    return out;
  }, [filters, page, pageSize, sort]);
  return { filters, page, pageSize, sort, hasFilters, apiQuery, setFilter, setPage, setPageSize, setSort, clear };
}
