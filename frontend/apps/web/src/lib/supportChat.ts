import { useEffect, useSyncExternalStore } from 'react';
import { chatwootChat, type ChatwootIdentity } from './chatwootChat';

// Chat do suporte dentro do app dos escritórios e do Super Admin: com `supportChat` no /auth/me, o app carrega o chat do
// Chatwoot (lib/chatwootChat.ts), com o botão flutuante, e identifica o usuário com o HMAC calculado pelo servidor.
// "Conversar com o suporte" (menu do perfil e página Suporte) também abre a janela.

let active: string | null = null;
let unread = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function onMessage(event: Event) {
  if (!chatwootChat.isUnread(event)) return;
  unread += 1;
  emit();
}

async function start(
  chat: ChatwootIdentity,
  user: { name: string; email: string },
  key: string,
  isCancelled: () => boolean,
) {
  if (active && active !== key) resetActive();
  await chatwootChat.load(chat);
  if (isCancelled()) return;
  chatwootChat.identify(chat, user);
  active = key;
  emit();
}

function resetActive() {
  chatwootChat.reset();
  active = null;
}

/** Liga o chat para o usuário da sessão (ou desliga, sem `chat`). */
export function useSupportChat(
  chat: ChatwootIdentity | null | undefined,
  user: { name: string; email: string } | undefined,
) {
  const key = chat ? `${chat.websiteToken}:${chat.identifier}` : null;
  useEffect(() => {
    if (!chat || !user) {
      if (active) {
        resetActive();
        emit();
      }
      return;
    }
    let cancelled = false;
    void start(chat, user, key!, () => cancelled).catch(() => undefined);
    window.addEventListener('chatwoot:on-message', onMessage);
    return () => {
      cancelled = true;
      window.removeEventListener('chatwoot:on-message', onMessage);
    };
    // A chave resume o websiteToken, o usuário e o HMAC.
  }, [key, user?.name, user?.email]);
  // Saiu do app (logout ou troca de conta): o próximo usuário do navegador não vê a conversa deste.
  useEffect(
    () => () => {
      if (!active) return;
      resetActive();
      unread = 0;
      emit();
    },
    [],
  );
}

export const supportChat = {
  available: () => active !== null,
  open: () => {
    unread = 0;
    emit();
    chatwootChat.open();
  },
};

/** O chat está pronto e quantas respostas chegaram com a janela fechada. */
export function useSupportChatState(): { available: boolean; unread: number } {
  const snapshot = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => `${active !== null ? 1 : 0}:${unread}`,
  );
  const [a, u] = snapshot.split(':');
  return { available: a === '1', unread: Number(u) };
}
