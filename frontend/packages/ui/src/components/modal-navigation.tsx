import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FocusEvent,
  type ReactNode,
} from 'react';

// A intenção de abertura permanece no formulário; só o último painel fica ativo.
// Manter o conteúdo montado preserva rascunhos e diálogos declarados dentro dele.
type Entry = { id: symbol; parent?: symbol };
let entries: Entry[] = [];
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const snapshot = () => entries;
const notify = () => {
  for (const listener of listeners) listener();
};
const NavigationContext = createContext<{ id?: symbol; open: boolean; active: boolean; registered: boolean }>(
  { open: false, active: false, registered: false },
);

export function useModalNavigation({
  open: controlled,
  defaultOpen = false,
  onOpenChange,
}: {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [uncontrolled, setUncontrolled] = useState(defaultOpen);
  const open = controlled ?? uncontrolled;
  const id = useRef(Symbol('modal')).current;
  const parent = useContext(NavigationContext).id;
  const stack = useSyncExternalStore(subscribe, snapshot, snapshot);
  useLayoutEffect(() => {
    if (!open) return;
    // Efeitos dos filhos podem rodar primeiro na montagem inicial.
    const child = entries.findIndex((entry) => entry.parent === id);
    entries =
      child < 0
        ? [...entries, { id, parent }]
        : [...entries.slice(0, child), { id, parent }, ...entries.slice(child)];
    notify();
    return () => {
      entries = entries.filter((entry) => entry.id !== id);
      notify();
    };
  }, [open, id, parent]);
  const active = open && stack.at(-1)?.id === id;
  return {
    state: { id, open, active, registered: stack.some((entry) => entry.id === id) },
    onOpenChange(next: boolean) {
      if (!next && !active) return;
      if (controlled === undefined) setUncontrolled(next);
      onOpenChange?.(next);
    },
  };
}

export function ModalNavigationProvider({
  value,
  children,
}: {
  value: ReturnType<typeof useModalNavigation>['state'];
  children: ReactNode;
}) {
  return <NavigationContext.Provider value={value}>{children}</NavigationContext.Provider>;
}

export function useModalPresentation() {
  const state = useContext(NavigationContext);
  const element = useRef<HTMLElement | null>(null);
  const lastFocus = useRef<HTMLElement | null>(null);
  const wasActive = useRef(false);
  useLayoutEffect(() => {
    if (state.active && !wasActive.current && element.current) {
      const target = lastFocus.current?.isConnected ? lastFocus.current : element.current;
      target.focus({ preventScroll: true });
    }
    wasActive.current = state.active;
  }, [state.active]);
  return {
    ...state,
    contentProps: {
      forceMount: true as const,
      hidden: !state.active,
      inert: !state.active,
      style: !state.active ? { display: 'none' } : undefined,
      onFocusCapture(event: FocusEvent<HTMLElement>) {
        if (!event.currentTarget.contains(event.target)) return;
        element.current = event.currentTarget;
        lastFocus.current = event.target;
      },
    },
  };
}
