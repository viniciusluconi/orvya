import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import { lockScroll } from '../lib/scrollLock';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

/** O que recebe o foco pelo Tab dentro de `root`: sem desabilitado, tabindex negativo, inerte, escondido ou invisível. */
export function tabbables(root: ParentNode): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (item) =>
      !item.matches(':disabled, [tabindex^="-"]') &&
      !item.closest('[inert]') &&
      item.getClientRects().length > 0 &&
      getComputedStyle(item).visibility === 'visible',
  );
}

/**
 * O controle focado ficou desabilitado e não volta: o foco passa ao controle seguinte (ou ao anterior), dentro da janela em
 * que ele está, em vez de cair no início da página. Sem nenhum, vai para a própria janela (tabindex="-1").
 */
export function focusNear(el: HTMLElement) {
  const dialog = el.closest<HTMLElement>('[role="dialog"]');
  const items = tabbables(dialog ?? document);
  const next = items.find((item) => el.compareDocumentPosition(item) & Node.DOCUMENT_POSITION_FOLLOWING);
  const previous = [...items]
    .reverse()
    .find((item) => el.compareDocumentPosition(item) & Node.DOCUMENT_POSITION_PRECEDING);
  (next ?? previous ?? dialog)?.focus({ preventScroll: true });
}

/**
 * Prende o Tab dentro de `el` (no keydown do painel): Tab no último volta ao primeiro, Shift+Tab no primeiro (ou no
 * próprio painel) vai ao último. Ignora o que não recebe o foco pelo Tab (`tabbables`).
 */
export function trapTabWithin(el: HTMLElement, e: KeyboardEvent) {
  if (e.key !== 'Tab') return;
  const items = tabbables(el);
  if (!items.length) {
    e.preventDefault();
    return;
  }
  const first = items[0];
  const last = items[items.length - 1];
  const current = document.activeElement;
  if (e.shiftKey && (current === first || current === el)) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && current === last) {
    e.preventDefault();
    first.focus();
  }
}

/** Quem tinha o foco: o botão que carrega antes de abrir a janela perde o dele ao ficar desabilitado. */
let holder: Element | null = null;
if (typeof document !== 'undefined') {
  document.addEventListener('focusin', (e) => (holder = e.target as Element));
  document.addEventListener('focusout', (e) => {
    if (!(e.target as Element).matches(':disabled')) holder = null;
  });
}
/** O controle da página que abriu a primeira janela: numa sequência, quem abriu a segunda já saiu da tela. */
let starter: HTMLElement | null = null;

/** O controle que está abrindo a janela, ou null quando nenhum tinha o foco. */
function openerNow(): HTMLElement | null {
  const active = document.activeElement === document.body ? holder : document.activeElement;
  return active instanceof HTMLElement && active.isConnected && active !== document.body ? active : null;
}

/**
 * Foco das janelas do kit (UiModal e UiDrawer): ao abrir, o foco entra na janela: no campo com `autofocus` ou no próprio painel,
 * que tem tabindex="-1", a não ser que a tela já tenha focado um campo dela; o Tab e o Shift+Tab giram dentro dela; ao fechar,
 * o foco volta para quem abriu (o botão ou o gatilho do menu ⋮). Enquanto está aberta, a página não rola.
 */
export function useDialogFocus(panel: RefObject<HTMLElement | null>, open: boolean) {
  const before = useRef(false);
  const opener = useRef<HTMLElement | null>(null);
  // Antes de a janela aparecer: os campos dela já pegam o foco ao entrar na tela.
  if (open && !before.current) opener.current = openerNow();
  before.current = open;

  useLayoutEffect(() => {
    if (!open) return;
    const from = opener.current;
    const el = panel.current;
    if (!from?.closest('[role="dialog"]')) starter = from;
    const unlock = lockScroll();
    if (el && !el.contains(document.activeElement))
      (el.querySelector<HTMLElement>('[data-autofocus]') ?? el).focus({ preventScroll: true });
    return () => {
      unlock();
      const back = from?.isConnected && !el?.contains(from) ? from : from && starter;
      if (back?.isConnected && !el?.contains(back)) back.focus({ preventScroll: true });
    };
  }, [open, panel]);

  /** No keydown do painel: Tab no último volta ao primeiro, Shift+Tab no primeiro vai ao último. */
  return useCallback((e: KeyboardEvent) => panel.current && trapTabWithin(panel.current, e), [panel]);
}

const feet = new Set<HTMLElement>();
/** No celular, os avisos rápidos ficam acima dos botões da janela aberta: a altura do rodapé dela vai em --ods-dialog-foot. */
export function useDialogFoot() {
  return useCallback((el: HTMLElement | null) => {
    if (!el) return;
    const measure = () =>
      document.documentElement.style.setProperty(
        '--ods-dialog-foot',
        `${Math.max(0, ...[...feet].map((foot) => foot.offsetHeight))}px`,
      );
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    feet.add(el);
    observer?.observe(el);
    return () => {
      observer?.disconnect();
      feet.delete(el);
      measure();
    };
  }, []);
}

/** Quanto a janela leva para se apagar (`.ods-fade-out`). */
const LEAVE = 150;
/** A janela que se fecha continua na tela enquanto se apaga. */
export function useFade(open: boolean): { shown: boolean; className: string } {
  const [kept, setKept] = useState(open);
  if (open && !kept) setKept(true);
  useEffect(() => {
    if (open || !kept) return;
    const timer = setTimeout(() => setKept(false), LEAVE);
    return () => clearTimeout(timer);
  }, [open, kept]);
  return { shown: open || kept, className: open ? 'ods-fade-in' : 'ods-fade-out' };
}
