import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useLocation } from 'react-router-dom';
import { Icon, IconButton } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { usePageSuggestions } from './suggestions';
import { useCaptainAssistant } from './CaptainAssistant';
import { CaptainMark } from '../icons';
import { Glyph } from './glyphs';


/** Botões só de ícone no padrão do app, sem fundo: o hover só escurece o ícone (como no topo do chat). */
const TOOL =
  'no-fill text-muted-foreground hover:bg-transparent! hover:text-foreground aria-expanded:bg-transparent! aria-expanded:text-foreground';

/** Duração da saída da caixa maior (a entrada fica no CSS, .captain-breeze-mini). */
const CLOSE_MS = 180;

/**
 * Pílula "Pergunte qualquer coisa ao Assistente" no rodapé de todas as páginas do app (17/12/2026; antes, só na Área de
 * trabalho), como a "Faça qualquer pergunta" do HubSpot: fixa no centro da página, com a borda em degradê. Ao clicar ela
 * cresce, com transição, até a caixa maior com três sugestões; enviar abre o painel do Assistente já com a pergunta. Some com
 * o painel aberto. O espaço reservado no fim da página evita que ela cubra o último item (menos nas páginas de altura
 * total, que não rolam).
 */
export function CaptainHomePill() {
  const { pathname } = useLocation();
  const assistant = useCaptainAssistant();
  if (!assistant.available || assistant.open) return null;
  return (
    <>
      <div aria-hidden className="captain-breeze-pill-spacer h-16 shrink-0" />
      <PillBody pathname={pathname} />
    </>
  );
}

function PillBody({ pathname }: { pathname: string }) {
  const { openCaptain } = useCaptainAssistant();
  /** Fechada (pílula), aberta (caixa maior) ou saindo (a caixa encolhe antes de a pílula voltar). */
  const [state, setState] = useState<'pill' | 'open' | 'closing'>('pill');
  const expanded = state !== 'pill';
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const setExpanded = (open: boolean) => {
    clearTimeout(closeTimer.current);
    if (open) return setState('open');
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return setState('pill');
    setState((s) => (s === 'pill' ? s : 'closing'));
    closeTimer.current = setTimeout(() => setState('pill'), CLOSE_MS);
  };
  useEffect(() => () => clearTimeout(closeTimer.current), []);
  // Mudou de página: a caixa volta a ser pílula, sem animação.
  useEffect(() => {
    clearTimeout(closeTimer.current);
    setState('pill');
  }, [pathname]);
  const [text, setText] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);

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

  const position =
    'fixed bottom-4 left-1/2 z-[44] -translate-x-1/2 lg:left-[calc(50%+var(--shell-sidebar-width,0px)/2)]';

  if (!expanded)
    return (
      <div className={cn(position, 'captain-breeze captain-breeze-pill')}>
        {/* Vidro líquido (como o Liquid Glass da Apple): a camada de trás dobra levemente o que passa por baixo (filtro
            SVG de deslocamento, no Chrome e no Edge; nos outros fica só o desfoque) e os reflexos ficam no CSS. */}
        <svg aria-hidden width="0" height="0" className="pointer-events-none absolute">
          <filter id="captain-liquid-glass" x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
            <feTurbulence type="fractalNoise" baseFrequency="0.012 0.04" numOctaves="2" seed="11" result="noise" />
            <feGaussianBlur in="noise" stdDeviation="1.5" result="soft" />
            <feDisplacementMap in="SourceGraphic" in2="soft" scale="26" xChannelSelector="R" yChannelSelector="G" />
          </filter>
        </svg>
        <span aria-hidden className="captain-breeze-liquid" />
        <CaptainMark size={18} className="captain-breeze-pill-mark" />
        <button type="button" className="captain-breeze-pill-input" onClick={() => setExpanded(true)}>
          Pergunte ao Assistente...
        </button>
      </div>
    );

  return (
    <div
      ref={box}
      data-state={state}
      className={cn(position, 'captain-breeze captain-breeze-mini')}
    >
      {suggestions.length > 0 && (
        <div className="captain-breeze-suggested">
          {suggestions.map((item) => (
            <button
              key={item.key}
              type="button"
              title={item.hint}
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
                else openCaptain();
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
