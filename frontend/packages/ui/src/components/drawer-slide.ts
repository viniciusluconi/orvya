/**
 * Deslize das gavetas da direita (`DrawerContent` e `SheetContent` à direita), no
 * padrão de movimento que o app já usa em `apps/web/src/styles/global.css`: a entrada tem a curva das ações das listas
 * e da barra de seleção, `cubic-bezier(0.2, 0, 0, 1)`, com os 300 ms da barra, a superfície maior; a saída é mais curta
 * e acelera (`ease-in`), como as linhas que saem das listas e os avisos, que saem mais rápido do que entram.
 * Com "reduzir movimento" no sistema, ou sem a API de animações do navegador (jsdom), a gaveta abre e fecha sem animar.
 */
export const DRAWER_SLIDE = {
  enter: { duration: 300, easing: 'cubic-bezier(0.2, 0, 0, 1)' },
  exit: { duration: 200, easing: 'ease-in' },
} as const;

const OFFSCREEN = 'translateX(100%)';
/** Abaixo das camadas abertas (`z-50`): a gaveta que abre no lugar da que sai fica por cima da cópia. */
const GHOST_LAYER = '49';

/** Nós que já entraram: o StrictMode solta e religa a ref do mesmo nó ao montar, e ele não entra de novo. */
const entered = new WeakSet<HTMLElement>();
const entering = new WeakMap<HTMLElement, Animation>();

function canAnimate(node: HTMLElement) {
  if (typeof node.animate !== 'function') return false;
  return !node.ownerDocument.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

/**
 * A gaveta que fica por baixo de outra camada recebe `hidden` e `display: none` (`useModalPresentation`) e não anima.
 * Só atributos: medir o layout aqui forçaria um layout no meio do commit, ao abrir e ao fechar.
 */
const shown = (node: HTMLElement) => node.isConnected && !node.hidden && node.style.display !== 'none';

/** Entrada, quando a gaveta monta: da borda direita até o lugar. */
export function slideIn(node: HTMLElement) {
  if (entered.has(node) || !canAnimate(node)) return;
  entered.add(node);
  if (shown(node))
    entering.set(node, node.animate([{ transform: OFFSCREEN }, { transform: 'none' }], DRAWER_SLIDE.enter));
}

/**
 * Saída, na limpeza da ref, com a gaveta ainda na página. O React a tira do DOM na hora (muitas telas param de
 * renderizá-la ao fechar), então uma cópia estática, inerte e fora do leitor de tela desliza de volta para a direita no
 * lugar dela e some no fim. Se o mesmo nó continua na página depois (o StrictMode religa a ref), nada acontece.
 */
export function slideOut(node: HTMLElement) {
  if (!canAnimate(node) || !shown(node)) return;
  // Fechada no meio da entrada, sai de onde está.
  const from = entering.get(node)?.playState === 'running' ? getComputedStyle(node).transform : 'none';
  const scrolled = [node, ...node.querySelectorAll<HTMLElement>('*')].flatMap((element, index) =>
    element.scrollTop || element.scrollLeft
      ? [{ index, top: element.scrollTop, left: element.scrollLeft }]
      : [],
  );
  queueMicrotask(() => {
    if (node.isConnected) return;
    entering.delete(node);
    const ghost = copy(node);
    node.ownerDocument.body.append(ghost);
    const elements = [ghost, ...ghost.querySelectorAll<HTMLElement>('*')];
    for (const { index, top, left } of scrolled) {
      const element = elements[index];
      if (element) {
        element.scrollTop = top;
        element.scrollLeft = left;
      }
    }
    const remove = () => {
      clearTimeout(fallback);
      ghost.remove();
    };
    // Numa aba em segundo plano a animação não anda: a cópia sai mesmo assim.
    const fallback = setTimeout(remove, DRAWER_SLIDE.exit.duration + 500);
    ghost
      .animate([{ transform: from }, { transform: OFFSCREEN }], { ...DRAWER_SLIDE.exit, fill: 'forwards' })
      .finished.then(remove, remove);
  });
}

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

/** Cópia só para ver: com o que estava digitado e sem ids, papel de diálogo, foco, cliques ou recarga de mídia. */
function copy(node: HTMLElement) {
  const ghost = node.cloneNode(true) as HTMLElement;
  const fields = (root: HTMLElement) => root.querySelectorAll<Field>('input, textarea, select');
  const targets = fields(ghost);
  fields(node).forEach((field, index) => {
    const target = targets[index];
    if (!target || (field instanceof HTMLInputElement && field.type === 'file')) return;
    if (field instanceof HTMLSelectElement) (target as HTMLSelectElement).selectedIndex = field.selectedIndex;
    else target.value = field.value;
    if (field instanceof HTMLInputElement) (target as HTMLInputElement).checked = field.checked;
  });
  for (const name of ['role', 'aria-modal', 'aria-labelledby', 'aria-describedby'])
    ghost.removeAttribute(name);
  for (const element of [ghost, ...ghost.querySelectorAll('[id], [data-overlay-layer]')]) {
    element.removeAttribute('id');
    element.removeAttribute('data-overlay-layer');
  }
  for (const element of ghost.querySelectorAll('iframe, video, audio, object, embed, source, track')) {
    for (const name of ['src', 'srcset', 'srcdoc', 'data']) element.removeAttribute(name);
  }
  ghost.setAttribute('aria-hidden', 'true');
  ghost.setAttribute('data-state', 'closed');
  ghost.inert = true;
  ghost.style.pointerEvents = 'none';
  ghost.style.zIndex = GHOST_LAYER;
  return ghost;
}
