import {
  createContext,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import { cn } from '@orvya/ui/lib/utils';
import { useCaptainFeature } from '../api';
import type { CaptainChatPrefill } from '../CaptainChatButton';
import type { ChatMention } from '../chat/api';
import { CaptainMark } from '../icons';
import { pageContext, type PageContext } from './pageContext';

/**
 * Assistente do Assistente no formato do Breeze do HubSpot (16/12/2026, a pedido do dono): o mesmo chat em três modos, que a
 * pessoa troca pelo botão de layout do painel e que fica guardado no navegador.
 * - Barra lateral: um cartão de 400 px colado ao menu, que empurra a página (ela continua usável ao lado).
 * - Flutuante: uma janela sobre a página, no canto inferior esquerdo; arrasta pelo topo e redimensiona pelos 4 cantos.
 * - Tela cheia: a página /app/captain, com o menu de conversas à esquerda.
 *
 * A conversa é uma instância só nos três modos: ela é desenhada num nó fixo (portal) que muda de moldura. Trocar de modo,
 * fechar o painel ou mudar de página não interrompe a resposta que está chegando nem apaga o texto da caixa.
 */

export type CaptainMode = 'side' | 'floating' | 'full';

/** O que abrir no chat: um item citado, uma habilidade, uma pergunta já enviada, a lista de "@" ou o histórico. */
export interface CaptainRequest {
  prefill?: CaptainChatPrefill;
  /** Envia esta pergunta numa conversa nova (a caixa compacta, as sugestões da página). */
  send?: string;
  /** Itens citados na pergunta enviada (ex.: o processo da página aberta). */
  mentions?: ChatMention[];
  /** Aplica a habilidade (as instantâneas já enviam) numa conversa nova. */
  skill?: string;
  /** Abre a lista de "@" numa conversa nova (Escolher processo ou cliente). */
  picker?: 'mention';
  /** Abre o histórico de conversas. */
  view?: 'history';
}

export interface CaptainRequestEnvelope extends CaptainRequest {
  id: number;
}

interface OpenOptions extends CaptainRequest {
  mode?: CaptainMode;
  /** Abre aquela conversa (null: uma nova) antes de mostrar o painel. */
  chat?: string | null;
  /** Volta a barra lateral à largura padrão, sem a que a pessoa ajustou pela alça. */
  resetWidth?: boolean;
}

interface PublicContext {
  /** O chat do Assistente está ligado no escritório e a pessoa pode vê-lo. */
  available: boolean;
  mode: CaptainMode;
  /** Painel à vista (barra lateral ou flutuante) ou a tela cheia aberta. */
  open: boolean;
  /** Conversa em andamento; null numa conversa nova. */
  chatId: string | null;
  openCaptain: (request?: OpenOptions) => void;
  close: () => void;
  toggle: () => void;
  setMode: (mode: CaptainMode) => void;
}

interface InternalContext extends PublicContext {
  /** Modo em que a conversa está desenhada agora (a tela cheia vale enquanto a página dela está aberta). */
  shownMode: CaptainMode;
  panelOpen: boolean;
  onFullRoute: boolean;
  setChatId: (id: string | null, opts?: { replace?: boolean }) => void;
  syncFromRoute: (id: string | null) => void;
  request: CaptainRequestEnvelope | null;
  clearRequest: () => void;
  node: HTMLDivElement | null;
  /** Muda a cada abertura do painel: a caixa recebe o foco. */
  focusKey: number;
  /** Muda a cada pedido de largura padrão da barra lateral. */
  widthKey: number;
}

const Ctx = createContext<InternalContext | null>(null);

/** A tela cheia (o mesmo caminho de CAPTAIN_CHAT_PATH, repetido aqui para os dois arquivos não se importarem em círculo). */
const CAPTAIN_CHAT_PATH = '/app/captain';

const MODE_KEY = 'orvya.captain.mode';
const CHAT_KEY = 'orvya.captain.chat';
const FLOAT_KEY = 'orvya.captain.floating';
const OPEN_KEY = 'orvya.captain.open';

const CaptainChat = lazy(() => import('../chat/CaptainChat'));

function readMode(): CaptainMode {
  try {
    const v = localStorage.getItem(MODE_KEY);
    return v === 'floating' || v === 'full' || v === 'side' ? v : 'side';
  } catch {
    return 'side';
  }
}

function readChat(): string | null {
  try {
    return sessionStorage.getItem(CHAT_KEY) || null;
  } catch {
    return null;
  }
}

/** O painel estava aberto nesta aba: atualizar a página volta a ele, com a conversa e a resposta em curso. */
function readOpen(): boolean {
  try {
    return sessionStorage.getItem(OPEN_KEY) === '1';
  } catch {
    return false;
  }
}

const isFullPath = (pathname: string) =>
  pathname === CAPTAIN_CHAT_PATH || pathname.startsWith(`${CAPTAIN_CHAT_PATH}/`);

export function CaptainAssistantProvider({ children }: { children: ReactNode }) {
  const feature = useCaptainFeature('copilot');
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const onFullRoute = isFullPath(pathname);

  const [mode, setModeState] = useState<CaptainMode>(readMode);
  const [open, setOpen] = useState(readOpen);
  const [started, setStarted] = useState(open);
  useEffect(() => {
    try {
      if (open) sessionStorage.setItem(OPEN_KEY, '1');
      else sessionStorage.removeItem(OPEN_KEY);
    } catch {
      /* navegação privada */
    }
  }, [open]);
  const [chatId, setChatIdState] = useState<string | null>(readChat);
  const [request, setRequest] = useState<CaptainRequestEnvelope | null>(null);
  const [focusKey, setFocusKey] = useState(0);
  const [widthKey, setWidthKey] = useState(0);
  const [node] = useState<HTMLDivElement | null>(() => {
    if (typeof document === 'undefined') return null;
    const el = document.createElement('div');
    el.className = 'captain-breeze-node';
    return el;
  });

  // Página de onde a pessoa veio, para onde a tela cheia volta ao fechar ou ao trocar para a barra lateral.
  const lastPath = useRef('/app/workspace');
  /** A mesma página, para o contexto das mensagens; nula quando a pessoa entrou no app direto pela tela cheia. */
  const lastPage = useRef<{ pathname: string; search: string } | null>(null);
  useEffect(() => {
    if (onFullRoute) return;
    lastPath.current = `${pathname}${search}`;
    lastPage.current = { pathname, search };
  }, [onFullRoute, pathname, search]);

  // A página na hora de cada envio (e não a de quando a conversa começou): a aberta ao lado do chat ou, na tela cheia, a
  // de onde a pessoa veio, com a atividade que ela tiver aberto por cima do chat.
  const location = useRef({ pathname, search, onFullRoute });
  location.current = { pathname, search, onFullRoute };
  const getPage = useCallback((): PageContext | null => {
    const now = location.current;
    if (!now.onFullRoute) return pageContext(now.pathname, now.search);
    const activity = new URLSearchParams(now.search).get('activity');
    const from = lastPage.current ?? (activity ? { pathname: '/app', search: '' } : null);
    if (!from) return null;
    const params = new URLSearchParams(from.search);
    if (activity) params.set('activity', activity);
    return pageContext(from.pathname, params.toString(), true);
  }, []);

  const onFullRef = useRef(onFullRoute);
  onFullRef.current = onFullRoute;
  const chatIdRef = useRef(chatId);
  chatIdRef.current = chatId;
  const modeRef = useRef(mode);
  modeRef.current = mode;

  const persistChat = (id: string | null) => {
    try {
      if (id) sessionStorage.setItem(CHAT_KEY, id);
      else sessionStorage.removeItem(CHAT_KEY);
    } catch {
      /* navegação privada */
    }
  };

  const setChatId = useCallback(
    (id: string | null, opts?: { replace?: boolean }) => {
      chatIdRef.current = id;
      setChatIdState(id);
      persistChat(id);
      if (onFullRef.current) navigate(`${CAPTAIN_CHAT_PATH}${id ? `/${id}` : ''}`, { replace: opts?.replace });
    },
    [navigate],
  );

  const syncFromRoute = useCallback((id: string | null) => {
    setStarted(true);
    if (chatIdRef.current === id) return;
    chatIdRef.current = id;
    setChatIdState(id);
    persistChat(id);
  }, []);

  const persistMode = (next: CaptainMode) => {
    modeRef.current = next;
    setModeState(next);
    try {
      localStorage.setItem(MODE_KEY, next);
    } catch {
      /* navegação privada */
    }
  };

  const setMode = useCallback(
    (next: CaptainMode) => {
      persistMode(next);
      setStarted(true);
      if (next === 'full') {
        setOpen(false);
        if (!onFullRef.current)
          navigate(`${CAPTAIN_CHAT_PATH}${chatIdRef.current ? `/${chatIdRef.current}` : ''}`);
      } else {
        setOpen(true);
        setFocusKey((k) => k + 1);
        if (onFullRef.current) navigate(lastPath.current);
      }
    },
    [navigate],
  );

  const openCaptain = useCallback(
    (opts: OpenOptions = {}) => {
      const { mode: wanted, chat, resetWidth, ...req } = opts;
      if (resetWidth) {
        saveSideWidth(SIDE_DEFAULT);
        setWidthKey((k) => k + 1);
      }
      if (wanted) persistMode(wanted);
      if (chat !== undefined && chat !== chatIdRef.current) {
        chatIdRef.current = chat;
        setChatIdState(chat);
        persistChat(chat);
      }
      const target = wanted ?? modeRef.current;
      const asks = Object.keys(req).length > 0;
      const fresh = !!(req.prefill || req.send !== undefined || req.skill || req.picker);
      setStarted(true);
      if (asks) setRequest({ ...req, id: Date.now() });
      setFocusKey((k) => k + 1);
      if (target === 'full') {
        setOpen(false);
        const id = fresh ? null : chatIdRef.current;
        navigate(`${CAPTAIN_CHAT_PATH}${id ? `/${id}` : ''}`);
      } else {
        setOpen(true);
        if (onFullRef.current) navigate(lastPath.current);
      }
    },
    [navigate],
  );

  const close = useCallback(() => {
    if (onFullRef.current) navigate(lastPath.current);
    else setOpen(false);
  }, [navigate]);

  const panelOpen = open && !onFullRoute && mode !== 'full';
  const toggle = useCallback(() => {
    if (onFullRef.current || panelOpen) close();
    else openCaptain();
  }, [close, openCaptain, panelOpen]);

  const clearRequest = useCallback(() => setRequest(null), []);

  const value = useMemo<InternalContext>(
    () => ({
      available: feature.visible,
      mode,
      open: panelOpen || onFullRoute,
      openCaptain,
      close,
      toggle,
      setMode,
      shownMode: onFullRoute ? 'full' : mode === 'full' ? 'side' : mode,
      panelOpen,
      onFullRoute,
      chatId,
      setChatId,
      syncFromRoute,
      request,
      clearRequest,
      node,
      focusKey,
      widthKey,
    }),
    [
      feature.visible,
      mode,
      panelOpen,
      onFullRoute,
      openCaptain,
      close,
      toggle,
      setMode,
      chatId,
      setChatId,
      syncFromRoute,
      request,
      clearRequest,
      node,
      focusKey,
      widthKey,
    ],
  );

  return (
    <Ctx.Provider value={value}>
      {children}
      {/* Na página do Assistente desenha mesmo desligado: o chat mostra o aviso e o caminho para as configurações. */}
      {(feature.visible || onFullRoute) && started && node && (
        <>
          {createPortal(
            <Suspense fallback={null}>
              <CaptainChat
                mode={value.shownMode}
                shown={value.open}
                chatId={chatId}
                onChatId={setChatId}
                request={request}
                onRequestDone={clearRequest}
                getPage={getPage}
                focusKey={focusKey}
                onMode={setMode}
                onClose={close}
              />
            </Suspense>,
            node,
          )}
          {feature.visible && panelOpen && mode === 'floating' && <FloatingHost />}
        </>
      )}
    </Ctx.Provider>
  );
}

function useInternal() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useCaptainAssistant fora do CaptainAssistantProvider');
  return ctx;
}

