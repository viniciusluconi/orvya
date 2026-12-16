import { useSearchParams } from 'react-router-dom';

/**
 * Filtros da lista na URL, como os de processos: a página pode ser recarregada, compartilhada e guardada numa visão.
 * `set` grava várias chaves de uma vez (valor vazio apaga) e volta à primeira página.
 */
export function useUrlFilters(pageKey?: string) {
  const [sp, setSp] = useSearchParams();
  const get = (key: string) => sp.get(key) ?? '';
  const set = (patch: Record<string, string | null | undefined>) =>
    setSp(
      (previous) => {
        const next = new URLSearchParams(previous);
        if (pageKey) next.delete(pageKey);
        for (const [key, value] of Object.entries(patch)) {
          if (value) next.set(key, value);
          else next.delete(key);
        }
        return next;
      },
      { replace: true },
    );
  return { get, set };
}
