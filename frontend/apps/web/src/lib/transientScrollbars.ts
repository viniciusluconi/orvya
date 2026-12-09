/**
 * Barra de rolagem passageira nas áreas internas do app: ao rolar, o elemento ganha `data-scrolling` (a barra aparece, ver
 * global.css) e o perde meio segundo depois da última rolagem. Ao abrir um painel com conteúdo a rolar, a barra também
 * aparece por meio segundo, para mostrar que há mais itens.
 */
const PANELS =
  '[data-popover], [data-filter-panel], [data-slot="popover-content"], [data-slot="dropdown-menu-content"], ' +
  '[data-slot="dropdown-menu-sub-content"], [data-slot="select-content"], [data-slot="command-list"], ' +
  '[data-slot="combobox-content"], [data-slot="combobox-list"], [role="listbox"], [role="menu"]';
const HIDE_AFTER_MS = 500;
const timers = new WeakMap<Element, number>();

function flash(el: Element) {
  el.setAttribute('data-scrolling', '');
  window.clearTimeout(timers.get(el));
  timers.set(
    el,
    window.setTimeout(() => el.removeAttribute('data-scrolling'), HIDE_AFTER_MS),
  );
}

const scrollable = (el: Element) =>
  el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1;

/** Painel recém-aberto: mostra a barra de cada parte que rola (o próprio painel ou uma lista dentro dele). */
function flashOpened(root: Element) {
  const candidates = [root, ...root.querySelectorAll('*')];
  for (const el of candidates) {
    if (!(el instanceof HTMLElement) || !scrollable(el)) continue;
    const overflow = getComputedStyle(el).overflowY;
    if (overflow === 'auto' || overflow === 'scroll') flash(el);
  }
}

export function installTransientScrollbars() {
  document.addEventListener(
    'scroll',
    (event) => {
      const el = event.target;
      // Qualquer área interna que role; a rolagem da página (alvo = document) fica de fora.
      if (!(el instanceof Element)) return;
      flash(el);
    },
    { capture: true, passive: true },
  );

  new MutationObserver((mutations) => {
    for (const m of mutations) {
      for (const node of m.addedNodes) {
        if (!(node instanceof Element)) continue;
        const panels = node.matches(PANELS) ? [node] : [...node.querySelectorAll(PANELS)];
        // Espera o painel ser posicionado e medido antes de verificar se ele rola.
        if (panels.length)
          requestAnimationFrame(() => requestAnimationFrame(() => panels.forEach(flashOpened)));
      }
    }
  }).observe(document.body, { childList: true, subtree: true });
}
