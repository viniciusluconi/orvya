import { useRef } from 'react';

/**
 * Largura do menu da tela cheia do Assistente, ajustável arrastando a linha da direita (17/12/2026, pedido do dono): entre
 * 220 e 440 px, 260 px de partida (a do Jus IA, 22/12/2026; antes, 280). Fica no navegador; duplo clique na linha volta ao padrão.
 */
export const NAV_MIN = 220;
export const NAV_MAX = 440;
export const NAV_DEFAULT = 260;

const KEY = 'orvya.captain.nav.width';

const clamp = (w: number) => Math.min(NAV_MAX, Math.max(NAV_MIN, Math.round(w)));

export function readNavWidth(): number {
  try {
    const v = Number(localStorage.getItem(KEY));
    return v ? clamp(v) : NAV_DEFAULT;
  } catch {
    return NAV_DEFAULT;
  }
}

function saveNavWidth(w: number) {
  try {
    if (w === NAV_DEFAULT) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, String(w));
  } catch {
    /* navegação privada */
  }
}

/**
 * Alça vertical à direita da linha entre o menu e a conversa, como a da barra do Assistente no rodapé: só ela arrasta (a
 * linha não, pedido do dono) e aparece com o ponteiro sobre o menu. Pelo teclado, as setas para os lados mudam de 16 em
 * 16 px.
 */
export function NavResizer({
  width,
  resizing,
  onWidth,
  onResizing,
}: {
  width: number;
  resizing: boolean;
  onWidth: (width: number) => void;
  onResizing: (resizing: boolean) => void;
}) {
  const start = useRef<{ x: number; w: number } | null>(null);
  const finish = () => {
    if (!start.current) return;
    start.current = null;
    onResizing(false);
    saveNavWidth(width);
  };
  return (
    <div className="captain-breeze-nav-resizer">
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Largura do menu do Assistente"
      aria-valuemin={NAV_MIN}
      aria-valuemax={NAV_MAX}
      aria-valuenow={width}
      tabIndex={0}
      title="Arraste para ajustar a largura (duplo clique volta ao padrão)"
      data-resizing={resizing ? '' : undefined}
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
        onWidth(clamp(start.current.w + e.clientX - start.current.x));
      }}
      onPointerUp={finish}
      onPointerCancel={finish}
      onLostPointerCapture={finish}
      onDoubleClick={() => {
        onWidth(NAV_DEFAULT);
        saveNavWidth(NAV_DEFAULT);
      }}
      onKeyDown={(e) => {
        const step = e.key === 'ArrowLeft' ? -16 : e.key === 'ArrowRight' ? 16 : 0;
        if (!step) return;
        e.preventDefault();
        const next = clamp(width + step);
        onWidth(next);
        saveNavWidth(next);
      }}
    />
    </div>
  );
}
