// Chat do suporte pelo widget do Libredesk (SUPPORT_LIBREDESK_* no servidor, desde 10/12/2026; antes o Chatwoot):
// carrega o widget.js do endereço configurado e abre a caixa de chat ao vivo, com o JWT do usuário quando o servidor o
// envia. Usado por lib/supportChat.ts.

interface LibredeskWidget {
  show: () => void;
  hide: () => void;
  isVisible: () => boolean;
  logout: () => void;
  destroy: () => void;
  onUnreadCountChange: (callback: (count: number) => void) => void;
}

interface LibredeskConfig {
  baseURL: string;
  inboxID: string;
  userJWT?: string;
}

declare global {
  interface Window {
    /** Antes de iniciar, a classe do widget; depois, a instância (o widget.js troca uma pela outra). */
    Libredesk?: (new (config: LibredeskConfig) => LibredeskWidget) | LibredeskWidget;
    initLibredesk?: (config: LibredeskConfig) => LibredeskWidget;
  }
}

export interface LibredeskIdentity {
  baseUrl: string;
  inboxId: string;
  userJwt: string | null;
}

let script: Promise<void> | null = null;
let widget: LibredeskWidget | null = null;
let Widget: (new (config: LibredeskConfig) => LibredeskWidget) | null = null;

function loadScript(baseUrl: string): Promise<void> {
  script ??= new Promise<void>((resolve, reject) => {
    const s = document.createElement('script');
    s.src = `${baseUrl}/widget.js`;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      script = null;
      s.remove();
      reject(new Error('Widget do chat indisponível.'));
    };
    document.head.appendChild(s);
  });
  return script;
}

export const libredeskChat = {
  /** Abre o widget para o usuário (a cada troca de usuário, uma instância nova: o JWT vai no construtor). */
  async load({ baseUrl, inboxId, userJwt }: LibredeskIdentity, onUnread: (count: number) => void): Promise<void> {
    await loadScript(baseUrl);
    // Sem window.LibredeskSettings o widget.js não se inicia sozinho; guardamos a classe para recriar depois do reset.
    if (!Widget && typeof window.Libredesk === 'function') Widget = window.Libredesk;
    if (!Widget) throw new Error('Widget do chat indisponível.');
    widget?.destroy();
    widget = new Widget({ baseURL: baseUrl, inboxID: inboxId, ...(userJwt ? { userJWT: userJwt } : {}) });
    window.Libredesk = widget;
    widget.onUnreadCountChange(onUnread);
  },
  /** Esquece a sessão do chat e tira o botão: a tela de login não mostra a conversa de quem saiu. */
  reset() {
    if (!widget) return;
    widget.logout();
    widget.destroy();
    widget = null;
    if (Widget) window.Libredesk = Widget;
  },
  open() {
    widget?.show();
  },
};
