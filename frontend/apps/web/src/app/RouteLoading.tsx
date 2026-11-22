import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';

/** Imagens adiadas fora da tela começam a carregar só quando a pessoa rola a página. */
function imageIsPending(image: HTMLImageElement) {
  if (image.complete) return false;
  if (image.loading !== 'lazy') return true;
  const rect = image.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 && rect.top < innerHeight && rect.bottom > 0
    && rect.left < innerWidth && rect.right > 0;
}

export function RouteLoading() {
  const client = useQueryClient();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (ready) return;
    let frame = 0;
    const cache = client.getQueryCache();
    const isReady = () => document.readyState === 'complete'
      && document.fonts?.status !== 'loading'
      && !document.querySelector('[data-slot="page-loading"]')
      && !cache.getAll().some(query => query.state.fetchStatus !== 'idle' && query.isActive())
      && !Array.from(document.images).some(imageIsPending);

    // A resposta de uma consulta pode montar outra consulta, fonte ou imagem na próxima renderização.
    const check = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (isReady()) frame = requestAnimationFrame(() => { if (isReady()) setReady(true); });
      });
    };
    const observer = new MutationObserver(check);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'srcset', 'loading'] });
    const unsubscribe = cache.subscribe(check);
    window.addEventListener('load', check);
    document.addEventListener('load', check, true);
    document.addEventListener('error', check, true);
    document.fonts?.addEventListener('loadingdone', check);
    document.fonts?.addEventListener('loadingerror', check);
    check();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      unsubscribe();
      window.removeEventListener('load', check);
      document.removeEventListener('load', check, true);
      document.removeEventListener('error', check, true);
      document.fonts?.removeEventListener('loadingdone', check);
      document.fonts?.removeEventListener('loadingerror', check);
    };
  }, [client, ready]);

  return ready ? null : <span data-route-loading role="progressbar" aria-label="Carregando conteúdo da página" className="sr-only" />;
}
