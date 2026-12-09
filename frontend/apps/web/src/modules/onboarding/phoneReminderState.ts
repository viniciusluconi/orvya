import { useCallback, useSyncExternalStore } from 'react';
import { useMe } from '@/lib/auth';

/**
 * Celular opcional no cadastro (12/2026): quem entrou sem número vê o lembrete do fim do menu (`PhoneReminder`), que
 * abre o modal do `PhoneHost` (no `AppShell`, para o menu do celular poder fechar sem levar o modal com ele). Nada
 * abre sozinho na tela e nada trava o uso: salvar o celular faz o lembrete sumir pela verdade do servidor (`me`).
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

export function openPhoneReminder() {
  modalOpen = true;
  emit();
}
export function closePhoneReminder() {
  modalOpen = false;
  emit();
}
export function usePhoneReminderModalOpen() {
  return useSyncExternalStore(subscribe, () => modalOpen);
}

/** Quem vê o lembrete: fora de impersonação e sem celular na conta — inclusive quem entrou por convite. */
export function usePhoneReminderAllowed() {
  const me = useMe();
  return !me.impersonation && !me.user.phone;
}

/** "Dispensar" esconde o lembrete por 30 dias, neste navegador. */
const LATER_MS = 30 * 24 * 60 * 60 * 1000;
const laterKey = (userId: string) => `orvya.phone-reminder.later.${userId}`;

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

export function usePhoneReminderLater(userId: string) {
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