/** Abrir, fechar e trocar o modo do assistente do Assistente de qualquer tela do app. */
export function useCaptainAssistant(): PublicContext {
  return useInternal();
}

/** Igual a useCaptainAssistant, mas sem erro fora do provider (telas que também aparecem sem o AppShell). */
export function useOptionalCaptainAssistant(): PublicContext | null {
  return useContext(Ctx);
}

export function useCaptainAssistantRoute() {
  const { syncFromRoute, openCaptain } = useInternal();
  return { syncFromRoute, openCaptain };
}

/** Moldura onde a conversa aparece: o nó fixo do chat entra aqui enquanto ela está montada. */
function Host({ className }: { className?: string }) {
  const { node } = useInternal();
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const host = ref.current;
    if (!host || !node) return;
    host.appendChild(node);
    return () => {
      if (node.parentNode === host) host.removeChild(node);
    };
  }, [node]);
  return <div ref={ref} className={cn('captain-breeze-host', className)} />;
}

/**
 * Largura da barra lateral, ajustável arrastando a alça da borda direita, como o menu da tela cheia (17/12/2026, pedido
 * do dono): entre 360 e 720 px, 400 px de partida. Fica no navegador; duplo clique na alça volta ao padrão.
 */
const SIDE_MIN = 360;
const SIDE_MAX = 720;
const SIDE_DEFAULT = 400;
const SIDE_KEY = 'orvya.captain.side.width';

