import { useEffect, useSyncExternalStore } from 'react';
import { libredeskChat, type LibredeskIdentity } from './libredeskChat';

// Chat do suporte dentro do app dos escritórios e do Super Admin: com `supportChat` no /auth/me, o app carrega o widget
// do Libredesk (lib/libredeskChat.ts, desde 10/12/2026; antes o Chatwoot), com o botão flutuante, e identifica o usuário
// com o JWT assinado pelo servidor, quando ele vem. "Conversar com o suporte" (menu do perfil e página Suporte) também
// abre a janela.

let active: string | null = null;
let unread = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** Respostas da equipe ainda não lidas, como o próprio widget conta (zera ao abrir a janela). */
function onUnread(count: number) {
  if (count === unread) return;
  unread = count;
  emit();
}

async function start(chat: LibredeskIdentity, key: string, isCancelled: () => boolean) {
  if (active === key) return;
  if (active) resetActive();
  const instance = await libredeskChat.load(chat, onUnread);
  if (isCancelled()) {
    // Só desfaz o carregamento: o reset (logout) é para quem sai do app ou troca de conta.
    libredeskChat.dispose(instance);
    return;
  }
  active = key;
  emit();
}

function resetActive() {
  libredeskChat.reset();
  active = null;
  unread = 0;
}

/** Liga o chat para o usuário da sessão (ou desliga, sem `chat`). */
export function useSupportChat(
  chat: LibredeskIdentity | null | undefined,
  user: { name: string; email: string } | undefined,
) {
  // O JWT muda a cada /auth/me (data de emissão): a chave usa o usuário, e não o token, para não recriar o widget.
  const key = chat && user ? `${chat.baseUrl}:${chat.inboxId}:${chat.userJwt ? user.email : ''}` : null;
  useEffect(() => {
    if (!chat || !user) {
      if (active) {
        resetActive();
        emit();
      }
      return;
    }
    let cancelled = false;
    void start(chat, key!, () => cancelled).catch(() => undefined);
    return () => {
      cancelled = true;
    };
    // A chave resume o endereço, a caixa e o usuário.
  }, [key]);
  // Saiu do app (logout ou troca de conta): o próximo usuário do navegador não vê a conversa deste.
  useEffect(
    () => () => {
      if (!active) return;
      resetActive();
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
    libredeskChat.open();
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
