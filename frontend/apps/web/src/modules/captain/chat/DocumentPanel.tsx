import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { Button, COPY_DONE_MS, Icon, Spinner, copyText, useToast } from '@orvya/ui';
import type { IconName } from '@orvya/ui/icons';
import { cn } from '@orvya/ui/lib/utils';
import { MessageResponse } from '@/components/ai-elements/message';
import { viewApiFile } from '@/components/document-viewer';
import { DocxDocument } from '@/components/document-viewer/DocxDocument';
import { PdfDocument } from '@/components/document-viewer/PdfDocument';
import { kindOf, saveBlob, type Kind } from '@/components/document-viewer/viewerStore';
import { api, errorMessage } from '@/lib/api';
import type { CaptainMode } from '../assistant/CaptainAssistant';
import type { ChatFile, DocumentProposal, FileProposal } from './api';
import { markdownToHtml, markdownToText } from './markdown';
import { type PanelContent } from './panel';
import type { Source } from './sources';

/**
 * Painel ao lado do chat do Assistente (22/12/2026, a pedido do dono, como o do Jus IA): o documento pronto para ler sem
 * sair da conversa — PDF e Word nas páginas deles, a minuta em Markdown como texto corrido — ou as fontes da pesquisa.
 * Cada moldura do chat o acomoda de um jeito:
 * - tela cheia: divide a área com a conversa (60% para o documento, ajustável pela linha entre os dois);
 * - barra lateral: cobre a página, à direita do chat, abaixo do cabeçalho do app;
 * - flutuante: uma janela da mesma altura, do lado da janela do chat em que houver espaço;
 * - celular e janelas estreitas: cobre a tela ou o próprio chat.
 */

const SHARE_KEY = 'orvya.captain.panel.share';
const SHARE_DEFAULT = 60;
const SHARE_MIN = 35;
const SHARE_MAX = 72;
const clampShare = (v: number) => Math.min(SHARE_MAX, Math.max(SHARE_MIN, Math.round(v * 10) / 10));

function readShare(): number {
  try {
    const v = Number(localStorage.getItem(SHARE_KEY));
    return v ? clampShare(v) : SHARE_DEFAULT;
  } catch {
    return SHARE_DEFAULT;
  }
}

function saveShare(v: number) {
  try {
    if (v === SHARE_DEFAULT) localStorage.removeItem(SHARE_KEY);
    else localStorage.setItem(SHARE_KEY, String(v));
  } catch {
    /* navegação privada */
  }
}

/** Abaixo disto, o documento não cabe ao lado do chat e passa a cobri-lo. */
const MIN_BESIDE = 420;
/** Largura da janela do documento, no modo flutuante. */
const FLOAT_WIDTH = 760;
const GAP = 8;

type Placement =
  | { kind: 'inline' | 'cover' | 'screen' }
  | { kind: 'beside'; floating: boolean; left: number; top: number; width: number; height: number };

const samePlacement = (a: Placement | null, b: Placement) => JSON.stringify(a) === JSON.stringify(b);