const clampSide = (w: number) => Math.min(SIDE_MAX, Math.max(SIDE_MIN, Math.round(w)));

function readSideWidth(): number {
  try {
    const v = Number(localStorage.getItem(SIDE_KEY));
    return v ? clampSide(v) : SIDE_DEFAULT;
  } catch {
    return SIDE_DEFAULT;
  }
}

function saveSideWidth(w: number) {
  try {
    if (w === SIDE_DEFAULT) localStorage.removeItem(SIDE_KEY);
    else localStorage.setItem(SIDE_KEY, String(w));
  } catch {
    /* navegação privada */
  }
}

/**
 * Alça vertical à direita da borda da barra lateral, no mesmo desenho da alça do menu da tela cheia: aparece com o
 * ponteiro sobre o Assistente e só ela arrasta. Pelo teclado, as setas para os lados mudam de 16 em 16 px.
 */
function SideResizer({
  width,
  onWidth,
  onResizing,
}: {
  width: number;
  onWidth: (width: number) => void;
  onResizing: (resizing: boolean) => void;
}) {
  const start = useRef<{ x: number; w: number } | null>(null);
  const last = useRef(width);
  last.current = width;
  const finish = () => {
    if (!start.current) return;
    start.current = null;
    onResizing(false);
    saveSideWidth(last.current);
  };
  return (
    <div className="captain-breeze-dock-resizer">
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Largura do Assistente"
        aria-valuemin={SIDE_MIN}
        aria-valuemax={SIDE_MAX}
        aria-valuenow={width}
        tabIndex={0}
        title="Arraste para ajustar a largura (duplo clique volta ao padrão)"
        className="captain-breeze-nav-grip"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          start.current = { x: e.clientX, w: width };
          onResizing(true);
        }}
        onPointerMove={(e) => {
          if (!start.current) return;
          // Guarda já a largura nova: o soltar pode chegar antes de a barra redesenhar com ela.
          const next = clampSide(start.current.w + e.clientX - start.current.x);
          last.current = next;
          onWidth(next);
        }}
        onPointerUp={finish}
        onPointerCancel={finish}
        onLostPointerCapture={finish}
        onDoubleClick={() => {
          onWidth(SIDE_DEFAULT);
          saveSideWidth(SIDE_DEFAULT);
        }}
        onKeyDown={(e) => {
          const step = e.key === 'ArrowLeft' ? -16 : e.key === 'ArrowRight' ? 16 : 0;
          if (!step) return;
          e.preventDefault();
          const next = clampSide(width + step);
          onWidth(next);
          saveSideWidth(next);
        }}
      />
    </div>
  );
}

