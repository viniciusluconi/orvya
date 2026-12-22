import { useEffect, useRef, useState } from 'react';
import { Spinner } from '@orvya/ui';
import { ViewerControls, nextZoom } from './ViewerControls';

/** Imagens e fontes vêm do próprio arquivo, como endereços data:; nada mais pode carregar. */
const POLICY = "default-src 'none'; img-src data: blob:; font-src data: blob:; style-src 'unsafe-inline'";

/**
 * As páginas ficam no cinza do visualizador, brancas, com um contorno fino e uma sombra leve, como as do PDF. A barra de
 * rolagem do quadro segue o tema do app; as páginas ficam sempre claras.
 */
const shell = (background: string, dark: boolean) => `<!doctype html>
<html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${POLICY}">
<style>
html { color-scheme: ${dark ? 'dark' : 'light'}; }
html, body { margin: 0; background: ${background}; }
body { padding: 24px 24px 8px; color: black; }
section.docx { color-scheme: light; }
.docx-wrapper { background: transparent !important; padding: 0 !important; }
.docx-wrapper > section.docx {
  margin: 0 auto 16px !important;
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.08), 0 1px 3px rgba(0, 0, 0, 0.16) !important; /* lint-allow-hex */
}
</style></head>
<body><div id="docx-styles"></div><div id="docx-body"></div></body></html>`;

/** Links da web, de e-mail e de telefone abrem fora do app; qualquer outro link do arquivo perde o endereço. */
const SAFE_LINK = /^(https?:|mailto:|tel:)/i;
function cleanLinks(root: HTMLElement) {
  for (const link of root.querySelectorAll('a[href]')) {
    const href = (link.getAttribute('href') || '').trim();
    if (SAFE_LINK.test(href)) {
      link.setAttribute('target', '_blank');
      link.setAttribute('rel', 'noopener noreferrer');
    } else if (!href.startsWith('#')) link.removeAttribute('href');
  }
  root.querySelectorAll('iframe, object, embed, script').forEach((el) => el.remove());
}

/**
 * Arquivos do Word citam fontes que muitos computadores não têm (Calibri, Aptos) sem nada depois, e o navegador cairia
 * numa fonte serifada: cada lista de fontes ganha a família genérica do seu tipo.
 */
const GENERIC_FAMILY = /(^|,)\s*(serif|sans-serif|monospace|cursive|fantasy|system-ui)\s*$/i;
const SERIF_FONTS = /times|cambria|georgia|garamond|book antiqua|palatino/i;
const MONO_FONTS = /courier|consolas|mono/i;
function withFallback(family: string) {
  if (!family || GENERIC_FAMILY.test(family)) return family;
  const generic = MONO_FONTS.test(family) ? 'monospace' : SERIF_FONTS.test(family) ? 'serif' : 'sans-serif';
  return `${family}, ${generic}`;
}
function addFontFallbacks(doc: Document, root: HTMLElement) {
  for (const sheet of Array.from(doc.styleSheets)) {
    for (const rule of Array.from(sheet.cssRules)) {
      // Só regras de estilo: uma fonte que o arquivo traz é declarada com o próprio nome.
      const style = 'selectorText' in rule ? (rule as CSSStyleRule).style : null;
      if (style?.fontFamily) style.fontFamily = withFallback(style.fontFamily);
    }
  }
  for (const el of root.querySelectorAll<HTMLElement>('[style*="font-family"]'))
    el.style.fontFamily = withFallback(el.style.fontFamily);
}

/**
 * Faixas do timbrado (imagem com a largura da página no cabeçalho ou no rodapé): no Word ficam presas à borda da folha;
 * o docx-preview as põe no fluxo do rodapé (dentro de uma âncora com posição própria), e sobrava papel em branco
 * embaixo. Passam a ser filhas da própria página, presas à borda de cima (cabeçalho) ou de baixo (rodapé), e marcadas
 * para irem junto nas páginas que a paginação cria.
 */
function pinPageBands(section: HTMLElement) {
  const width = section.getBoundingClientRect().width;
  if (getComputedStyle(section).position === 'static') section.style.position = 'relative';
  for (const [part, edge] of [
    ['header', 'top'],
    ['footer', 'bottom'],
  ] as const) {
    for (const img of section.querySelectorAll<HTMLElement>(`:scope > ${part} img, :scope > ${part} svg`)) {
      if (img.getBoundingClientRect().width < width * 0.9) continue;
      Object.assign(img.style, { position: 'absolute', left: '0', right: 'auto', top: 'auto', bottom: 'auto', zIndex: '0' });
      img.style[edge] = '0';
      img.setAttribute('data-page-band', edge);
      section.appendChild(img);
    }
  }
}

/**
 * Páginas em A4 (ou no tamanho do arquivo), como no PDF: o docx-preview só abre página nova nas quebras do arquivo, e o
 * texto corrido crescia numa folha só. O que passa da área do texto vai para uma página nova, com o mesmo cabeçalho e
 * rodapé, bloco a bloco (parágrafo, tabela): um bloco maior que a página fica inteiro.
 */
