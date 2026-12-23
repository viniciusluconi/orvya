import { scopeRoot } from '../kit/scope';

/**
 * Dicas de ferramenta (tooltips): a dica simples do Material 3, no fundo inverso, texto 12/16, 4px 8px, raio 4
 * (`.ods-tooltip-bubble`). Na tela, pelo componente `Tip`, em volta do botão.
 */
export const TOOLTIP_CLASS = 'ods-tooltip-bubble';

export type TooltipPosition = 'top' | 'bottom' | 'right' | 'left';

const GAP = 6;
const MARGIN = 8;

/** Centraliza a dica no gatilho, acima (ou abaixo, à direita ou à esquerda) dele, sem sair da tela; ao lado sem espaço, cai no `top`. */
export function placeTooltip(
  trigger: DOMRect,
  tip: HTMLElement,
  position: TooltipPosition = 'top',
): { top: string; left: string } {
  const { width, height } = tip.getBoundingClientRect();
  const vw = document.documentElement.clientWidth;
  const vh = window.innerHeight;
  const middle = () =>
    Math.max(Math.min(trigger.top + trigger.height / 2 - height / 2, vh - height - MARGIN), MARGIN);
  if (position === 'right' && trigger.right + GAP + width <= vw - MARGIN) {
    return { top: `${middle()}px`, left: `${trigger.right + GAP}px` };
  }
  if (position === 'left' && trigger.left - GAP - width >= MARGIN) {
    return { top: `${middle()}px`, left: `${trigger.left - GAP - width}px` };
  }
  const left = Math.max(Math.min(trigger.left + trigger.width / 2 - width / 2, vw - width - MARGIN), MARGIN);
  const above = trigger.top - GAP - height;
  const below = trigger.bottom + GAP;
  const top =
    position === 'bottom'
      ? below + height <= vh - MARGIN || above < MARGIN
        ? below
        : above
      : above >= MARGIN
        ? above
        : below;
  return { top: `${top}px`, left: `${left}px` };
}

type TooltipValue = string | null | undefined | false;
interface TooltipState {
  text: string;
  position: TooltipPosition;
  /** O elemento que recebeu o aria-describedby da dica (o próprio ou o controle focado dentro dele). */
  described: HTMLElement | null;
}

const BUBBLE_ID = 'ods-tooltip';
const states = new WeakMap<HTMLElement, TooltipState>();
let bubble: HTMLElement | null = null;
let owner: HTMLElement | null = null;

function hide() {
  if (!owner) return;
  const s = states.get(owner);
  const target = s?.described;
  if (s && target) {
    const ids = (target.getAttribute('aria-describedby') ?? '')
      .split(/\s+/)
      .filter((id) => id && id !== BUBBLE_ID);
    if (ids.length) target.setAttribute('aria-describedby', ids.join(' '));
    else target.removeAttribute('aria-describedby');
    s.described = null;
  }
  owner = null;
  bubble?.remove();
  window.removeEventListener('scroll', hide, true);
  window.removeEventListener('resize', hide);
  document.removeEventListener('keydown', onEscape, true);
}

/** Esc fecha a dica aberta pelo mouse também quando o foco está em outro lugar (WCAG 1.4.13), sem fechar mais nada. */
function onEscape(e: KeyboardEvent) {
  if (e.key === 'Escape' && owner && !owner.contains(document.activeElement)) hide();
}

/** A dica que só repete o nome do controle (o aria-label ou o texto visível) não vira descrição: o leitor de tela leria duas vezes. */
function repeatsName(el: HTMLElement, text: string) {
  const name = (el.getAttribute('aria-label') ?? el.textContent ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  return name !== '' && name.includes(text.replace(/\s+/g, ' ').trim().toLowerCase());
}

/**
 * `target`: quem o leitor de tela lê com a dica. Pelo mouse, o próprio elemento; pelo foco, o controle focado, que pode
 * estar dentro dele (o aria-describedby num <div> não é lido).
 */
function show(el: HTMLElement, target: HTMLElement = el) {
  const s = states.get(el);
  if (!s?.text) return;
  if (owner && owner !== el) hide();
  if (!bubble) {
    bubble = document.createElement('span');
    bubble.id = BUBBLE_ID;
    bubble.setAttribute('role', 'tooltip');
    bubble.className = TOOLTIP_CLASS;
  }
  bubble.textContent = s.text;
  Object.assign(bubble.style, { top: '-9999px', left: '-9999px' });
  scopeRoot().appendChild(bubble);
  Object.assign(bubble.style, placeTooltip(el.getBoundingClientRect(), bubble, s.position));
  owner = el;
  const ids = (target.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
  if (!repeatsName(target, s.text) && !ids.includes(BUBBLE_ID)) {
    target.setAttribute('aria-describedby', [...ids, BUBBLE_ID].join(' '));
    s.described = target;
  }
  window.addEventListener('scroll', hide, true);
  window.addEventListener('resize', hide);
  document.addEventListener('keydown', onEscape, true);
}

/** Liga a dica ao elemento e devolve como desligar. */
export function attachTooltip(el: HTMLElement): () => void {
  const enter = () => show(el);
  const focus = (e: Event) => {
    // Já aberta pelo mouse: troca para o controle focado, que é quem o leitor de tela lê.
    if (owner === el) hide();
    show(el, e.target instanceof HTMLElement ? e.target : el);
  };
  const leave = () => owner === el && hide();
  const key = (e: KeyboardEvent) => e.key === 'Escape' && leave();
  const events: [string, EventListener][] = [
    ['mouseenter', enter],
    ['focusin', focus],
    ['mouseleave', leave],
    ['focusout', leave],
    ['pointerdown', leave],
    ['keydown', key as EventListener],
  ];
  events.forEach(([type, fn]) => el.addEventListener(type, fn));
  states.set(el, { text: '', position: 'top', described: null });
  return () => {
    leave();
    events.forEach(([type, fn]) => el.removeEventListener(type, fn));
    states.delete(el);
  };
}

/** O texto e o lado de agora; com a dica à vista, ela muda na hora. */
export function updateTooltip(el: HTMLElement, text: TooltipValue, position: TooltipPosition): void {
  const s = states.get(el);
  if (!s) return;
  Object.assign(s, { text: text || '', position });
  if (owner !== el) return;
  if (!s.text) hide();
  else if (bubble) bubble.textContent = s.text;
}
