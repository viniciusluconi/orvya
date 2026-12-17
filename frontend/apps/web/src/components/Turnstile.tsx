import { useEffect, useRef } from 'react';

type TurnstileApi = {
  render: (el: HTMLElement, options: Record<string, unknown>) => string;
  reset: (id: string) => void;
  remove: (id: string) => void;
};
declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

/** Script do Cloudflare Turnstile, carregado uma vez, com o desenho explícito do widget. */
const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
let loading: Promise<TurnstileApi> | null = null;
function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  loading ??= new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT;
    script.async = true;
    script.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error('Turnstile indisponível')));
    script.onerror = () => {
      loading = null;
      script.remove();
      reject(new Error('Turnstile indisponível'));
    };
    document.head.appendChild(script);
  });
  return loading;
}

/**
 * Confirmação de humano do Cloudflare (Turnstile), no modo gerenciado: na maioria das vezes passa sozinha. Devolve o
 * token por `onToken` (null quando expira ou falha). `resetKey` diferente pede um token novo (cada token vale uma vez).
 */
export function Turnstile({
  siteKey,
  onToken,
  resetKey = 0,
}: {
  siteKey: string;
  onToken: (token: string | null) => void;
  resetKey?: number;
}) {
  const box = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);
  const tokenRef = useRef(onToken);
  tokenRef.current = onToken;

  useEffect(() => {
    let closed = false;
    void loadTurnstile()
      .then((api) => {
        if (closed || !box.current) return;
        widget.current = api.render(box.current, {
          sitekey: siteKey,
          language: 'pt-br',
          theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
          size: 'flexible',
          callback: (token: string) => tokenRef.current(token),
          'expired-callback': () => tokenRef.current(null),
          'error-callback': () => tokenRef.current(null),
        });
      })
      .catch(() => tokenRef.current(null));
    return () => {
      closed = true;
      if (widget.current && window.turnstile) window.turnstile.remove(widget.current);
      widget.current = null;
    };
  }, [siteKey]);

  useEffect(() => {
    if (!resetKey || !widget.current || !window.turnstile) return;
    tokenRef.current(null);
    window.turnstile.reset(widget.current);
  }, [resetKey]);

  return <div ref={box} className="access-turnstile" />;
}
