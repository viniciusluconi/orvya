import { useEffect, useSyncExternalStore } from 'react';

// Chat do suporte dentro do app dos escritórios (Fase 2 das caixas de website): com `supportChat` no /auth/me, o app
// carrega o SDK do widget (/widget/sdk.js, o mesmo dos sites), com o botão flutuante da caixa (pedido do responsável em
// 04/12/2026; antes ficava escondido), e identifica o usuário com o HMAC calculado pelo servidor. "Conversar com o
// suporte" (menu do perfil e página Suporte) também abre a janela.

export interface SupportChat {
  websiteToken: string;
  identifier: string;
  identifierHash: string;
}

interface OrvyaGlobal {
  toggle: (state?: 'open' | 'close') => void;
  setUser: (identifier: string, user: Record<string, unknown>) => void;
  reset: () => void;
  hasLoaded?: boolean;
}

declare global {
  interface Window {
    $orvya?: OrvyaGlobal;
    orvyaSDK?: { run: (options: { websiteToken: string; baseUrl: string }) => void };
    orvyaSettings?: Record<string, unknown>;
  }
}

let loading: Promise<void> | null = null;
let active: string | null = null;
let unread = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function loadSdk(): Promise<void> {
  if (window.orvyaSDK) return Promise.resolve();
  loading ??= new Promise<void>((resolve, reject) => {
    const s = document.createElement('script');
    s.src = '/widget/sdk.js';
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      loading = null;
      reject(new Error('SDK do chat indisponível.'));
    };
    document.head.appendChild(s);
  });
  return loading;
}

function onMessage() {
  unread += 1;
  emit();
}

/** Liga o chat para o usuário da sessão (ou desliga, sem `chat`). */
export function useSupportChat(chat: SupportChat | null | undefined, user: { name: string; email: string } | undefined) {
  const key = chat ? `${chat.websiteToken}:${chat.identifier}` : null;
  useEffect(() => {
    if (!chat || !user) {
      if (active) {
        window.$orvya?.reset();
        active = null;
        emit();
      }
      return;
    }
    let cancelled = false;
    window.orvyaSettings = { ...(window.orvyaSettings ?? {}), hideMessageBubble: false, locale: 'pt-BR' };
    void loadSdk().then(() => {
      if (cancelled || !window.orvyaSDK) return;
      if (active && active !== key) window.$orvya?.reset();
      if (!window.$orvya) window.orvyaSDK.run({ websiteToken: chat.websiteToken, baseUrl: window.location.origin });
      window.$orvya?.setUser(chat.identifier, { name: user.name, email: user.email, identifierHash: chat.identifierHash });
      active = key;
      emit();
    }).catch(() => undefined);
    window.addEventListener('orvya:on-message', onMessage);
    return () => {
      cancelled = true;
      window.removeEventListener('orvya:on-message', onMessage);
    };
    // A chave resume o websiteToken, o usuário e o HMAC.
  }, [key, user?.name, user?.email]);
  // Saiu do app (logout ou troca de conta): o próximo usuário do navegador não vê a conversa deste.
  useEffect(() => () => {
    if (!active) return;
    window.$orvya?.reset();
    active = null;
    unread = 0;
    emit();
  }, []);
}

export const supportChat = {
  available: () => active !== null,
  open: () => {
    unread = 0;
    emit();
    window.$orvya?.toggle('open');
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
