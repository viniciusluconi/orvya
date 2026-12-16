import { useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useSavedViews, type SavedView, type ViewModule, type ViewParams } from './api';

/** Abas padrão: não ficam gravadas; os parâmetros vêm da própria lista. */
export interface DefaultView {
  id: 'all' | 'mine' | 'unassigned';
  label: string;
  params: ViewParams;
}

/** Parâmetro da URL com a aba aberta. */
export const VIEW_PARAM = 'view';
/** Parâmetro da URL com as colunas escondidas (chaves separadas por vírgula). */
export const COLS_PARAM = 'cols';

/** Valor comparável: objetos JSON com as chaves em ordem (a mesma visão gravada por outro caminho continua igual). */
function canon(value: string): string {
  if (!value.startsWith('{')) return value;
  try {
    const sort = (v: unknown): unknown =>
      Array.isArray(v)
        ? v.map(sort)
        : v && typeof v === 'object'
          ? Object.fromEntries(
              Object.entries(v as Record<string, unknown>)
                .filter(([, x]) => x !== null && x !== undefined)
                .sort(([a], [b]) => a.localeCompare(b))
                .map(([k, x]) => [k, sort(x)]),
            )
          : v;
    return JSON.stringify(sort(JSON.parse(value)));
  } catch {
    return value;
  }
}

export function sameParams(a: ViewParams, b: ViewParams): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    if (canon(a[key] ?? '') !== canon(b[key] ?? '')) return false;
  }
  return true;
}

/**
 * Liga as abas de visões à URL da lista. `keys` são os parâmetros que pertencem à lista (filtros, busca, colunas e
 * ordenação): a visão guarda e restaura só esses; os demais (como `activity`, o painel aberto) ficam como estão.
 */
export function useListViews({
  module,
  keys,
  defaults,
  pageKey,
}: {
  module: ViewModule;
  keys: string[];
  defaults: DefaultView[];
  pageKey?: string;
}) {
  const [sp, setSp] = useSearchParams();
  const saved = useSavedViews(module);
  // Resposta inesperada (servidor anterior à visão salva) vale como nenhuma visão: a lista continua funcionando.
  const views = Array.isArray(saved.data) ? saved.data : [];
  const all = [...keys, COLS_PARAM];
  const current = useMemo(() => {
    const out: ViewParams = {};
    for (const key of all) {
      const value = sp.get(key);
      if (value) out[key] = value;
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sp, all.join()]);
  const activeId = sp.get(VIEW_PARAM) || 'all';
  const activeSaved = views.find((view) => view.id === activeId) ?? null;
  const activeDefault = defaults.find((view) => view.id === activeId) ?? (activeSaved ? null : defaults[0]);
  const activeParams = activeSaved?.config.params ?? activeDefault?.params ?? {};
  // Com a visão salva ainda carregando, não acusa alteração.
  const dirty = !(activeId !== 'all' && !activeSaved && !activeDefault) && !sameParams(current, activeParams);

  const open = (id: string, params: ViewParams) =>
    setSp(
      (previous) => {
        const next = new URLSearchParams(previous);
        for (const key of all) next.delete(key);
        if (pageKey) next.delete(pageKey);
        next.delete(VIEW_PARAM);
        for (const [key, value] of Object.entries(params)) if (value) next.set(key, value);
        if (id !== 'all') next.set(VIEW_PARAM, id);
        return next;
      },
      { replace: true },
    );

  return {
    views,
    loading: saved.isLoading,
    activeId: activeSaved ? activeSaved.id : (activeDefault?.id ?? 'all'),
    activeSaved: activeSaved as SavedView | null,
    current,
    dirty,
    open,
  };
}

/** Colunas escondidas pela visão (parâmetro `cols`). */
export function useHiddenColumns() {
  const [sp, setSp] = useSearchParams();
  const hidden = (sp.get(COLS_PARAM) ?? '').split(',').filter(Boolean);
  const setHidden = (next: string[]) =>
    setSp(
      (previous) => {
        const copy = new URLSearchParams(previous);
        if (next.length) copy.set(COLS_PARAM, next.join(','));
        else copy.delete(COLS_PARAM);
        return copy;
      },
      { replace: true },
    );
  return { hidden, setHidden };
}
