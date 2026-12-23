import { cloneElement, useEffect, useRef, type ReactElement, type Ref } from 'react';
import { attachTooltip, updateTooltip, type TooltipPosition } from '../lib/tooltip';

/** A dica de um controle, no mouse e no foco. Não use `title`. */
export function Tip({
  text,
  side = 'top',
  children,
}: {
  text: string | null;
  side?: TooltipPosition;
  children: ReactElement<{ ref?: Ref<HTMLElement> }>;
}) {
  const el = useRef<HTMLElement>(null);
  useEffect(() => (el.current ? attachTooltip(el.current) : undefined), []);
  useEffect(() => {
    if (el.current) updateTooltip(el.current, text, side);
  });
  return cloneElement(children, { ref: el });
}
