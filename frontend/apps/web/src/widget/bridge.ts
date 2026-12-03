// Ponte entre a página do widget e quem a abriu: o SDK no site (postMessage com o prefixo `orvya-widget:`, como o
// `chatwoot-widget:` do Chatwoot) ou o app nativo (WebView: window.webkit.messageHandlers.orvyaWidget no iOS e
// window.OrvyaWidgetBridge no Android; o app chama window.orvyaWidget.* para mandar comandos).

export const PREFIX = 'orvya-widget:';

export interface ParentEvent {
  event: string;
  [key: string]: unknown;
}

interface NativeBridges {
  webkit?: { messageHandlers?: { orvyaWidget?: { postMessage: (message: string) => void } } };
  OrvyaWidgetBridge?: { postMessage: (message: string) => void };
  orvyaWidget?: Record<string, (...args: never[]) => void>;
}

const w = window as unknown as Window & NativeBridges;
const framed = (() => {
  try {
    return window.parent !== window;
  } catch {
    return true;
  }
})();
const native = () => w.webkit?.messageHandlers?.orvyaWidget ?? w.OrvyaWidgetBridge ?? null;

/** Origem do site, aprendida na primeira mensagem do SDK; o token do visitante só vai para ela. */
let parentOrigin: string | null = null;

export const bridge = {
  /** Aberto direto (WebView do app ou nova aba), sem o SDK em volta. */
  standalone: !framed,
  /** O SDK fecha a janela; no app, só com a ponte nativa. */
  get canClose() {
    return framed || native() !== null;
  },
  post(event: string, payload: Record<string, unknown> = {}) {
    const message = JSON.stringify({ event, ...payload });
    if (framed) {
      // Antes do primeiro contato do SDK, só eventos sem dados do visitante saem para qualquer origem.
      const target = parentOrigin ?? (event === 'loaded' ? '*' : null);
      if (target) window.parent.postMessage(PREFIX + message, target);
      else pending.push(message);
      return;
    }
    native()?.postMessage(message);
  },
  listen(handler: (event: ParentEvent) => void): () => void {
    const onMessage = (e: MessageEvent) => {
      if (e.source !== window.parent || typeof e.data !== 'string' || !e.data.startsWith(PREFIX)) return;
      let data: ParentEvent;
      try {
        data = JSON.parse(e.data.slice(PREFIX.length));
      } catch {
        return;
      }
      if (!parentOrigin && e.origin && e.origin !== 'null') {
        parentOrigin = e.origin;
        for (const m of pending.splice(0)) window.parent.postMessage(PREFIX + m, parentOrigin);
      }
      handler(data);
    };
    window.addEventListener('message', onMessage);
    // Comandos do app nativo: window.orvyaWidget.setUser('id', { name, email, identifierHash }) etc.
    w.orvyaWidget = {
      open: () => handler({ event: 'toggle-open', isOpen: true }),
      close: () => handler({ event: 'toggle-open', isOpen: false }),
      setUser: ((identifier: string, user: Record<string, unknown> = {}) => handler({ event: 'set-user', identifier: String(identifier), name: user.name ?? null, email: user.email ?? null, phone: user.phone ?? null, identifierHash: user.identifierHash ?? null })) as never,
      setCustomAttributes: ((customAttributes: Record<string, unknown>) => handler({ event: 'set-custom-attributes', customAttributes })) as never,
      setLocale: ((locale: string) => handler({ event: 'set-locale', locale })) as never,
    };
    return () => {
      window.removeEventListener('message', onMessage);
      delete w.orvyaWidget;
    };
  },
};

const pending: string[] = [];
