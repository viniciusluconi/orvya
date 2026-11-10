import { useEffect, useRef, useState, type ReactNode } from 'react';
import { getDocument, PDFWorker, type PDFDocumentProxy, type PDFPageProxy } from 'pdfjs-dist';
import PdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?worker';
import { Banner, Button, Spinner } from '@orvya/ui';

/**
 * O worker vai empacotado pelo Vite como `.js` clássico: o `.mjs` original dependia de o servidor
 * declarar `application/javascript` para módulos (com `nosniff`, o navegador recusava o worker e
 * nenhum PDF abria). Um único worker atende todos os documentos da página: passado explicitamente a
 * cada `getDocument`, sobrevive ao `destroy()` da tarefa, que encerraria o worker de `GlobalWorkerOptions`.
 */
let worker: PDFWorker | null = null;
function pdfWorker() {
  return (worker ??= PDFWorker.fromPort({ port: new PdfWorker() }) as PDFWorker);
}

/** Camada posicionada sobre a página do PDF e caixa de campo (assinatura, data…) desenhada nela. */
export const pdfOverlayClass = 'absolute inset-0';
export const pdfFieldClass =
  'absolute flex cursor-move touch-none flex-col justify-center overflow-hidden border border-dashed border-primary bg-accent p-0.5 text-xs leading-[1.2] text-foreground';
export function PdfPages({
  url,
  overlay,
  onLoad,
}: {
  url: string;
  overlay?: (page: number, w: number, h: number) => ReactNode;
  /** Chamado com o número de páginas quando o documento abre. */
  onLoad?: (pages: number) => void;
}) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null),
    [error, setError] = useState(''),
    [attempt, setAttempt] = useState(0);
  const loaded = useRef(onLoad);
  loaded.current = onLoad;
  useEffect(() => {
    setDoc(null);
    setError('');
    let task: ReturnType<typeof getDocument> | null = null,
      live = true;
    try {
      task = getDocument({ url, worker: pdfWorker(), withCredentials: true, isEvalSupported: false });
      task.promise
        .then((d) => {
          if (!live) return;
          setDoc(d);
          loaded.current?.(d.numPages);
        })
        .catch((e: unknown) => {
          if (!live) return;
          console.error('Falha ao abrir o PDF', e);
          setError('Não foi possível abrir o PDF. Verifique a conexão e tente novamente.');
        });
    } catch (e) {
      console.error('Falha ao iniciar o leitor de PDF', e);
      setError('Seu navegador não conseguiu abrir o leitor de PDF. Atualize o navegador e tente novamente.');
    }
    return () => {
      live = false;
      void task?.destroy();
    };
  }, [url, attempt]);
  if (error)
    return (
      <Banner
        tone="danger"
        action={
          <Button variant="outline" size="sm" onClick={() => setAttempt((n) => n + 1)}>
            Tentar novamente
          </Button>
        }
      >
        {error}
      </Banner>
    );
  if (!doc) return <Spinner label="Abrindo o documento…" />;
  return (
    <div className="grid min-w-0 gap-4">
      {Array.from({ length: doc.numPages }, (_, i) => (
        <PdfPage key={i} doc={doc} number={i + 1} overlay={overlay} />
      ))}
    </div>
  );
}
function PdfPage({
  doc,
  number,
  overlay,
}: {
  doc: PDFDocumentProxy;
  number: number;
  overlay?: (page: number, w: number, h: number) => ReactNode;
}) {
  const canvas = useRef<HTMLCanvasElement>(null),
    wrap = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState<PDFPageProxy | null>(null),
    [width, setWidth] = useState(0),
    [failed, setFailed] = useState(false),
    [visible, setVisible] = useState(number <= 2);
  useEffect(() => {
    let live = true;
    doc
      .getPage(number)
      .then((p) => {
        if (live) setPage(p);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [doc, number]);
  useEffect(() => {
    if (!wrap.current) return;
    const observer = new ResizeObserver((entries) => setWidth(entries[0].contentRect.width));
    observer.observe(wrap.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!wrap.current) return;
    const observer = new IntersectionObserver((entries) => setVisible(entries[0].isIntersecting), {
      rootMargin: '800px 0px',
    });
    observer.observe(wrap.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!page || !canvas.current || !width || !visible) return;
    const scale = Math.min(window.devicePixelRatio || 1, 2),
      viewport = page.getViewport({ scale: (width / page.getViewport({ scale: 1 }).width) * scale });
    const el = canvas.current;
    el.width = viewport.width;
    el.height = viewport.height;
    const task = page.render({ canvasContext: el.getContext('2d')!, viewport });
    task.promise.catch((e) => {
      if (e.name !== 'RenderingCancelledException') setFailed(true);
    });
    return () => {
      task.cancel();
      el.width = 0;
      el.height = 0;
    };
  }, [page, width, visible]);
  const viewport = page?.getViewport({ scale: 1 });
  return (
    <div className="min-w-0" ref={wrap}>
      <p className="mb-1 text-sm text-muted-foreground">Página {number}</p>
      {failed ? (
        <Banner tone="danger">Não foi possível renderizar esta página.</Banner>
      ) : (
        <div
          className="relative overflow-hidden border border-input bg-background [&_canvas]:block [&_canvas]:w-full"
          style={{ aspectRatio: viewport ? `${viewport.width} / ${viewport.height}` : undefined }}
        >
          <canvas ref={canvas} aria-hidden="true" />
          {viewport && overlay?.(number, viewport.width, viewport.height)}
        </div>
      )}
      {page && <PdfText page={page} number={number} />}
    </div>
  );
}

/** Texto do próprio PDF, carregado sob demanda; imagens sem texto pedem uma via acessível. */
function PdfText({ page, number }: { page: PDFPageProxy; number: number }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!open) return;
    let live = true;
    setFailed(false);
    void page.getTextContent().then(content => {
      if (live) setText(content.items.map(item => 'str' in item ? `${item.str}${item.hasEOL ? '\n' : ' '}` : '').join('').trim());
    }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [open, page, attempt]);
  return <details className="mt-2 rounded-md border border-input p-3" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer text-sm font-semibold">Ler texto da página {number}</summary>
    {open && <div className="mt-3 text-sm">
      <p className="text-muted-foreground">Texto extraído na ordem fornecida pelo arquivo. A disposição de tabelas e imagens pode exigir uma versão acessível do escritório.</p>
      {failed ? <Banner tone="danger" action={<Button variant="outline" onClick={() => setAttempt(value => value + 1)}>Tentar novamente</Button>}>Não foi possível extrair o texto.</Banner>
        : text === null ? <Spinner label="Carregando texto…" />
        : text ? <div className="whitespace-pre-wrap break-words" tabIndex={0}>{text}</div>
        : <p>Esta página não contém texto extraível. Solicite ao escritório uma versão acessível antes de assinar.</p>}
    </div>}
  </details>;
}
