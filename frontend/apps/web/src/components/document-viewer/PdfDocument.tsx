import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import type { PDFDocumentLoadingTask, PDFPageProxy, RenderTask } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { Spinner } from '@orvya/ui';
import { drawPage, loadTextLayer, openPdf } from './pdf';
import { ViewerControls, nextZoom } from './ViewerControls';
import './document-viewer.css';

/** Páginas com no máximo ~1090 px de largura em 100% (como o visualizador do WhatsApp/LibreDesk); o zoom escala isso. */
const MAX_FIT_WIDTH = 1090;
const SIDE_PADDING = 48;

interface PageState {
  scale: number;
  canvas: HTMLCanvasElement | null;
  pending: HTMLCanvasElement | null;
  render: RenderTask | null;
  text: { cancel: () => void } | null;
}

/** Canvas zerado devolve a memória. */
const release = (canvas: HTMLCanvasElement | null) => {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
  canvas.remove();
};

/**
 * Páginas do PDF empilhadas sobre o cinza do visualizador, com o controle de página e zoom flutuando no canto inferior
 * direito. Cada página é desenhada quando entra na tela e liberada longe dela; o texto pode ser selecionado e achado
 * pela busca do navegador (camada de texto do PDF.js).
 */
export function PdfDocument({
  blob,
  label,
  startZoom = 0.75,
  takeFocus = true,
  onFailed,
}: {
  blob: Blob;
  label: string;
  /** Zoom ao abrir (1 = a largura que cabe na tela). */
  startZoom?: number;
  /** Leva o foco às páginas ao abrir (para rolar pelo teclado). */
  takeFocus?: boolean;
  onFailed: () => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const pageEls = useRef<(HTMLDivElement | null)[]>([]);
  // Tamanho de cada página na escala 1, em pontos do PDF.
  const [sizes, setSizes] = useState<{ width: number; height: number }[]>([]);
  const [fitWidth, setFitWidth] = useState(0);
  // Abre em 75% da largura ajustada (pedido do dono, 17/12/2026); o botão da porcentagem volta aos 100% (largura).
  const [zoom, setZoom] = useState(startZoom);
  const [current, setCurrent] = useState(1);
  const widest = Math.max(...sizes.map((size) => size.width), 1);
  const scale = fitWidth > 0 ? (fitWidth * zoom) / widest : 1;
  const scaleRef = useRef(scale);
  scaleRef.current = scale;
  const failed = useRef(onFailed);
  failed.current = onFailed;
  const focusOnOpen = useRef(takeFocus);
  const pages = useRef<PDFPageProxy[]>([]);
  const drawn = useRef(new Map<number, PageState>());
  const visible = useRef(new Set<number>());
  // Ao mudar o zoom, o leitor fica no mesmo ponto da mesma página.
  const anchor = useRef<{ index: number; within: number } | null>(null);

  const clearPage = useCallback((index: number) => {
    const state = drawn.current.get(index);
    if (!state) return;
    drawn.current.delete(index);
    state.render?.cancel();
    state.text?.cancel();
    release(state.pending);
    release(state.canvas);
    pageEls.current[index]?.querySelector('.textLayer')?.replaceChildren();
  }, []);

  // A página mantém o desenho anterior, esticado, até o desenho na nova escala ficar pronto.
  const renderPage = useCallback(async (index: number) => {
    const el = pageEls.current[index];
    const page = pages.current[index];
    if (!el || !page) return;
    const at = scaleRef.current;
    let state = drawn.current.get(index);
    if (state?.scale === at) return;
    if (!state) {
      state = { scale: 0, canvas: null, pending: null, render: null, text: null };
      drawn.current.set(index, state);
    }
    state.render?.cancel();
    release(state.pending);
    state.scale = at;
    const canvas = document.createElement('canvas');
    canvas.className = 'absolute inset-0 size-full';
    state.pending = canvas;
    const { task, viewport } = drawPage(page, canvas, at);
    state.render = task;
    try {
      await task.promise;
    } catch {
      // Um desenho mais novo tomou o lugar, ou a página saiu; a que não pode ser desenhada fica em branco.
      if (state.pending === canvas) state.pending = null;
      release(canvas);
      return;
    }
    if (drawn.current.get(index) !== state || state.pending !== canvas) return release(canvas);
    state.pending = null;
    state.render = null;
    release(state.canvas);
    state.canvas = canvas;
    el.prepend(canvas);
    if (state.text) return;
    try {
      const TextLayer = await loadTextLayer();
      if (drawn.current.get(index) !== state) return;
      // A camada é montada fora do documento e entra de uma vez: o PDF.js mede cada trecho num canvas preso ao `body`, e
      // cada trecho inserido na página já montada fazia o navegador recalcular o estilo do app inteiro (com as regras
      // `:has()` do CSS, segundos por página e a rolagem travada).
      const container = document.createElement('div');
      container.className = 'textLayer';
      const layer = new TextLayer({ textContentSource: page.streamTextContent(), container, viewport });
      state.text = layer;
      await layer.render();
      if (drawn.current.get(index) !== state) return;
      el.querySelector('.textLayer')?.replaceWith(container);
    } catch {
      // Sem a camada de texto a página aparece igual; só o texto não pode ser selecionado.
    }
  }, []);

  const renderVisible = useCallback(() => {
    for (const index of visible.current) void renderPage(index);
  }, [renderPage]);

  // Lê o PDF uma vez por arquivo.
  useEffect(() => {
    let closed = false;
    let task: PDFDocumentLoadingTask | null = null;
    const drawnPages = drawn.current;
    void (async () => {
      try {
        const opened = await openPdf(blob);
        if (closed) return void opened.destroy();
        task = opened;
        const pdf = await opened.promise;
        const numbers = Array.from({ length: pdf.numPages }, (_, index) => index + 1);
        const loaded = await Promise.all(numbers.map((number) => pdf.getPage(number)));
        if (closed) return;
        pages.current = loaded;
        setSizes(
          loaded.map((page) => {
            const { width, height } = page.getViewport({ scale: 1 });
            return { width, height };
          }),
        );
        if (focusOnOpen.current) scroller.current?.focus({ preventScroll: true });
      } catch {
        if (!closed) failed.current();
      }
    })();
    return () => {
      closed = true;
      for (const index of [...drawnPages.keys()]) clearPage(index);
      pages.current = [];
      void task?.destroy();
    };
  }, [blob, clearPage]);

  // Largura que cabe na tela, acompanhando o tamanho da janela.
  useEffect(() => {
    const view = scroller.current;
    if (!view) return;
    const measure = () => setFitWidth(Math.max(Math.min(view.clientWidth - SIDE_PADDING, MAX_FIT_WIDTH), 120));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(view);
    return () => observer.disconnect();
  }, []);

  // Páginas uma tela acima e abaixo ficam prontas antes da rolagem chegar nelas.
  useEffect(() => {
    if (!sizes.length) return;
    const seen = visible.current;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const index = Number((entry.target as HTMLElement).dataset.page) - 1;
          if (entry.isIntersecting) {
            seen.add(index);
            void renderPage(index);
          } else {
            seen.delete(index);
            clearPage(index);
          }
        }
      },
      { root: scroller.current, rootMargin: '100% 0px' },
    );
    pageEls.current.forEach((el) => el && observer.observe(el));
    return () => {
      observer.disconnect();
      seen.clear();
    };
  }, [sizes, renderPage, clearPage]);

  // Nova escala: devolve o leitor ao mesmo ponto e redesenha as páginas visíveis (depois de uma pausa, no redimensionar).
  useLayoutEffect(() => {
    const view = scroller.current;
    const a = anchor.current;
    anchor.current = null;
    const el = a ? pageEls.current[a.index] : null;
    if (view && a && el) view.scrollTop = el.offsetTop + a.within * el.offsetHeight;
    const timer = window.setTimeout(renderVisible, a ? 0 : 150);
    return () => window.clearTimeout(timer);
  }, [scale, renderVisible]);

  // A página atual é a que cruza o terço de cima da tela.
  const frame = useRef(0);
  const onScroll = () => {
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      const view = scroller.current;
      if (!view) return;
      const line = view.scrollTop + view.clientHeight / 3;
      const index = pageEls.current.findIndex((el) => el && el.offsetTop + el.offsetHeight >= line);
      setCurrent(index < 0 ? sizes.length : index + 1);
    });
  };
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const goToPage = (number: number) => {
    if (!sizes.length) return;
    const index = Math.min(Math.max(Math.round(number) || 1, 1), sizes.length) - 1;
    const el = pageEls.current[index];
    if (el) scroller.current?.scrollTo({ top: el.offsetTop - 16 });
    setCurrent(index + 1);
  };

  const changeZoom = (next: number | undefined) => {
    if (!next) return;
    const view = scroller.current;
    const index = current - 1;
    const el = pageEls.current[index];
    if (view && el) anchor.current = { index, within: (view.scrollTop - el.offsetTop) / el.offsetHeight };
    setZoom(next);
  };

  return (
    <div className="relative size-full">
      <div
        ref={scroller}
        className="absolute inset-0 overflow-auto outline-none"
        tabIndex={0}
        aria-label={label}
        onScroll={onScroll}
      >
        {sizes.length > 0 && (
          <div className="flex w-max min-w-full flex-col items-center gap-4 px-6 py-6">
            {sizes.map((size, index) => (
              <div
                key={index}
                ref={(el) => {
                  pageEls.current[index] = el;
                }}
                data-page={index + 1}
                className="document-viewer-page relative shrink-0 bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.08),0_1px_3px_rgba(0,0,0,0.16)]"
                style={
                  {
                    width: `${size.width * scale}px`,
                    height: `${size.height * scale}px`,
                    '--total-scale-factor': scale,
                    '--scale-round-x': '1px',
                    '--scale-round-y': '1px',
                  } as CSSProperties
                }
              >
                {/* O desenho da página entra antes do texto, quando fica pronto. */}
                <div className="textLayer" />
              </div>
            ))}
          </div>
        )}
      </div>
      {!sizes.length && (
        <div className="absolute inset-0 flex items-center justify-center">
          <Spinner label="Abrindo o PDF…" />
        </div>
      )}
      {sizes.length > 0 && (
        <ViewerControls
          page={{ current, total: sizes.length, go: goToPage }}
          zoom={zoom}
          onZoom={(direction) => changeZoom(nextZoom(zoom, direction))}
          onFit={() => changeZoom(1)}
        />
      )}
    </div>
  );
}