/**
 * Barra lateral: 400 px (ajustáveis pela alça, de 360 a 720 px) entre o menu e a página, colada às bordas (sem margem, a
 * pedido do dono em 17/12/2026), com uma linha separando da página. Fica presa abaixo do cabeçalho enquanto a página
 * rola; no celular cobre a tela.
 */
export function CaptainSideDock() {
  const { panelOpen, mode, available, widthKey } = useInternal();
  const [width, setWidth] = useState(readSideWidth);
  // O botão do cabeçalho pede a largura padrão, já gravada: a barra a relê, também quando já está aberta.
  useLayoutEffect(() => setWidth(readSideWidth()), [widthKey]);
  const [resizing, setResizing] = useState(false);
  if (!available || !panelOpen || mode !== 'side') return null;
  return (
    <aside
      aria-label="Assistente"
      data-resizing={resizing ? '' : undefined}
      style={{ '--captain-side-w': `${width}px` } as CSSProperties}
      className="captain-breeze-dock sticky top-[calc(var(--shell-header-h)+var(--shell-top-offset))] z-30 h-[calc(100dvh-var(--shell-header-h)-var(--shell-top-offset))] w-(--captain-side-w) shrink-0 self-start border-r border-border max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:w-auto max-md:border-r-0"
    >
      <Host className="h-full bg-background" />
      <SideResizer width={width} onWidth={setWidth} onResizing={setResizing} />
    </aside>
  );
}

interface FloatRect {
  x: number;
  y: number | null;
  w: number;
  h: number;
}

const MIN_W = 340;
const MIN_H = 420;

function readFloat(): FloatRect {
  try {
    const v = JSON.parse(localStorage.getItem(FLOAT_KEY) ?? 'null') as FloatRect | null;
    if (v && typeof v.x === 'number' && typeof v.w === 'number' && typeof v.h === 'number') return v;
  } catch {
    /* valor antigo ou navegação privada */
  }
  return { x: 8, y: null, w: 400, h: 680 };
}