/** Onde o painel fica, pela moldura do chat e pelo espaço da janela; acompanha o arrastar e o redimensionar dela. */
function usePlacement(mode: CaptainMode, root: RefObject<HTMLElement | null>): Placement | null {
  const [placement, setPlacement] = useState<Placement | null>(null);
  useLayoutEffect(() => {
    let frame = 0;
    let watched: HTMLElement | null = null;
    const put = (next: Placement) => setPlacement((now) => (samePlacement(now, next) ? now : next));
    const measure = () => {
      const el = root.current;
      if (!el) return;
      if (window.innerWidth < 768) return put({ kind: 'screen' });
      if (mode === 'full') return put({ kind: el.clientWidth < 900 ? 'cover' : 'inline' });
      if (!watched) return;
      const r = watched.getBoundingClientRect();
      const vw = document.documentElement.clientWidth;
      if (mode === 'side') {
        const beside = vw - r.right >= MIN_BESIDE;
        const left = Math.round(beside ? r.right : r.left);
        return put({
          kind: 'beside',
          floating: false,
          left,
          top: Math.round(r.top),
          width: Math.round(vw - left),
          height: Math.round(r.height),
        });
      }
      const right = vw - r.right - GAP * 2;
      const before = r.left - GAP * 2;
      const width = Math.min(FLOAT_WIDTH, Math.max(right, before));
      const beside = width >= MIN_BESIDE;
      const wide = beside ? width : Math.min(vw - GAP * 2, Math.max(r.width, MIN_BESIDE));
      const left = !beside
        ? Math.min(Math.max(GAP, r.left), vw - wide - GAP)
        : right >= before
          ? r.right + GAP
          : r.left - GAP - width;
      put({
        kind: 'beside',
        floating: true,
        left: Math.round(left),
        top: Math.round(r.top),
        width: Math.round(wide),
        height: Math.round(r.height),
      });
    };
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    const moved = new MutationObserver(measure);
    // A conversa muda de moldura num portal: logo depois da troca, a moldura nova pode ainda não estar em volta dela.
    const attach = (tries: number) => {
      const el = root.current;
      watched =
        mode === 'full'
          ? el
          : (el?.closest<HTMLElement>(mode === 'side' ? '.captain-breeze-dock' : '[data-floating]') ?? null);
      if (!watched) {
        if (tries > 0) frame = requestAnimationFrame(() => attach(tries - 1));
        return;
      }
      resize?.observe(watched);
      moved.observe(watched, { attributes: true, attributeFilter: ['style'] });
      measure();
    };
    attach(30);
    measure();
    window.addEventListener('resize', measure);
    return () => {
      cancelAnimationFrame(frame);
      resize?.disconnect();
      moved.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [mode, root]);
  return placement;
}

export function DocumentPanel({
  content,
  mode,
  root,
  takeFocus,
  saved,
  onSaved,
  onClose,
}: {
  content: PanelContent;
  mode: CaptainMode;
  /** A raiz do chat: dela sai a moldura em volta. */
  root: RefObject<HTMLElement | null>;
  /** Aberto por um clique: o foco vai para o painel (aberto sozinho, fica onde a pessoa está). */
  takeFocus: boolean;
  saved: Record<string, string>;
  onSaved: (key: string, documentId: string) => void;
  onClose: () => void;
}) {
  const placement = usePlacement(mode, root);
  const [share, setShare] = useState(readShare);
  const panel = useRef<HTMLElement>(null);
  const placed = placement !== null;
  useEffect(() => {
    if (placed && takeFocus) panel.current?.focus({ preventScroll: true });
  }, [placed, takeFocus, content.key]);
  if (!placement) return null;

  const title = content.kind === 'sources' ? 'Fontes' : content.proposal.title;
  const shared = { title, onClose, takeFocus };
  const view = (
    <aside
      ref={panel}
      tabIndex={-1}
      aria-label={title}
      data-placement={placement.kind}
      data-floating-panel={placement.kind === 'beside' && placement.floating ? '' : undefined}
      onKeyDown={(e: KeyboardEvent) => {
        if (e.key !== 'Escape' || e.defaultPrevented) return;
        // Só fecha o painel: na raiz do chat, o Escape pararia a resposta em curso.
        e.stopPropagation();
        onClose();
      }}
      style={
        placement.kind === 'beside'
          ? { left: placement.left, top: placement.top, width: placement.width, height: placement.height }
          : placement.kind === 'inline'
            ? ({ '--captain-panel-share': `${share}%` } as CSSProperties)
            : undefined
      }
      className="captain-chat captain-breeze captain-panel"
    >
      {placement.kind === 'inline' && <PanelResizer share={share} root={root} onShare={setShare} />}
      {content.kind === 'sources' ? (
        <SourcesView key={content.key} sources={content.sources} {...shared} />
      ) : content.proposal.type === 'FILE' ? (
        <FileView key={content.key} proposal={content.proposal} saved={saved} onSaved={onSaved} {...shared} />
      ) : (
        <DraftView
          key={content.key}
          proposal={content.proposal}
          documentId={saved[content.key] ?? null}
          onSaved={(id) => onSaved(content.key, id)}
          {...shared}
        />
      )}
    </aside>
  );
  return placement.kind === 'inline' || placement.kind === 'cover' ? view : createPortal(view, document.body);
}

/** Linha entre a conversa e o documento: arrasta para dividir a área (duplo clique volta aos 60%). */
function PanelResizer({
  share,
  root,
  onShare,
}: {
  share: number;
  root: RefObject<HTMLElement | null>;
  onShare: (share: number) => void;
}) {
  const [dragging, setDragging] = useState(false);
  const last = useRef(share);
  last.current = share;
  const finish = () => {
    if (!dragging) return;
    setDragging(false);
    saveShare(last.current);
  };
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Largura do documento"
      aria-valuemin={SHARE_MIN}
      aria-valuemax={SHARE_MAX}
      aria-valuenow={Math.round(share)}
      tabIndex={0}
      title="Arraste para ajustar a largura (duplo clique volta ao padrão)"
      data-dragging={dragging || undefined}
      className="captain-panel-resizer"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        setDragging(true);
      }}
      onPointerMove={(e) => {
        const box = root.current?.getBoundingClientRect();
        if (!dragging || !box?.width) return;
        const next = clampShare(((box.right - e.clientX) / box.width) * 100);
        last.current = next;
        onShare(next);
      }}
      onPointerUp={finish}
      onPointerCancel={finish}
      onLostPointerCapture={finish}
      onDoubleClick={() => {
        onShare(SHARE_DEFAULT);
        saveShare(SHARE_DEFAULT);
      }}
      onKeyDown={(e) => {
        const step = e.key === 'ArrowLeft' ? 2 : e.key === 'ArrowRight' ? -2 : 0;
        if (!step) return;
        e.preventDefault();
        const next = clampShare(share + step);
        onShare(next);
        saveShare(next);
      }}
    />
  );
}

