import { useLayoutEffect, useState, type MouseEvent, type ReactElement, type ReactNode } from 'react';
import { Icon, IconSetProvider, Tooltip, type IconSet } from '@orvya/ui';
import { CAPTAIN_SYMBOLS, CAPTAIN_SYMBOL_VIEWBOX } from './symbols';

/** O alfinete preenchido: só o contorno de fora do desenho do catálogo do chat, sem o recorte de dentro. */
const PINNED: IconSet = {
  viewBox: CAPTAIN_SYMBOL_VIEWBOX,
  paths: { pin: CAPTAIN_SYMBOLS.pin?.replace(/Z.*$/, 'Z') },
};

/** Conversa fixada: sempre à vista, ao lado do ⋯ (22/12/2026, a pedido do dono). */
export function PinnedMark() {
  return (
    <IconSetProvider value={PINNED}>
      <Icon name="pin" size="sm" aria-label="Fixada" className="shrink-0 text-muted-foreground" />
    </IconSetProvider>
  );
}

/** O clique direito em qualquer ponto da linha abre o menu do ⋯ dela. */
function openActions(e: MouseEvent<HTMLLIElement>) {
  // O menu aberto fica num portal, e os eventos dele também chegam aqui.
  if (!e.currentTarget.contains(e.target as Node)) return;
  const trigger = e.currentTarget.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]');
  // Renomeando não há ⋯: vale o menu do navegador, com o Colar.
  if (!trigger) return;
  e.preventDefault();
  if (trigger.getAttribute('aria-expanded') !== 'true') trigger.click();
}

/** Linha de uma conversa nas listas do chat (Recentes e Conversas). */
export function ConversationItem({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <li className={className} onContextMenu={openActions}>
      {children}
    </li>
  );
}

/** Dica com o nome inteiro da conversa, só quando ele não cabe na linha. `children` recebe a ref do texto cortado. */
export function TitleTip({
  title,
  children,
}: {
  title: string;
  children: (ref: (el: HTMLElement | null) => void) => ReactElement;
}) {
  const [text, setText] = useState<HTMLElement | null>(null);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    if (!text) return;
    const check = () => setCut(text.scrollWidth > text.clientWidth);
    check();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(check);
    observer.observe(text);
    return () => observer.disconnect();
  }, [text, title]);
  return (
    <Tooltip content={cut ? title : undefined} side="right">
      {children(setText)}
    </Tooltip>
  );
}