/** Flutuante: janela sobre a página (por cima do menu, como no HubSpot), arrastável pelo topo e redimensionável. */
function FloatingHost() {
  const [rect, setRect] = useState<FloatRect>(readFloat);
  const [, setViewport] = useState(0);
  useEffect(() => {
    const onResize = () => setViewport((n) => n + 1);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const drag = useRef<{
    edge: string | null;
    sx: number;
    sy: number;
    start: { left: number; top: number; width: number; height: number };
  } | null>(null);
  const box = useRef<HTMLDivElement>(null);

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const h = Math.min(rect.h, vh - 16);
  const w = Math.min(rect.w, vw - 16);
  const top = Math.min(Math.max(0, rect.y ?? vh - h - 8), Math.max(0, vh - 60));
  const left = Math.min(Math.max(0, rect.x), Math.max(0, vw - 120));

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    const edge = target.closest<HTMLElement>('[data-resize]')?.dataset.resize ?? null;
    const handle = target.closest('[data-captain-drag]');
    if (!edge && (!handle || target.closest('button, a, input, textarea, [role=menuitem]'))) return;
    if (e.button !== 0) return;
    drag.current = { edge, sx: e.clientX, sy: e.clientY, start: { left, top, width: w, height: h } };
    box.current?.setPointerCapture(e.pointerId);
    e.preventDefault();
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.sx;
    const dy = e.clientY - d.sy;
    let { left: l, top: t, width: ww, height: hh } = d.start;
    if (!d.edge) {
      l += dx;
      t += dy;
    } else {
      if (d.edge.includes('r')) ww += dx;
      if (d.edge.includes('l')) {
        ww -= dx;
        l += dx;
      }
      if (d.edge.includes('b')) hh += dy;
      if (d.edge.includes('t')) {
        hh -= dy;
        t += dy;
      }
    }
    ww = Math.max(MIN_W, ww);
    hh = Math.max(MIN_H, hh);
    setRect({ x: Math.round(l), y: Math.round(t), w: Math.round(ww), h: Math.round(hh) });
  };
  const onPointerUp = () => {
    if (!drag.current) return;
    drag.current = null;
    setRect((r) => {
      try {
        localStorage.setItem(FLOAT_KEY, JSON.stringify(r));
      } catch {
        /* navegação privada */
      }
      return r;
    });
  };

  return createPortal(
    <div
      ref={box}
      role="dialog"
      aria-label="Assistente"
      data-floating=""
      // Sobre o canto do balão do suporte: ele sai enquanto a janela estiver ali (captain-conversation.css).
      data-over-support={left + w > vw - 84 && top + h > vh - 84 ? '' : undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      style={{ left, top, width: w, height: h }}
      className="captain-breeze-floating fixed z-50 max-md:inset-2! max-md:h-auto! max-md:w-auto!"
    >
      <Host className="captain-breeze-card h-full" />
      {(['tl', 'tr', 'bl', 'br'] as const).map((edge) => (
        <span
          key={edge}
          aria-hidden
          data-resize={edge}
          className={cn(
            'absolute z-10 size-3.5 max-md:hidden',
            edge === 'tl' && 'top-0 left-0 cursor-nwse-resize',
            edge === 'tr' && 'top-0 right-0 cursor-nesw-resize',
            edge === 'bl' && 'bottom-0 left-0 cursor-nesw-resize',
            edge === 'br' && 'right-0 bottom-0 cursor-nwse-resize',
          )}
        />
      ))}
    </div>,
    document.body,
  );
}

/** Tela cheia: a página /app/captain ocupando a área toda, sem margem (17/12/2026). */
export function CaptainFullHost() {
  return (
    <div
      data-full-bleed
      className="h-[calc(100dvh-var(--shell-header-h)-var(--shell-top-offset))] min-h-[480px] bg-background"
    >
      <Host className="h-full bg-background" />
    </div>
  );
}

/** Botão do Assistente ao lado da pesquisa do cabeçalho, como o do Breeze ao lado da busca do HubSpot. */
export function CaptainHeaderToggle({ className }: { className?: string }) {
  const ctx = useContext(Ctx);
  if (!ctx?.available) return null;
  return (
    <button
      type="button"
      title="Assistente"
      aria-label="Assistente"
      aria-pressed={ctx.open}
      onClick={ctx.toggle}
      className={cn('captain-breeze-toggle', className)}
    >
      <CaptainMark size={18} className="captain-breeze-pill-mark" />
    </button>
  );
}
