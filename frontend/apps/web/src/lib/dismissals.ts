import { useCallback, useSyncExternalStore } from 'react';

const listeners = new Set<() => void>();
/** Sem armazenamento, o fechamento vale até recarregar a página. */
const unsaved = new Set<string>();

function isDismissed(key: string) {
  try {
    if (localStorage.getItem(key) === '1') return true;
  } catch {
    /* Consulta a memória abaixo. */
  }
  return unsaved.has(key);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

/** Lembra neste navegador que um banner foi fechado, inclusive entre abas abertas. */
export function useDismissal(key: string | null) {
  const dismissed = useSyncExternalStore(subscribe, () => key !== null && isDismissed(key));
  const dismiss = useCallback(() => {
    if (key === null) return;
    try {
      localStorage.setItem(key, '1');
    } catch {
      unsaved.add(key);
    }
    listeners.forEach((listener) => listener());
  }, [key]);
  return [dismissed, dismiss] as const;
}
