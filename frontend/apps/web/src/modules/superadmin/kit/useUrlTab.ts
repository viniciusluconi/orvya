import { useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';

/**
 * Aba ativa refletida em `?tab=` (links diretos e voltar do navegador), para as `Tabs` de `@orvya/ui`. A aba padrão não
 * aparece na URL; trocar de aba descarta a paginação e os filtros próprios da aba anterior (`resets`).
 */
export function useUrlTab<K extends string>(
  allowed: readonly K[],
  fallback: K = allowed[0],
  resets: readonly string[] = [],
) {
  const [params, setParams] = useSearchParams();
  const requested = params.get('tab') as K | null;
  const tab = requested && allowed.includes(requested) ? requested : fallback;
  const resetKey = resets.join();
  const setTab = useCallback(
    (next: K) => {
      setParams(
        (previous) => {
          const query = new URLSearchParams(previous);
          if (next === fallback) query.delete('tab');
          else query.set('tab', next);
          query.delete('page');
          for (const key of resetKey ? resetKey.split(',') : []) query.delete(key);
          return query;
        },
        { replace: true },
      );
    },
    [setParams, fallback, resetKey],
  );
  return [tab, setTab] as const;
}