/** Cabeçalho do painel: fechar à esquerda, o título e as ações do documento. */
function PanelHead({ title, onClose, children }: { title: string; onClose: () => void; children?: ReactNode }) {
  return (
    <header className="captain-panel-head">
      <PanelButton icon="times" label="Fechar o painel" iconOnly plain onClick={onClose} />
      <h2 className="captain-panel-title" title={title}>
        {title}
      </h2>
      {children}
    </header>
  );
}

/** Botão do painel (36 px, com borda); em painéis estreitos, só o ícone. */
function PanelButton({
  icon,
  label,
  iconOnly = false,
  plain = false,
  loading = false,
  disabled = false,
  onClick,
}: {
  icon: IconName;
  label: string;
  iconOnly?: boolean;
  plain?: boolean;
  loading?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="captain-panel-button"
      data-icon-only={iconOnly || undefined}
      data-plain={plain || undefined}
      aria-label={label}
      title={label}
      disabled={disabled || loading}
      onClick={onClick}
    >
      <Icon name={loading ? 'spinner-third' : icon} className={cn('size-[17px]', loading && 'animate-spin')} aria-hidden />
      {!iconOnly && <span aria-hidden>{label}</span>}
    </button>
  );
}

const FORMAT_LABEL: Record<ChatFile['format'], string> = { PDF: 'PDF', DOCX: 'Word' };
const fileUrl = (f: ChatFile) => `/captain/chat/files/${encodeURIComponent(f.id)}`;

interface ViewProps {
  title: string;
  onClose: () => void;
  takeFocus: boolean;
}

