import { useSyncExternalStore } from 'react';

/**
 * Preferências da barra do Assistente no rodapé (17/12/2026): onde ela fica (esquerda, centro ou direita, escolhido
 * arrastando pela alça) e se está oculta ("Ocultar barra inferior"). Ficam no navegador e valem em todas as abas.
 */
export type PillDock = 'left' | 'center' | 'right';

const DOCK_KEY = 'orvya.captain.pill.dock';
const HIDDEN_KEY = 'orvya.captain.pill.hidden';

const listeners = new Set<() => void>();

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* navegação privada */
  }
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key === DOCK_KEY || e.key === HIDDEN_KEY) listener();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

export function usePillDock(): PillDock {
  const v = useSyncExternalStore(subscribe, () => read(DOCK_KEY));
  return v === 'left' || v === 'right' ? v : 'center';
}

export const setPillDock = (dock: PillDock) => write(DOCK_KEY, dock === 'center' ? null : dock);

export function usePillHidden(): boolean {
  return useSyncExternalStore(subscribe, () => read(HIDDEN_KEY) === '1');
}

export const setPillHidden = (hidden: boolean) => write(HIDDEN_KEY, hidden ? '1' : null);
