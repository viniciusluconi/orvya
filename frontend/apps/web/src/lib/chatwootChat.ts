// Chat do suporte pelo Chatwoot (SUPPORT_CHATWOOT_* no servidor): carrega o SDK do endereço configurado e identifica o
// usuário com o HMAC calculado pelo servidor. Usado por lib/supportChat.ts.

interface ChatwootGlobal {
  isOpen: boolean;
  user?: unknown;
  toggle: (state?: 'open' | 'close') => void;
  toggleBubbleVisibility: (visibility: 'show' | 'hide') => void;
  setUser: (identifier: string, user: { name: string; email: string; identifier_hash: string }) => void;
  reset: () => void;
}

declare global {
  interface Window {
    $chatwoot?: ChatwootGlobal;
    chatwootSDK?: { run: (options: { websiteToken: string; baseUrl: string }) => void };
    chatwootSettings?: Record<string, unknown>;
  }
}

export interface ChatwootIdentity {
  baseUrl: string;
  websiteToken: string;
  identifier: string;
  identifierHash: string;
}

const MESSAGE_PREFIX = 'chatwoot-widget:';

let script: Promise<void> | null = null;
let frameReady: Promise<void> | null = null;

function loadScript(baseUrl: string): Promise<void> {
  script ??= new Promise<void>((resolve, reject) => {
    const s = document.createElement('script');
    s.src = `${baseUrl}/packs/js/sdk.js`;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      script = null;
      s.remove();
      reject(new Error('SDK do chat indisponível.'));
    };
    document.head.appendChild(s);
  });
  return script;
}

/**
 * O próximo carregamento da janela do chat. O SDK só avisa (`chatwoot:ready`) o primeiro; depois do `reset`, um `setUser`
 * feito antes de a janela recarregar se perderia.
 */
function nextFrameLoad(baseUrl: string): Promise<void> {
  const origin = new URL(baseUrl).origin;
  return new Promise((resolve) => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== origin || typeof event.data !== 'string' || !event.data.startsWith(MESSAGE_PREFIX))
        return;
      if (JSON.parse(event.data.slice(MESSAGE_PREFIX.length)).event !== 'loaded') return;
      window.removeEventListener('message', onMessage);
      // Depois do tratamento do próprio SDK para a mesma mensagem.
      setTimeout(resolve);
    };
    window.addEventListener('message', onMessage);
  });
}

let currentBaseUrl = '';

export const chatwootChat = {
  async load({ baseUrl, websiteToken }: ChatwootIdentity): Promise<void> {
    await loadScript(baseUrl);
    if (!window.$chatwoot) {
      currentBaseUrl = baseUrl;
      window.chatwootSettings = { locale: 'pt_BR', position: 'right' };
      frameReady = nextFrameLoad(baseUrl);
      window.chatwootSDK?.run({ websiteToken, baseUrl });
    }
    await frameReady;
  },
  identify({ identifier, identifierHash }: ChatwootIdentity, user: { name: string; email: string }) {
    window.$chatwoot?.setUser(identifier, {
      name: user.name,
      email: user.email,
      identifier_hash: identifierHash,
    });
    window.$chatwoot?.toggleBubbleVisibility('show');
  },
  /** Esquece o usuário e esconde o botão: a tela de login não mostra o chat de quem saiu. */
  reset() {
    const chat = window.$chatwoot;
    if (!chat) return;
    frameReady = nextFrameLoad(currentBaseUrl);
    // O SDK reenviaria estes dados à janela recarregada.
    chat.user = undefined;
    chat.reset();
    chat.toggleBubbleVisibility('hide');
  },
  open() {
    window.$chatwoot?.toggle('open');
  },
  /** Resposta da equipe ou do assistente com a janela fechada (o evento também traz as mensagens do próprio usuário). */
  isUnread(event: Event): boolean {
    const type = (event as CustomEvent<{ message_type?: number }>).detail?.message_type;
    return type === 1 && !window.$chatwoot?.isOpen;
  },
};
