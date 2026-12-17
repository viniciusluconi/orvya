/**
 * PDF.js, carregado na primeira vez que um PDF é desenhado (como no visualizador do LibreDesk). A versão `legacy` traz o
 * JavaScript mais novo que a biblioteca usa, para navegadores algumas versões atrás também mostrarem PDFs. Um único
 * worker lê todos os PDFs.
 */
import type { PDFDocumentLoadingTask, PDFPageProxy, PDFWorker, RenderTask } from 'pdfjs-dist/legacy/build/pdf.mjs';

type Pdfjs = typeof import('pdfjs-dist/legacy/build/pdf.mjs');

/**
 * Onde ficam os arquivos que o PDF.js busca sob demanda (fontes que o PDF não traz, decodificadores de JPEG 2000 e JBIG2
 * das digitalizações, perfis de cor e mapas de caracteres): servidos pelo plugin `orvya-pdfjs-assets` do vite.config.ts.
 */
const ASSETS = '/assets/pdfjs/';

/** O maior canvas desenhado, em pixels; acima disso a página é desenhada com menos densidade. */
const MAX_CANVAS_PIXELS = 16_777_216;

let loading: Promise<Pdfjs> | null = null;
let worker: PDFWorker | null = null;

function loadPdfjs() {
  if (!loading) {
    loading = Promise.all([
      import('pdfjs-dist/legacy/build/pdf.mjs'),
      import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
    ]).then(([pdfjs, workerUrl]) => {
      pdfjs.GlobalWorkerOptions.workerSrc = workerUrl.default;
      return pdfjs;
    });
    // Uma carga que falhou (sem rede, por exemplo) é tentada de novo na próxima vez.
    loading.catch(() => (loading = null));
  }
  return loading;
}

const sharedWorker = (pdfjs: Pdfjs) => {
  if (!worker || worker.destroyed) worker = new pdfjs.PDFWorker();
  return worker;
};

/** Começa a ler um PDF já baixado. `destroy()` na tarefa para a leitura e libera o documento. */
export async function openPdf(source: Blob): Promise<PDFDocumentLoadingTask> {
  const pdfjs = await loadPdfjs();
  return pdfjs.getDocument({
    data: new Uint8Array(await source.arrayBuffer()),
    worker: sharedWorker(pdfjs),
    cMapUrl: `${ASSETS}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${ASSETS}standard_fonts/`,
    wasmUrl: `${ASSETS}wasm/`,
    iccUrl: `${ASSETS}iccs/`,
    enableXfa: false,
    // A CSP do app não libera `eval`: sem isto o PDF.js tenta e gera um aviso de violação a cada PDF.
    isEvalSupported: false,
  } as Parameters<Pdfjs['getDocument']>[0]);
}

/** A classe da camada de texto, para selecionar, copiar e achar (Ctrl+F) o texto da página. */
export const loadTextLayer = () => loadPdfjs().then((pdfjs) => pdfjs.TextLayer);

/** A densidade de pixels que um canvas deste tamanho em CSS pode ter. */
function canvasDensity(width: number, height: number) {
  const ratio = Math.min(window.devicePixelRatio || 1, 3);
  const pixels = width * height * ratio * ratio;
  return pixels > MAX_CANVAS_PIXELS ? ratio * Math.sqrt(MAX_CANVAS_PIXELS / pixels) : ratio;
}

/** Desenha a página no canvas na escala pedida (pixels CSS por ponto do PDF), nítida em telas densas. */
export function drawPage(page: PDFPageProxy, canvas: HTMLCanvasElement, scale: number) {
  const viewport = page.getViewport({ scale });
  const ratio = canvasDensity(viewport.width, viewport.height);
  canvas.width = Math.max(1, Math.floor(viewport.width * ratio));
  canvas.height = Math.max(1, Math.floor(viewport.height * ratio));
  const task: RenderTask = page.render({
    canvas,
    viewport,
    transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0],
  } as Parameters<PDFPageProxy['render']>[0]);
  return { task, viewport };
}

/** Resolução das páginas impressas: ~150 dpi (pontos do PDF são 1/72 de polegada). */
const PRINT_SCALE = 150 / 72;

/**
 * Imprime o PDF pelo diálogo do navegador sem sair do app: as páginas viram imagens num quadro oculto, que é impresso e
 * removido. Um blob: numa aba nova abriria em branco (a CSP do app vale para ele), e o quadro sem script nem nada de
 * fora não tem esse problema.
 */
export async function printPdf(source: Blob) {
  const task = await openPdf(source);
  const urls: string[] = [];
  try {
    const pdf = await task.promise;
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number);
      const viewport = page.getViewport({ scale: PRINT_SCALE });
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      await page.render({ canvas, viewport } as Parameters<PDFPageProxy['render']>[0]).promise;
      const image = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
      canvas.width = 0;
      canvas.height = 0;
      if (image) urls.push(URL.createObjectURL(image));
    }
  } finally {
    void task.destroy();
  }
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;opacity:0;pointer-events:none';
  const cleanup = () => {
    frame.remove();
    urls.forEach((url) => URL.revokeObjectURL(url));
  };
  await new Promise<void>((resolve) => {
    frame.onload = () => resolve();
    frame.srcdoc = `<!doctype html><html><head><meta charset="utf-8"><style>
@page { margin: 0; }
html, body { margin: 0; padding: 0; }
img { display: block; width: 100%; break-after: page; }
img:last-child { break-after: auto; }
</style></head><body>${urls.map((url) => `<img src="${url}" alt="">`).join('')}</body></html>`;
    document.body.appendChild(frame);
  });
  const win = frame.contentWindow;
  if (!win) return cleanup();
  await Promise.all(
    Array.from(win.document.images).map((img) =>
      img.complete ? undefined : new Promise((resolve) => img.addEventListener('load', resolve, { once: true })),
    ),
  );
  win.addEventListener('afterprint', () => setTimeout(cleanup, 500), { once: true });
  win.focus();
  win.print();
  // Navegadores que não avisam o fim da impressão: o quadro sai depois de um tempo de folga.
  setTimeout(cleanup, 60_000);
}
