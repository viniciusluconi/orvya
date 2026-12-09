import { useEffect, useId, useRef } from 'react';
import { useConfirm } from './Feedback';

type Draft = { dirty: boolean; pending: boolean; pendingSince?: number };
type Confirm = ReturnType<typeof useConfirm>;
const entries = new Map<string, { read: () => Draft; commit: () => void }>();
const listeners = new Set<() => void>();
let confirmation: Promise<boolean> | null = null;
/** Aviso quando a saída espera um salvamento recente: sem ele, o clique parece não ter efeito. */
let busyNotice: (() => void) | null = null;
const notify = () => listeners.forEach((listener) => listener());
export const draftRegistry = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  discardAll() {
    entries.forEach((entry) => entry.commit());
    notify();
  },
  setBusyNotice(show: (() => void) | null) {
    busyNotice = show;
    return () => {
      if (busyNotice === show) busyNotice = null;
    };
  },
  snapshot: () => [...entries.values()].some(({ read }) => read().dirty || read().pending),
  async requestExit(confirm: Confirm, scopedStates?: Draft[]) {
    const states = scopedStates ?? [...entries.values()].map(({ read }) => read());
    if (states.some((state) => state.pending && Date.now() - (state.pendingSince ?? Date.now()) < 15_000)) {
      busyNotice?.();
      return false;
    }
    const longRequest = states.some((state) => state.pending);
    if (!longRequest && !states.some((state) => state.dirty)) return true;
    if (!confirmation)
      confirmation = confirm({
        title: longRequest ? 'Sair durante a solicitação?' : 'Descartar alterações?',
        message: longRequest
          ? 'A solicitação continua no servidor. Fechar não a cancela; consulte o resultado antes de repetir a operação.'
          : 'Há alterações não salvas. Descartá-las encerra esta edição.',
        cancelLabel: 'Continuar editando',
        confirmLabel: 'Descartar alterações',
        danger: true,
      }).finally(() => {
        confirmation = null;
      });
    return confirmation;
  },
};

/** Independente de sessão/router. Registra somente estado em memória. */
export function useDraftGuard(dirty: boolean, pending = false) {
  const id = useId();
  const state = useRef<Draft>({ dirty, pending });
  const confirm = useConfirm();
  state.current = {
    dirty,
    pending,
    pendingSince: pending ? (state.current.pendingSince ?? Date.now()) : undefined,
  };
  useEffect(() => {
    entries.set(id, {
      read: () => state.current,
      commit: () => {
        state.current = { dirty: false, pending: false };
      },
    });
    notify();
    return () => {
      entries.delete(id);
      notify();
    };
  }, [id]);
  useEffect(notify, [dirty, pending]);
  const commit = () => {
    state.current = { dirty: false, pending: false };
    notify();
  };
  return {
    commit,
    async close(onClose: () => void) {
      if (await draftRegistry.requestExit(confirm, [state.current])) {
        commit();
        onClose();
      }
    },
  };
}
