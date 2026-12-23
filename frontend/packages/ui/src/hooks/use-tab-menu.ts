import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { cn } from '@orvya/ui/lib/utils';

const OPEN_KEYS = ['Enter', ' ', 'ArrowDown'];

/**
 * Menu das seções de uma aba (`TabSectionMenu` e `SecondarySidebar`): abre com o mouse sobre a aba inteira ou pelo
 * toque, clique ou teclado na seta. No toque, o navegador avisa que o dedo "saiu" assim que ele solta a tela, por isso
 * só o mouse abre e fecha por passar em cima. Aberto assim, o menu não mexe no foco (a pessoa pode estar digitando num
 * campo); um clique ou uma tecla na seta passam o foco para ele.
 */
export function useTabMenu() {
  const tab = useRef<HTMLElement | null>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const content = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** O estado do menu para os eventos nativos da aba; `hover`: aberto só por passar o mouse. */
  const state = useRef({ open: false, hover: false });
  const [open, setOpen] = useState(false);
  const [offsets, setOffsets] = useState({ side: 4, align: 0 });

  const place = useCallback(() => {
    const t = tab.current?.getBoundingClientRect();
    const s = trigger.current?.getBoundingClientRect();
    if (t && s) setOffsets({ side: t.bottom - s.bottom + 4, align: t.left - s.left });
  }, []);
  const change = useCallback(
    (next: boolean, hover = false) => {
      clearTimeout(timer.current);
      if (next) {
        if (!state.current.open) state.current.hover = hover;
        place();
      }
      state.current.open = next;
      setOpen(next);
    },
    [place],
  );
  const hideSoon = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => change(false), 180);
  }, [change]);
  useEffect(() => () => clearTimeout(timer.current), []);

  /** Liga o menu à aba; devolve a limpeza. */
  const attach = useCallback(
    (el: HTMLElement) => {
      const enter = (event: globalThis.PointerEvent) => event.pointerType === 'mouse' && change(true, true);
      const leave = (event: globalThis.PointerEvent) => event.pointerType === 'mouse' && hideSoon();
      tab.current = el;
      el.addEventListener('pointerenter', enter);
      el.addEventListener('pointerleave', leave);
      return () => {
        el.removeEventListener('pointerenter', enter);
        el.removeEventListener('pointerleave', leave);
        tab.current = null;
        change(false);
      };
    },
    [change, hideSoon],
  );

  /** Com o menu já aberto pelo mouse, clicar ou teclar na seta leva o foco a ele, em vez de fechá-lo. */
  const take = (event: PointerEvent | KeyboardEvent) => {
    if (!state.current.open || !state.current.hover) return;
    event.preventDefault();
    state.current.hover = false;
    content.current?.focus({ preventScroll: true });
  };
  const keepFocus = (event: { preventDefault: () => void }) => {
    if (state.current.hover) event.preventDefault();
  };
  return {
    open,
    offsets,
    place,
    attach,
    close: () => change(false),
    onOpenChange: (next: boolean) => change(next),
    triggerRef: trigger,
    /** Na seta dentro da aba: o clique não troca de aba nem segue o link dela. */
    triggerProps: {
      // No toque, a área da seta (16 px) vai até as bordas da aba, sem mudar o desenho.
      className:
        'section-menu-trigger relative pointer-coarse:after:absolute pointer-coarse:after:-inset-y-3 pointer-coarse:after:-right-2.5 pointer-coarse:after:-left-1.5',
      onPointerDown: (event: PointerEvent) => {
        event.stopPropagation();
        if (event.button === 0 && !event.ctrlKey) take(event);
      },
      onKeyDown: (event: KeyboardEvent) => {
        if (OPEN_KEYS.includes(event.key)) take(event);
      },
      onClick: (event: { preventDefault: () => void; stopPropagation: () => void }) => {
        event.preventDefault();
        event.stopPropagation();
      },
    },
    contentProps: {
      ref: content,
      onOpenAutoFocus: keepFocus,
      onCloseAutoFocus: keepFocus,
      onPointerDownCapture: () => {
        state.current.hover = false;
      },
      onPointerEnter: () => clearTimeout(timer.current),
      // Num movimento rápido, o aviso de saída da aba chega depois da entrada no menu; o movimento desfaz o fechamento.
      onPointerMove: () => clearTimeout(timer.current),
      // Só o menu preso a uma aba fecha quando o mouse sai dele.
      onPointerLeave: (event: PointerEvent) => {
        if (tab.current && event.pointerType === 'mouse') hideSoon();
      },
    },
    /** As opções do Radix pegam o foco sob o mouse; sem o foco no menu, o mesmo destaque vem do próprio ponteiro. */
    itemProps: {
      onPointerMove: keepFocus,
      onPointerLeave: keepFocus,
      className: cn(
        'in-[[role=menu]:not(:focus-within)]:hover:bg-(--cw-alpha-2)',
        'in-[[role=menu]:not(:focus-within)]:hover:**:text-accent-foreground',
      ),
    },
  };
}
