import { useEffect, useState } from 'react';
import { Icon, IconButton } from '@orvya/ui';

/** Degraus do zoom; 1 (100%) é a largura que cabe na tela. */
export const ZOOM_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3];

export const nextZoom = (zoom: number, direction: 1 | -1) =>
  direction > 0
    ? ZOOM_STEPS.find((step) => step > zoom)
    : [...ZOOM_STEPS].reverse().find((step) => step < zoom);

/**
 * Pílula flutuante no canto inferior direito do visualizador (como a do LibreDesk/WhatsApp): número da página, página
 * anterior e seguinte, aumentar e diminuir o zoom e, no meio do zoom, a porcentagem, que volta a caber na largura.
 */
export function ViewerControls({
  page,
  zoom,
  onZoom,
  onFit,
}: {
  page?: { current: number; total: number; go: (page: number) => void };
  zoom: number;
  onZoom: (direction: 1 | -1) => void;
  onFit: () => void;
}) {
  const [typed, setTyped] = useState(String(page?.current ?? 1));
  useEffect(() => setTyped(String(page?.current ?? 1)), [page?.current]);
  const submit = () => {
    if (!page) return;
    page.go(Number(typed));
    setTyped(String(page.current));
  };
  // Acima do botão do chat de atendimento, que fica no canto inferior direito de todas as telas.
  return (
    <div className="absolute right-6 bottom-24 z-10 flex w-11 flex-col items-center gap-0.5 rounded-full bg-popover py-1.5 text-popover-foreground shadow-md ring-1 ring-border">
      {page && (
        <>
          <input
            value={typed}
            type="text"
            inputMode="numeric"
            aria-label="Número da página"
            className="h-8 w-8 rounded-md border border-input bg-background text-center text-sm tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onChange={(event) => setTyped(event.target.value.replace(/\D/g, '').slice(0, 5))}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                submit();
              }
            }}
            onBlur={submit}
            onFocus={(event) => event.target.select()}
          />
          <span className="pt-0.5 pb-1 text-xs text-muted-foreground tabular-nums" title={`${page.total} páginas`}>
            / {page.total}
          </span>
          <IconButton
            label="Página anterior"
            size="icon-sm"
            disabled={page.current <= 1}
            onClick={() => page.go(page.current - 1)}
          >
            <Icon name="angle-up" />
          </IconButton>
          <IconButton
            label="Próxima página"
            size="icon-sm"
            disabled={page.current >= page.total}
            onClick={() => page.go(page.current + 1)}
          >
            <Icon name="angle-down" />
          </IconButton>
          <span aria-hidden className="my-1 h-px w-6 bg-border" />
        </>
      )}
      <IconButton
        label="Aumentar o zoom"
        size="icon-sm"
        disabled={zoom >= ZOOM_STEPS[ZOOM_STEPS.length - 1]}
        onClick={() => onZoom(1)}
      >
        <Icon name="plus" />
      </IconButton>
      <button
        type="button"
        className="h-6 rounded-sm px-0.5 text-[11px] text-muted-foreground tabular-nums outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        title="Ajustar à largura"
        aria-label={`Zoom de ${Math.round(zoom * 100)}%. Ajustar à largura`}
        onClick={onFit}
      >
        {Math.round(zoom * 100)}%
      </button>
      <IconButton label="Diminuir o zoom" size="icon-sm" disabled={zoom <= ZOOM_STEPS[0]} onClick={() => onZoom(-1)}>
        <Icon name="minus" />
      </IconButton>
    </div>
  );
}