/** Documento gerado pelo Assistente em arquivo (PDF e/ou Word, no timbrado do escritório). */
function FileView({
  proposal: p,
  title,
  onClose,
  takeFocus,
  saved,
  onSaved,
}: ViewProps & {
  proposal: FileProposal;
  saved: Record<string, string>;
  onSaved: (key: string, documentId: string) => void;
}) {
  const toast = useToast();
  const navigate = useNavigate();
  const [index, setIndex] = useState(() =>
    Math.max(
      p.files.findIndex((f) => f.format === 'PDF'),
      0,
    ),
  );
  const [busy, setBusy] = useState(false);
  const file = p.files[index];
  const documentOf = (f: ChatFile) => saved[f.id] ?? f.documentId;
  const first = p.files.map(documentOf).find(Boolean);
  // Boletos e assinados já vão sozinhos para os documentos do Orvya.
  const automatic = p.source?.kind === 'CHARGES' || p.source?.kind === 'SIGNATURES';
  if (!file)
    return (
      <>
        <PanelHead title={title} onClose={onClose} />
        <PanelNotice title="O arquivo não está mais disponível." />
      </>
    );
  const download = async () => {
    try {
      await api.download(fileUrl(file), undefined, file.name);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const save = async () => {
    setBusy(true);
    try {
      let last: string | null = null;
      for (const f of p.files) {
        if (documentOf(f)) continue;
        const doc = await api.post<{ id: string }>(`${fileUrl(f)}/save`, {
          matterId: p.matterId ?? undefined,
          contactId: p.contactId ?? undefined,
          title: p.title.slice(0, 190),
        });
        last = doc.id;
        onSaved(f.id, doc.id);
      }
      const id = last;
      toast.success(p.files.length > 1 ? 'Arquivos salvos nos documentos.' : 'Arquivo salvo nos documentos.', {
        action: id ? { label: 'Abrir', onClick: () => navigate(`/app/documents/${id}/edit`) } : undefined,
      });
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <PanelHead title={title} onClose={onClose}>
        {p.files.length > 1 && (
          <div role="group" aria-label="Formato" className="captain-panel-formats">
            {p.files.map((f, n) => (
              <button key={f.id} type="button" aria-pressed={n === index} onClick={() => setIndex(n)}>
                {FORMAT_LABEL[f.format]}
              </button>
            ))}
          </div>
        )}
        {p.files.every(documentOf) && first ? (
          <PanelButton
            icon="check-circle"
            label="Abrir nos documentos"
            onClick={() => navigate(`/app/documents/${first}/edit`)}
          />
        ) : (
          !automatic && (
            <PanelButton icon="folder" label="Salvar nos documentos" loading={busy} onClick={() => void save()} />
          )
        )}
        <PanelButton icon="download" label="Baixar" onClick={() => void download()} />
        <PanelButton
          icon="expand"
          label="Abrir em tela cheia"
          iconOnly
          onClick={() => viewApiFile(fileUrl(file), { name: file.name })}
        />
      </PanelHead>
      <FilePages key={file.id} file={file} takeFocus={takeFocus} onEscape={onClose} />
    </>
  );
}

/** As páginas do arquivo, lidas pela API e desenhadas pelos mesmos leitores do visualizador em tela cheia. */
function FilePages({ file, takeFocus, onEscape }: { file: ChatFile; takeFocus: boolean; onEscape: () => void }) {
  const [loaded, setLoaded] = useState<{ blob: Blob; kind: Kind } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [unreadable, setUnreadable] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const url = fileUrl(file);
  const { name } = file;
  useEffect(() => {
    const controller = new AbortController();
    setError(null);
    setLoaded(null);
    void (async () => {
      try {
        const got = await api.file(url, undefined, name, controller.signal);
        const kind = await kindOf(got.blob, got.name || name, got.type ?? got.blob.type);
        if (!controller.signal.aborted) setLoaded({ blob: got.blob, kind });
      } catch (e) {
        if (!controller.signal.aborted) setError(e);
      }
    })();
    return () => controller.abort();
  }, [url, name, attempt]);

  if (error)
    return (
      <PanelNotice title="Não foi possível abrir o arquivo." detail={errorMessage(error)}>
        <Button size="sm" variant="outline" onClick={() => setAttempt((n) => n + 1)}>
          Tentar de novo
        </Button>
      </PanelNotice>
    );
  if (unreadable || (loaded && loaded.kind !== 'pdf' && loaded.kind !== 'docx'))
    return (
      <PanelNotice title="Não foi possível mostrar este arquivo." detail="Baixe o arquivo para abrir no seu computador." />
    );
  return (
    <div className="captain-panel-pages">
      {!loaded ? (
        <div className="flex size-full items-center justify-center">
          <Spinner label="Carregando o documento…" />
        </div>
      ) : loaded.kind === 'pdf' ? (
        <PdfDocument
          blob={loaded.blob}
          label={name}
          startZoom={1}
          takeFocus={takeFocus}
          onFailed={() => setUnreadable(true)}
        />
      ) : (
        <DocxDocument blob={loaded.blob} label={name} fit onFailed={() => setUnreadable(true)} onEscape={onEscape} />
      )}
    </div>
  );
}

/** Minuta escrita no chat (Markdown): o texto na folha, para ler, copiar, baixar e salvar como documento do Orvya. */
function DraftView({
  proposal: p,
  title,
  onClose,
  documentId,
  onSaved,
}: ViewProps & { proposal: DocumentProposal; documentId: string | null; onSaved: (documentId: string) => void }) {
  const toast = useToast();
  const navigate = useNavigate();
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), COPY_DONE_MS);
    return () => clearTimeout(timer);
  }, [copied]);
  const save = async () => {
    setSaving(true);
    try {
      const doc = await api.post<{ id: string }>('/documents/draft', {
        description: p.title.slice(0, 190),
        contentHtml: markdownToHtml(p.content),
        matterId: p.matterId ?? undefined,
        contactId: p.contactId ?? undefined,
        // A minuta do Assistente só sai em DOCX/PDF limpa, salvo o modelo em branco pedido expressamente.
        origin: 'CAPTAIN',
        blankTemplate: p.blankTemplate === true,
      });
      onSaved(doc.id);
      toast.success('Minuta salva nos documentos.', {
        action: { label: 'Abrir', onClick: () => navigate(`/app/documents/${doc.id}/edit`) },
      });
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };
  const download = () => {
    const name = p.title.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Minuta';
    saveBlob(new Blob([p.content], { type: 'text/markdown;charset=utf-8' }), `${name}.md`);
  };
  return (
    <>
      <PanelHead title={title} onClose={onClose}>
        {documentId ? (
          <PanelButton
            icon="check-circle"
            label="Abrir documento"
            onClick={() => navigate(`/app/documents/${documentId}/edit`)}
          />
        ) : (
          <PanelButton icon="folder" label="Salvar nos documentos" loading={saving} onClick={() => void save()} />
        )}
        <PanelButton icon="download" label="Baixar" onClick={download} />
        <PanelButton
          icon={copied ? 'copy-check' : 'copy'}
          label="Copiar tudo"
          iconOnly
          onClick={() =>
            void copyText(markdownToText(p.content), toast, 'Minuta copiada.').then((ok) => ok && setCopied(true))
          }
        />
      </PanelHead>
      <div className="captain-panel-scroll">
        <article lang="pt-BR" className="captain-panel-text captain-response">
          <MessageResponse mode="static">{p.content}</MessageResponse>
        </article>
      </div>
    </>
  );
}

