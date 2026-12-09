import { useCallback, useSyncExternalStore } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useToast } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { useMe, usePerms, useRefreshMe } from '@/lib/auth';

/**
 * Boas-vindas pela OAB: o lembrete do fim do menu (`WelcomeOabReminder`) abre o modal do `WelcomeOabHost`, que fica no
 * `AppShell` (o menu do celular fecha ao abrir, e o modal não pode sumir com ele). Nada abre sozinho na tela.
 */
const listeners = new Set<() => void>();
let modalOpen = false;
const emit = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export function openWelcomeOab() {
  modalOpen = true;
  emit();
}
export function closeWelcomeOab() {
  modalOpen = false;
  emit();
}
export function useWelcomeOabModalOpen() {
  return useSyncExternalStore(subscribe, () => modalOpen);
}

/** Quem pode informar a OAB: fora de impersonação, num escritório que edita, com cadastro e a busca automática ligada. */
export function useWelcomeOabAllowed() {
  const me = useMe();
  const perms = usePerms();
  return (
    !me.impersonation &&
    !!me.tenant &&
    !me.tenant.readOnly &&
    perms.can('records.create') &&
    perms.feature('lawsuitSearch')
  );
}

/** "Lembrar depois" esconde o lembrete por uma semana, neste navegador. */
const LATER_MS = 7 * 24 * 60 * 60 * 1000;
const laterKey = (userId: string) => `orvya.welcome-oab.later.${userId}`;

function laterUntil(key: string): number {
  try {
    return Number(localStorage.getItem(key)) || 0;
  } catch {
    return 0;
  }
}

function subscribeStorage(listener: () => void) {
  const off = subscribe(listener);
  window.addEventListener('storage', listener);
  return () => {
    off();
    window.removeEventListener('storage', listener);
  };
}

export function useWelcomeOabLater(userId: string) {
  const key = laterKey(userId);
  const until = useSyncExternalStore(subscribeStorage, () => laterUntil(key));
  const remindLater = useCallback(() => {
    try {
      localStorage.setItem(key, String(Date.now() + LATER_MS));
    } catch {
      /* Sem armazenamento, vale até recarregar. */
    }
    emit();
  }, [key]);
  return [until > Date.now(), remindLater] as const;
}

/** "Não tenho OAB": o servidor encerra as boas-vindas e o lembrete não volta em nenhum aparelho. */
export function useDeclineWelcomeOab() {
  const refresh = useRefreshMe();
  const toast = useToast();
  return useMutation({
    mutationFn: () => api.del('/lawsuit-monitors/welcome-oab'),
    onSuccess: async () => {
      closeWelcomeOab();
      toast.success('Tudo bem! Quando quiser, busque seus processos em Buscar processos.');
      await refresh();
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
}
