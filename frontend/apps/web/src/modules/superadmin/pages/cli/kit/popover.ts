type Geometry = { align?: 'left' | 'right'; width?: 'trigger' | number; gap?: number; maxHeight?: number };

/** Posiciona a partir da borda do controle, inclusive dentro de janelas e perto dos limites da tela. */
export function anchoredPosition(anchor: HTMLElement, panel: HTMLElement, options: Geometry = {}) {
  const rect = anchor.getBoundingClientRect();
  const margin = 8;
  const vw = document.documentElement.clientWidth;
  const vh = window.innerHeight;
  const gap = options.gap ?? 0;
  const width = Math.min(
    vw - 2 * margin,
    options.width === 'trigger' ? rect.width : (options.width ?? panel.offsetWidth),
  );
  const left = options.align === 'right' ? rect.right - width : rect.left;
  const below = vh - rect.bottom - gap - margin;
  const above = rect.top - gap - margin;
  const height = Math.min(panel.scrollHeight + 2, options.maxHeight ?? vh);
  const up = height > below && above > below;
  return {
    width: width + 'px',
    left: Math.max(margin, Math.min(left, vw - margin - width)) + 'px',
    maxHeight: Math.max(1, Math.min(up ? above : below, options.maxHeight ?? vh)) + 'px',
    ...(up ? { bottom: vh - rect.top + gap + 'px' } : { top: rect.bottom + gap + 'px' }),
  };
}
