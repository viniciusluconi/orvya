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
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.08), 0 1px 3px rgba(0, 0, 0, 0.16) !important;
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
 * Páginas de um arquivo do Word, desenhadas pelo docx-preview num quadro próprio (como no LibreDesk). O quadro não roda
 * script nem carrega nada de fora, para um arquivo recebido de qualquer pessoa não agir sobre o app.
 */
export function DocxDocument({
  blob,
  label,
  onFailed,
  onEscape,
}: {
  blob: Blob;
  label: string;
  onFailed: () => void;
  onEscape: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [zoom, setZoom] = useState(1);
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
    el.srcdoc = shell(background && background !== 'rgba(0, 0, 0, 0)' ? background : 'white', dark);
    return () => {
      closed = true;
      el.removeEventListener('load', render);
      el.contentDocument?.removeEventListener('keydown', onKeydown);
    };
  }, [blob]);

  // Zoom pelo `zoom` do CSS no corpo do quadro: as páginas do Word não têm desenho próprio para redesenhar.
  useEffect(() => {
    const body = frame.current?.contentDocument?.body;
    if (body && state === 'ready') body.style.setProperty('zoom', String(zoom));
  }, [zoom, state]);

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
