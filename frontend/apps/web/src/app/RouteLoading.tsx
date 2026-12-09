import { useEffect, useLayoutEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';

/** Imagens adiadas fora da tela começam a carregar só quando a pessoa rola a página. */
function imageIsPending(image: HTMLImageElement) {
  if (image.complete) return false;
  if (image.loading !== 'lazy') return true;
  const rect = image.getBoundingClientRect();
  return (
    rect.width > 0 &&
    rect.height > 0 &&
    rect.top < innerHeight &&
    rect.bottom > 0 &&
    rect.left < innerWidth &&
    rect.right > 0
  );
}

const fallbackSelector = '[data-slot="page-loading"]';

export function RouteLoading() {
  const client = useQueryClient();
  const [percent, setPercent] = useState(0);
  const ready = percent === 100;

  useLayoutEffect(() => {
    const bar = document.getElementById('page-loading-bar');
    bar?.style.setProperty('--page-loading-progress', String(percent / 100));
    return () => {
      bar?.style.removeProperty('--page-loading-progress');
    };
  }, [percent]);

  useEffect(() => {
    if (ready) {
      // Uma aba da mesma rota também pode montar um novo Suspense após a conclusão.
      const observer = new MutationObserver((records) => {
        const addedFallback = records.some((record) =>
          Array.from(record.addedNodes).some(
            (node) =>
              node instanceof Element &&
              (node.matches(fallbackSelector) || node.querySelector(fallbackSelector)),
          ),
        );
        if (addedFallback && document.querySelector(fallbackSelector)) setPercent(0);
      });
      observer.observe(document.body, { childList: true, subtree: true });
      if (document.querySelector(fallbackSelector)) setPercent(0);
      return () => observer.disconnect();
    }

    const cache = client.getQueryCache();
    const observed = new Set<object>([document]);
    let frame = 0;
    let confirming = false;

    function measure() {
      frame = 0;
      const pending = new Set<object>(document.querySelectorAll(fallbackSelector));
      if (document.readyState !== 'complete') pending.add(document);
      if (document.fonts?.status === 'loading') pending.add(document.fonts);
      for (const query of cache.getAll()) {
        if (query.isActive() && query.state.fetchStatus !== 'idle') pending.add(query);
      }
      for (const image of document.images) {
        if (imageIsPending(image)) pending.add(image);
      }
      for (const resource of pending) observed.add(resource);

      if (pending.size) {
        confirming = false;
        const measured = Math.floor((100 * (observed.size - pending.size)) / observed.size);
        setPercent((previous) => Math.max(previous, measured));
      } else if (confirming) {
        setPercent(100);
      } else {
        // Uma resposta pode montar outra consulta ou imagem no próximo quadro.
        confirming = true;
        schedule();
      }
    }
    function schedule() {
      if (!frame) frame = requestAnimationFrame(measure);
    }
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['src', 'srcset', 'sizes', 'loading'],
    });
    const unsubscribe = cache.subscribe((event) => {
      if (event.query.isActive() && event.query.state.fetchStatus !== 'idle') observed.add(event.query);
      schedule();
    });
    window.addEventListener('load', schedule);
    window.addEventListener('resize', schedule);
    document.addEventListener('scroll', schedule, true);
    document.addEventListener('readystatechange', schedule);
    document.addEventListener('load', schedule, true);
    document.addEventListener('error', schedule, true);
    document.fonts?.addEventListener('loading', schedule);
    document.fonts?.addEventListener('loadingdone', schedule);
    document.fonts?.addEventListener('loadingerror', schedule);
    schedule();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      unsubscribe();
      window.removeEventListener('load', schedule);
      window.removeEventListener('resize', schedule);
      document.removeEventListener('scroll', schedule, true);
      document.removeEventListener('readystatechange', schedule);
      document.removeEventListener('load', schedule, true);
      document.removeEventListener('error', schedule, true);
      document.fonts?.removeEventListener('loading', schedule);
      document.fonts?.removeEventListener('loadingdone', schedule);
      document.fonts?.removeEventListener('loadingerror', schedule);
    };
  }, [client, ready]);

  return ready ? null : (
    <span
      data-route-loading
      role="progressbar"
      aria-label="Carregando conteúdo da página"
      aria-valuenow={percent}
      className="sr-only"
    />
  );
}
