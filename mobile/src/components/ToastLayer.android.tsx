import { useEffect, useId, useSyncExternalStore, type ReactNode } from 'react';

/**
 * No Android, uma folha é outra janela, acima de tudo o que a tela desenha. Com uma aberta, os avisos aparecem dentro da que
 * está na frente; sem nenhuma, na própria tela.
 */
let sheets: string[] = [];
let content: ReactNode = null;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const useTop = () => useSyncExternalStore(subscribe, () => sheets.at(-1));
const useContent = () => useSyncExternalStore(subscribe, () => content);

export function ToastLayer({ children }: { children: ReactNode }) {
  const top = useTop();
  useEffect(() => {
    content = children;
    changed();
  }, [children]);
  useEffect(
    () => () => {
      content = null;
      changed();
    },
    [],
  );
  return top === undefined ? children : null;
}

export function SheetToasts() {
  const id = useId();
  const top = useTop();
  const toasts = useContent();
  useEffect(() => {
    sheets = [...sheets, id];
    changed();
    return () => {
      sheets = sheets.filter((other) => other !== id);
      changed();
    };
  }, [id]);
  return top === id ? toasts : null;
}