/** Fontes da pesquisa: o site, o título com o link e o copiar da referência. */
function SourcesView({ sources, title, onClose }: ViewProps & { sources: Source[] }) {
  const toast = useToast();
  const [host, setHost] = useState<string | null>(null);
  const hosts = [...new Set(sources.map((s) => s.host))];
  const numbered = sources.map((source, n) => ({ ...source, n: n + 1 }));
  return (
    <>
      <PanelHead title={title} onClose={onClose} />
      <div className="captain-panel-scroll">
        <div className="captain-panel-sources">
          {hosts.length > 1 && (
            <div role="group" aria-label="Filtrar por site" className="flex flex-wrap gap-2 pb-2">
              {[null, ...hosts].map((h) => (
                <button
                  key={h ?? 'todos'}
                  type="button"
                  aria-pressed={host === h}
                  className="captain-panel-filter"
                  onClick={() => setHost(h)}
                >
                  {h ?? 'Todos'} ({h ? sources.filter((s) => s.host === h).length : sources.length})
                </button>
              ))}
            </div>
          )}
          <ol className="m-0 list-none p-0">
            {numbered
              .filter((s) => !host || s.host === host)
              .map((s) => (
                <li key={s.url} className="captain-panel-source">
                  <span className="text-xs text-muted-foreground">{s.host}</span>
                  <a href={s.url} target="_blank" rel="noopener noreferrer" className="captain-panel-source-title">
                    {s.n}. {s.title}
                  </a>
                  <PanelButton
                    icon="copy"
                    label="Copiar"
                    onClick={() => void copyText(`${s.title}. Disponível em: ${s.url}`, toast, 'Fonte copiada.')}
                  />
                </li>
              ))}
          </ol>
        </div>
      </div>
    </>
  );
}

function PanelNotice({ title, detail, children }: { title: string; detail?: string; children?: ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
      <Icon name="file-slash" size="xl" className="text-muted-foreground" aria-hidden />
      <p className="m-0 text-sm font-semibold">{title}</p>
      {detail && <p className="m-0 max-w-sm text-sm text-muted-foreground">{detail}</p>}
      {children}
    </div>
  );
}
