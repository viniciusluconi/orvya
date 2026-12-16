import { useEffect, useRef, type RefObject } from 'react';

/**
 * Camadas que cobrem a página: as marcadas com `data-overlay-layer` e os diálogos modais do shadcn
 * (Dialog, AlertDialog, Sheet) enquanto abertos, que não carregam a marcação.
 */
export const OVERLAY_LAYERS =
  '[data-overlay-layer]:not([hidden]), [data-slot="dialog-content"][data-state="open"], [data-slot="alert-dialog-content"][data-state="open"], [data-slot="sheet-content"][data-state="open"], [data-slot="drawer-content"][data-state="open"]';

/** Portais são inseridos em ordem de abertura; só a camada superior trata o teclado. */
export function isTopOverlay(element: HTMLElement | null) {
  const layers = document.querySelectorAll(OVERLAY_LAYERS);
  return layers[layers.length - 1] === element;
}

let scrollLocks = 0;
let previousOverflow = '';

export function lockBodyScroll() {
  if (scrollLocks++ === 0) {
    previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--scrollLocks === 0) document.body.style.overflow = previousOverflow;
  };
}

const FOCUSABLE = 'a[href],button,input,select,textarea,[tabindex],[contenteditable="true"]';
const visible = (element: HTMLElement) => {
  if (
    element.matches(':disabled, [type="hidden"], [tabindex="-1"]') ||
    element.closest('[hidden], [inert], [aria-hidden="true"]')
  )
    return false;
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
  }
  return true;
};

/** Abre a camada com foco no próprio painel, sem ativar controles ou selecionar texto. */
export function focusInitial(element: HTMLElement | null) {
  if (!element) return;
  if (!element.hasAttribute('tabindex')) element.tabIndex = -1;
  element.focus({ preventScroll: true });
}

/** Padrão dos diálogos Radix, inclusive os usados diretamente pelas telas. */
export function focusPanelOnOpen(event: Event) {
  event.preventDefault();
  focusInitial(event.target instanceof HTMLElement ? event.target : null);
}

/** Devolve o foco ao gatilho quando ele ainda existe e pertence à camada que ficou por cima (ou à página). */
export function restoreFocus(trigger: HTMLElement | null) {
  const layers = document.querySelectorAll(OVERLAY_LAYERS);
  const top = layers[layers.length - 1];
  if (trigger?.isConnected && (!top || top.contains(trigger))) trigger.focus({ preventScroll: true });
}

/** Camadas flutuantes (popovers e menus do Radix) abertas depois de `element`, como um Autocomplete dentro deste popover. */
export function isLaterLayer(element: HTMLElement, target: Node) {
  const other = (target instanceof Element ? target : target.parentElement)?.closest(
    '[data-popover], [data-radix-popper-content-wrapper]',
  );
  return (
    !!other &&
    !other.contains(element) &&
    !!(element.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING)
  );
}

/**
 * Ciclo único de foco e scroll para camadas que não são diálogos do Radix (navegação móvel, CLI expandida,
 * popovers com `trapFocus`). O `Modal` usa o FocusScope do Radix e só compartilha os auxiliares acima.
 * Teclas já tratadas por uma camada do Radix (`defaultPrevented`) são ignoradas aqui.
 */
export function useOverlayFocus({
  open,
  content,
  layer = content,
  onClose,
  lockScroll = true,
  shouldHandleEscape,
  modal = false,
}: {
  open: boolean;
  modal?: boolean;
  content: RefObject<HTMLElement | null>;
  layer?: RefObject<HTMLElement | null>;
  onClose: () => void;
  lockScroll?: boolean;
  shouldHandleEscape?: (event: KeyboardEvent) => boolean;
}) {
  const escapePolicy = useRef(shouldHandleEscape);
  escapePolicy.current = shouldHandleEscape;
  const close = useRef(onClose);
  const previousFocus = useRef<HTMLElement | null>(null);
  close.current = onClose;
  useEffect(() => {
    if (!open) {
      previousFocus.current = null;
      return;
    }
    const element = content.current;
    // StrictMode reaplica o efeito depois do autofocus; preserve o gatilho externo.
    if (!element?.contains(document.activeElement))
      previousFocus.current = document.activeElement as HTMLElement | null;
    const trigger = previousFocus.current;
    const focusable = () =>
      Array.from(element?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []).filter(visible);
    const background = modal
      ? Array.from(document.body.children).filter(
          (node): node is HTMLElement => node instanceof HTMLElement && !node.contains(layer.current),
        )
      : [];
    const previousInert = background.map((node) => [node, node.inert] as const);
    background.forEach((node) => {
      node.inert = true;
    });
    focusInitial(element);
    const keydown = (event: KeyboardEvent) => {
      const layers = document.querySelectorAll(OVERLAY_LAYERS);
      const top = layers[layers.length - 1];
      const fromContent =
        event.key === 'Tab' && element?.contains(event.target as Node) && top?.hasAttribute('data-popover');
      if (event.defaultPrevented || (!isTopOverlay(layer.current) && !fromContent)) return;
      if (event.key === 'Escape' && escapePolicy.current?.(event) !== false) {
        event.preventDefault();
        event.stopPropagation();
        close.current();
      }
      if (event.key === 'Tab' && element) {
        const nodes = focusable();
        const outside = !element.contains(document.activeElement);
        if (!nodes.length) {
          event.preventDefault();
          element.focus();
        } else if (
          event.shiftKey &&
          (document.activeElement === nodes[0] || document.activeElement === element || outside)
        ) {
          event.preventDefault();
          nodes[nodes.length - 1].focus();
        } else if (!event.shiftKey && (document.activeElement === nodes[nodes.length - 1] || outside)) {
          event.preventDefault();
          nodes[0].focus();
        }
      }
    };
    // O foco numa camada aberta depois desta (a lista de um Select, um menu ou um Autocomplete dentro do painel, que o
    // Radix monta num portal fora dele) não é foco "fora": puxá-lo de volta fechava a lista no mesmo instante
    // (16/12/2026, listas do painel de filtros dos Processos que não abriam).
    const containFocus = (event: FocusEvent) => {
      const target = event.target as Node;
      if (isTopOverlay(layer.current) && element && !element.contains(target) && !isLaterLayer(element, target))
        focusInitial(element);
    };
    document.addEventListener('focusin', containFocus);
    document.addEventListener('keydown', keydown);
    const unlock = lockScroll ? lockBodyScroll() : () => {};
    return () => {
      document.removeEventListener('focusin', containFocus);
      document.removeEventListener('keydown', keydown);
      previousInert.forEach(([node, inert]) => {
        node.inert = inert;
      });
      unlock();
      restoreFocus(trigger);
    };
  }, [open, content, layer, lockScroll, modal]);
}
