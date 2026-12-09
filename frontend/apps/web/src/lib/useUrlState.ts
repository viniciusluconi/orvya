import { useLocation, useSearchParams } from 'react-router-dom';

/** Última escrita ainda não renderizada: `previous` só muda quando a rota renderiza de novo. */
let pending: { locationKey: string; search: string; fresh: boolean } | null = null;

/** A escrita anterior ainda vale: mesma sequência síncrona, ou navegação já aplicada à URL e ainda não renderizada. */
const pendingFor = (locationKey: string) => {
  if (!pending || pending.locationKey !== locationKey) return null;
  // Navegação barrada (rascunho com "Continuar editando") não muda a URL: a mudança recusada não é reaplicada.
  const applied =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).toString() === pending.search;
  return pending.fresh || applied ? pending.search : null;
};

/** Estado de consulta compartilhável, sem gravar formulários ou dados privados no armazenamento. */
export function useUrlState<T extends string = string>(
  key: string,
  initial: string,
  valid?: (value: string) => value is T,
) {
  const [params, setParams] = useSearchParams();
  const { key: locationKey } = useLocation();
  const raw = params.get(key);
  const value = raw !== null && (!valid || valid(raw)) ? (raw as T) : (initial as T);
  const setValue = (next: T) =>
    setParams(
      (previous) => {
        // Trocar de aba e pesquisar em seguida: a segunda escrita parte da primeira, não da URL anterior.
        const copy = new URLSearchParams(pendingFor(locationKey) ?? previous);
        if (next === initial) copy.delete(key);
        else copy.set(key, next);
        for (const name of [...copy.keys()]) if (name.endsWith('.page')) copy.delete(name);
        const write = { locationKey, search: copy.toString(), fresh: true };
        pending = write;
        queueMicrotask(() => {
          write.fresh = false;
        });
        return copy;
      },
      { replace: true },
    );
  return [value, setValue] as const;
}