function paginate(body: HTMLElement) {
  let section = body.querySelector<HTMLElement>('section.docx');
  for (let guard = 0; section && guard < 500; guard++) {
    const style = getComputedStyle(section);
    const height = parseFloat(style.minHeight);
    const article = section.querySelector<HTMLElement>(':scope > article');
    if (article && height > 0 && section.getBoundingClientRect().height > height + 1) {
      const top = section.getBoundingClientRect().top;
      const footer = section.querySelector<HTMLElement>(':scope > footer');
      const footerSpace = footer
        ? Math.max(0, footer.getBoundingClientRect().height + parseFloat(getComputedStyle(footer).marginBottom || '0'))
        : 0;
      // O texto termina acima da faixa do rodapé (presa à borda), com uma folga para a curva do desenho.
      const band = section.querySelector<HTMLElement>(':scope > [data-page-band="bottom"]');
      const bandTop = band ? top + height - band.getBoundingClientRect().height - 16 : Infinity;
      const limit = Math.min(top + height - parseFloat(style.paddingBottom) - footerSpace, bandTop);
      const blocks = Array.from(article.children) as HTMLElement[];
      const first = blocks.findIndex((block) => block.getBoundingClientRect().bottom > limit + 0.5);
      if (first > 0) {
        const next = section.cloneNode(false) as HTMLElement;
        const header = section.querySelector(':scope > header');
        if (header) next.appendChild(header.cloneNode(true));
        const nextArticle = article.cloneNode(false) as HTMLElement;
        for (const block of blocks.slice(first)) nextArticle.appendChild(block);
        next.appendChild(nextArticle);
        if (footer) next.appendChild(footer.cloneNode(true));
        section.querySelectorAll(':scope > [data-page-band]').forEach((band) => next.appendChild(band.cloneNode(true)));
        section.after(next);
      }
    }
    // Elementos do quadro são de outra janela: `instanceof HTMLElement` daqui não vale para eles.
    const sibling = section.nextElementSibling as HTMLElement | null;
    section = sibling?.matches('section.docx') ? sibling : null;
  }
}

/**
 * Páginas de um arquivo do Word, desenhadas pelo docx-preview num quadro próprio (como no LibreDesk). O quadro não roda
 * script nem carrega nada de fora, para um arquivo recebido de qualquer pessoa não agir sobre o app.
 */
export function DocxDocument({
  blob,
  label,
  fit = false,
  onFailed,
  onEscape,
}: {
  blob: Blob;
  label: string;
  /** Encolhe as páginas para caberem na largura (painel ao lado do chat do Assistente); 100% passa a ser essa largura. */
  fit?: boolean;
  onFailed: () => void;
  onEscape: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [zoom, setZoom] = useState(1);
  const [base, setBase] = useState(1);
  const handlers = useRef({ onFailed, onEscape });
  handlers.current = { onFailed, onEscape };

  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    let closed = false;
    let started = false;
    const onKeydown = (event: KeyboardEvent) => {
      // O Escape dentro do quadro não chega à página: fecha o visualizador por aqui.
      if (event.key === 'Escape') handlers.current.onEscape();
    };
    // O carregamento do quadro vazio pode vir antes em alguns navegadores; o desenho espera a casca.
    const render = async () => {
      const doc = el.contentDocument;
      const body = doc?.getElementById('docx-body');
      const styles = doc?.getElementById('docx-styles');
      if (!doc || !body || !styles || started) return;
      started = true;
      doc.addEventListener('keydown', onKeydown);
      try {
        const { renderAsync } = await import('docx-preview');
        if (closed) return;
        await renderAsync(blob, body, styles, {
          className: 'docx',
          inWrapper: true,
          breakPages: true,
          ignoreLastRenderedPageBreak: true,
          // HTML embutido viraria uma página própria; comentários e alterações controladas ficam de fora.
          renderAltChunks: false,
          renderComments: false,
          renderChanges: false,
          useBase64URL: true,
        });
        if (closed) return;
        cleanLinks(body);
        addFontFallbacks(doc, body);
        // Medidas com as fontes do arquivo já carregadas.
        await doc.fonts.ready;
        if (closed) return;
        body.querySelectorAll<HTMLElement>('section.docx').forEach(pinPageBands);
        paginate(body);
        setState('ready');
      } catch {
        if (closed) return;
        setState('failed');
        handlers.current.onFailed();
      }
    };
    el.addEventListener('load', render);
    const parent = root.current?.parentElement;
    const background = parent ? getComputedStyle(parent).backgroundColor : '';
    const dark = document.documentElement.classList.contains('dark');
    el.srcdoc = shell(background && background !== 'rgba(0, 0, 0, 0)' ? background : 'white', dark); // lint-allow-hex
    return () => {
      closed = true;
      el.removeEventListener('load', render);
      el.contentDocument?.removeEventListener('keydown', onKeydown);
    };
  }, [blob]);

  // Zoom pelo `zoom` do CSS no corpo do quadro: as páginas do Word não têm desenho próprio para redesenhar.
  useEffect(() => {
    const body = frame.current?.contentDocument?.body;
    if (body && state === 'ready') body.style.setProperty('zoom', String(zoom * base));
  }, [zoom, base, state]);

  // Largura natural da página (sem o zoom) contra a do quadro, acompanhando o redimensionar do painel.
  useEffect(() => {
    const el = frame.current;
    if (!fit || state !== 'ready' || !el || typeof ResizeObserver === 'undefined') return;
    const page = el.contentDocument?.querySelector<HTMLElement>('section.docx');
    const natural = page?.offsetWidth ?? 0;
    if (!natural) return;
    const measure = () => setBase(Math.min(1, Math.max(0.3, (el.clientWidth - 48) / natural)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [fit, state]);

  return (
    <div ref={root} className="relative size-full">
      <iframe
        ref={frame}
        className={state === 'ready' ? 'size-full border-0' : 'invisible size-full border-0'}
        title={label}
        sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      />
      {state === 'loading' && (
        <div className="absolute inset-0 flex items-center justify-center">
          <Spinner label="Abrindo o documento…" />
        </div>
      )}
      {state === 'ready' && (
        <ViewerControls
          zoom={zoom}
          onZoom={(direction) => setZoom((z) => nextZoom(z, direction) ?? z)}
          onFit={() => setZoom(1)}
        />
      )}
    </div>
  );
}
