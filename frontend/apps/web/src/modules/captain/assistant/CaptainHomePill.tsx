import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { useLocation } from 'react-router-dom';
import { Icon, IconButton, useToast } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { date } from '@/lib/format';
import { usePageSuggestions } from './suggestions';
import { useCaptainAssistant } from './CaptainAssistant';
import { Glyph, SolidMark } from './glyphs';
import { setPillDock, setPillHidden, usePillDock, usePillHidden, type PillDock } from './pillPrefs';
import { useChats } from '../chat/api';

/** Botões só de ícone no padrão do app, sem fundo: o hover só escurece o ícone (como no topo do chat). */
const TOOL =
  'no-fill text-muted-foreground hover:bg-transparent! hover:text-foreground aria-expanded:bg-transparent! aria-expanded:text-foreground';

/** Duração da saída da caixa maior (a entrada fica no CSS, .captain-breeze-mini). */
const CLOSE_MS = 180;

const DOCKS: PillDock[] = ['left', 'center', 'right'];

/** "39m atrás", como no histórico da barra do HubSpot. */
function ago(v: string | null): string {
  if (!v) return '';
  const diff = (Date.now() - new Date(v).getTime()) / 1000;
  if (!Number.isFinite(diff)) return '';
  if (diff < 60) return 'agora';
  if (diff < 3600) return `${Math.floor(diff / 60)}m atrás`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h atrás`;
  if (diff < 86400 * 30) return `${Math.floor(diff / 86400)}d atrás`;
  return date(v);
}

/**
 * Barra do Assistente no rodapé de todas as páginas do app, no formato da barra "Faça qualquer pergunta" do HubSpot
 * (17/12/2026): branca, com a borda em degradê, o botão de abrir no painel à esquerda e, à direita, novo chat (com uma
 * conversa em andamento), histórico ("Chats recentes") e o menu ⋮ ("Ocultar barra inferior"). A alça de cima arrasta a
 * barra para a esquerda, o centro ou a direita. Ao clicar no campo ela cresce até a caixa maior com as sugestões da página;
 * enviar abre o painel já com a pergunta. Some com o painel aberto. O espaço reservado no fim da página evita que ela cubra
 * o último item (menos nas páginas de altura total, que não rolam).
 */
export function CaptainHomePill() {
  const { pathname } = useLocation();
  const assistant = useCaptainAssistant();
  const hidden = usePillHidden();
  if (!assistant.available || assistant.open || hidden) return null;
  return (
    <>
      <div aria-hidden className="captain-breeze-pill-spacer h-16 shrink-0" />
      <PillBody pathname={pathname} />
    </>
  );
}

function PillBody({ pathname }: { pathname: string }) {
  const { openCaptain, chatId } = useCaptainAssistant();
  const toast = useToast();
  const dock = usePillDock();
  /** Fechada (barra), aberta (caixa maior) ou saindo (a caixa encolhe antes de a barra voltar). */
  const [state, setState] = useState<'pill' | 'open' | 'closing'>('pill');
  const expanded = state !== 'pill';
  /** Menu aberto acima da barra: o histórico ou o ⋮. */
  const [menu, setMenu] = useState<'history' | 'more' | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const setExpanded = (open: boolean) => {
    clearTimeout(closeTimer.current);
    if (open) return setState('open');
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return setState('pill');
    setState((s) => (s === 'pill' ? s : 'closing'));
    closeTimer.current = setTimeout(() => setState('pill'), CLOSE_MS);
  };
  useEffect(() => () => clearTimeout(closeTimer.current), []);
  // Mudou de página: a caixa volta a ser barra, sem animação, e os menus fecham.
  useEffect(() => {
    clearTimeout(closeTimer.current);
    setState('pill');
    setMenu(null);
  }, [pathname]);
  const [text, setText] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const bar = useRef<HTMLDivElement>(null);

  // Sugestões da página aberta (num processo, sobre aquele processo; num contato, sobre aquele cliente…).
  const suggestions = usePageSuggestions();

  useEffect(() => {
    if (state !== 'open') return;
    field.current?.focus({ preventScroll: true });
    const onDown = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setExpanded(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  // Menus da barra: fecham com um clique fora ou com Esc.
  useEffect(() => {
    if (!menu) return;
    const onDown = (e: PointerEvent) => {
      if (bar.current && !bar.current.contains(e.target as Node)) setMenu(null);
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') setMenu(null);
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menu]);

  // ---------- arrastar pela alça ----------

  /** Posição da barra enquanto é arrastada e a vaga (esquerda, centro ou direita) mais próxima. */
  const [drag, setDrag] = useState<{ x: number; y: number; target: PillDock } | null>(null);
  const dragRef = useRef(drag);
  dragRef.current = drag;
  const grab = useRef<{ dx: number; dy: number } | null>(null);
  const zones = useRef<Record<PillDock, HTMLDivElement | null>>({ left: null, center: null, right: null });
  /** De onde a barra foi solta: ela desliza dali até a vaga. */
  const dropFrom = useRef<{ x: number; y: number } | null>(null);

  const nearest = (centerX: number): PillDock => {
    let best: PillDock = dragRef.current?.target ?? dock;
    let bestDistance = Infinity;
    for (const z of DOCKS) {
      const r = zones.current[z]?.getBoundingClientRect();
      if (!r) continue;
      const d = Math.abs(r.left + r.width / 2 - centerX);
      if (d < bestDistance) {
        bestDistance = d;
        best = z;
      }
    }
    return best;
  };

  const startDrag = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    const r = bar.current?.getBoundingClientRect();
    if (!r) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    grab.current = { dx: e.clientX - r.left, dy: e.clientY - r.top };
    setMenu(null);
    setDrag({ x: r.left, y: r.top, target: dock });
  };
  const moveDrag = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (!grab.current) return;
    const x = e.clientX - grab.current.dx;
    const y = e.clientY - grab.current.dy;
    const width = bar.current?.offsetWidth ?? 0;
    setDrag({ x, y, target: nearest(x + width / 2) });
  };
  const endDrag = (save: boolean) => {
    if (!grab.current) return;
    grab.current = null;
    const d = dragRef.current;
    if (d) dropFrom.current = { x: d.x, y: d.y };
    setDrag(null);
    if (save && d) setPillDock(d.target);
  };
  // Fim do arraste também pela janela (o ponteiro pode ser solto fora da alça sem a captura) e Esc cancela.
  const dragging = !!drag;
  useEffect(() => {
    if (!dragging) return;
    const onUp = () => endDrag(true);
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') endDrag(false);
    };
    window.addEventListener('pointerup', onUp);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('keydown', onKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragging]);
  const onGripKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = DOCKS[Math.max(0, Math.min(DOCKS.length - 1, DOCKS.indexOf(dock) + step))];
    if (next !== dock) {
      const r = bar.current?.getBoundingClientRect();
      if (r) dropFrom.current = { x: r.left, y: r.top };
      setPillDock(next);
    }
  };

  // Solta: a barra desliza de onde estava até a vaga escolhida.
  useLayoutEffect(() => {
    const from = dropFrom.current;
    const el = bar.current;
    if (!from || !el || drag) return;
    dropFrom.current = null;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return;
    const r = el.getBoundingClientRect();
    el.animate?.(
      [{ transform: `translate(${from.x - r.left}px, ${from.y - r.top}px)` }, { transform: 'none' }],
      { duration: 240, easing: 'cubic-bezier(0.2, 0.9, 0.25, 1)' },
    );
  }, [drag, dock]);

  // ---------- ações ----------

  /** Com "Novo chat" a caixa maior começa uma conversa nova; pelo campo vazio, também (não há conversa em andamento). */
  const send = () => {
    const value = text.trim();
    if (!value) return;
    setText('');
    setExpanded(false);
    openCaptain({ send: value });
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      send();
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      setExpanded(false);
    }
  };
  const hide = () => {
    setMenu(null);
    setPillHidden(true);
    toast.info('Barra do Assistente oculta. Para mostrar de novo, use o menu do seu perfil.');
  };

  const continuing = !!chatId;

  if (!expanded)
    return (
      <>
        {drag &&
          DOCKS.map((z) => (
            <div
              key={z}
              aria-hidden
              ref={(el) => {
                zones.current[z] = el;
              }}
              data-dock={z}
              data-active={drag.target === z ? '' : undefined}
              className="captain-pill-pos captain-bar-zone"
            />
          ))}
        <div
          ref={bar}
          data-dock={dock}
          data-dragging={drag ? '' : undefined}
          style={drag ? { left: drag.x, top: drag.y } : undefined}
          className="captain-pill-pos captain-breeze captain-bar"
        >
          <button
            type="button"
            className="captain-bar-grip"
            aria-label="Mover a barra do Assistente (setas para os lados)"
            title="Arraste para mover"
            onPointerDown={startDrag}
            onPointerMove={moveDrag}
            onPointerUp={() => endDrag(true)}
            onPointerCancel={() => endDrag(false)}
            onKeyDown={onGripKey}
          />
          <button
            type="button"
            className="captain-bar-lead"
            aria-label="Abrir o Assistente no painel"
            title="Abrir no painel"
            onClick={() => openCaptain()}
          >
            {/* Selo do Assistente: a marca em branco num círculo com o degradê dele e um brilho (sparkles) no canto. */}
            <span className="captain-bar-lead-mark">
              <span className="captain-bar-avatar">
                <SolidMark size={20} spark={false} />
                <svg viewBox="0 0 24 24" aria-hidden className="captain-bar-avatar-spark">
                  <path d="M10 2.5c.4 0 .7.3.8.7l.9 4.1a3 3 0 0 0 2.3 2.3l4.1.9c.4.1.7.4.7.8s-.3.7-.7.8l-4.1.9a3 3 0 0 0-2.3 2.3l-.9 4.1c-.1.4-.4.7-.8.7s-.7-.3-.8-.7l-.9-4.1a3 3 0 0 0-2.3-2.3l-4.1-.9c-.4-.1-.7-.4-.7-.8s.3-.7.7-.8l4.1-.9a3 3 0 0 0 2.3-2.3l.9-4.1c.1-.4.4-.7.8-.7Z" />
                  <path d="M19 1.5c.2 0 .4.1.4.3l.4 1.6c.1.4.4.7.8.8l1.6.4c.2 0 .3.2.3.4s-.1.4-.3.4l-1.6.4c-.4.1-.7.4-.8.8l-.4 1.6c0 .2-.2.3-.4.3s-.4-.1-.4-.3l-.4-1.6c-.1-.4-.4-.7-.8-.8l-1.6-.4c-.2 0-.3-.2-.3-.4s.1-.4.3-.4l1.6-.4c.4-.1.7-.4.8-.8l.4-1.6c0-.2.2-.3.4-.3Z" />
                </svg>
              </span>
            </span>
            <span className="captain-bar-lead-expand">
              <Glyph name="expand" size={16} />
            </span>
          </button>
          {continuing ? (
            <button type="button" className="captain-bar-text" data-continue="" onClick={() => openCaptain()}>
              Continuar o chat
            </button>
          ) : (
            <button type="button" className="captain-bar-text" onClick={() => setExpanded(true)}>
              Faça qualquer pergunta
            </button>
          )}
          {continuing && (
            <button
              type="button"
              className="captain-bar-tool"
              aria-label="Novo chat"
              title="Novo chat"
              onClick={() => setExpanded(true)}
            >
              <Glyph name="pencil" size={16} />
            </button>
          )}
          <button
            type="button"
            className="captain-bar-tool"
            aria-label="Chats recentes"
            title="Chats recentes"
            aria-expanded={menu === 'history'}
            onClick={() => setMenu((m) => (m === 'history' ? null : 'history'))}
          >
            <Glyph name="history" size={16} />
          </button>
          <button
            type="button"
            className="captain-bar-tool"
            aria-label="Mais opções"
            title="Mais opções"
            aria-haspopup="menu"
            aria-expanded={menu === 'more'}
            onClick={() => setMenu((m) => (m === 'more' ? null : 'more'))}
          >
            <Glyph name="dots" size={18} />
          </button>
          {menu === 'history' && (
            <RecentChats
              current={chatId}
              onOpen={(id) => {
                setMenu(null);
                openCaptain({ chat: id });
              }}
            />
          )}
          {menu === 'more' && (
            <div role="menu" aria-label="Mais opções" className="captain-bar-pop captain-bar-pop-menu">
              <button type="button" role="menuitem" autoFocus className="captain-bar-pop-item" onClick={hide}>
                <Glyph name="eyeOff" size={16} />
                <span>Ocultar barra inferior</span>
              </button>
            </div>
          )}
        </div>
      </>
    );

  return (
    <div
      ref={box}
      data-state={state}
      data-dock={dock}
      className={cn('captain-pill-pos captain-breeze captain-breeze-mini')}
    >
      {suggestions.length > 0 && (
        <div className="captain-breeze-suggested">
          {suggestions.map((item) => (
            <button
              key={item.key}
              type="button"
              className="captain-breeze-suggestion"
              onClick={() => {
                setExpanded(false);
                openCaptain(item.request);
              }}
            >
              <Glyph name="forward" size={15} />
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      )}
      <div>
        <button
          type="button"
          className="captain-breeze-scope"
          onClick={() => {
            setExpanded(false);
            openCaptain({ picker: 'mention' });
          }}
        >
          <Glyph name="folder" size={14} />
          <span>Escolher processo ou cliente</span>
        </button>
        <div className="captain-breeze-mini-box">
          <textarea
            ref={field}
            rows={1}
            value={text}
            aria-label="Pergunte ao Assistente"
            placeholder="Pergunte ao Assistente ou @mencione"
            onChange={(e) => {
              setText(e.target.value);
              e.target.style.height = 'auto';
              e.target.style.height = `${Math.min(160, e.target.scrollHeight)}px`;
            }}
            onKeyDown={onKeyDown}
          />
          <div className="captain-breeze-mini-row">
            <IconButton
              size="icon-sm"
              variant="ghost"
              label="Abrir no painel"
              className={TOOL}
              onClick={() => {
                setExpanded(false);
                if (text.trim()) send();
                else openCaptain({ chat: null });
              }}
            >
              <Icon name="expand" size="sm" aria-hidden />
            </IconButton>
            <span className="flex-1" />
            <button
              type="button"
              className="captain-breeze-send"
              title="Enviar"
              aria-label="Enviar"
              disabled={!text.trim()}
              onClick={send}
            >
              <Glyph name="up" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** "Chats recentes": as últimas conversas, a mais recente primeiro; clicar abre a conversa no painel. */
function RecentChats({ current, onOpen }: { current: string | null; onOpen: (id: string) => void }) {
  const chats = useChats('');
  const list = [...(chats.data ?? [])]
    .sort((a, b) => (b.lastMessageAt ?? b.createdAt ?? '').localeCompare(a.lastMessageAt ?? a.createdAt ?? ''))
    .slice(0, 6);
  return (
    <div className="captain-bar-pop captain-bar-pop-history" role="dialog" aria-label="Chats recentes">
      <h3>Chats recentes</h3>
      {chats.isPending && <p className="captain-bar-pop-empty">Carregando…</p>}
      {chats.isError && !chats.data && <p className="captain-bar-pop-empty">Não foi possível carregar os chats.</p>}
      {chats.data && !list.length && <p className="captain-bar-pop-empty">Seus chats com o Assistente aparecem aqui.</p>}
      {list.length > 0 && (
        <ul>
          {list.map((chat) => (
            <li key={chat.id}>
              <button
                type="button"
                className="captain-bar-pop-item"
                aria-current={chat.id === current ? 'true' : undefined}
                onClick={() => onOpen(chat.id)}
              >
                <Glyph name="message" size={16} />
                <span className="captain-bar-pop-title">{chat.title || 'Conversa sem título'}</span>
                <span className="captain-bar-pop-time">{ago(chat.lastMessageAt ?? chat.createdAt)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
