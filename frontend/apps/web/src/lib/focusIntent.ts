/**
 * Distingue foco do usuário de foco aplicado por código (título da página após navegar, campo
 * inicial de modal/diálogo, retorno do foco ao fechar). O foco automático continua acontecendo
 * (leitores de tela e teclado dependem dele), mas recebe `data-programmatic-focus`, que oculta o
 * anel em global.css. Qualquer tecla devolve o anel ao elemento focado.
 */
const NAVIGATION_KEYS = new Set([
  'Tab',
  'Enter',
  ' ',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
]);
const ATTRIBUTE = 'data-programmatic-focus';
const USER_WINDOW_MS = 100;

export function installFocusIntent(doc: Document = document) {
  let pointerTarget: EventTarget | null = null;
  let navigationKeyAt = -Infinity;

  doc.addEventListener(
    'pointerdown',
    (event) => {
      pointerTarget = event.target;
    },
    true,
  );
  doc.addEventListener(
    'keydown',
    (event) => {
      if (NAVIGATION_KEYS.has(event.key)) navigationKeyAt = performance.now();
      (doc.activeElement as HTMLElement | null)?.removeAttribute(ATTRIBUTE);
    },
    true,
  );
  doc.addEventListener(
    'focusin',
    (event) => {
      const target = event.target as HTMLElement;
      const byPointer =
        pointerTarget instanceof Node && (target === pointerTarget || target.contains(pointerTarget));
      const byKeyboard = performance.now() - navigationKeyAt < USER_WINDOW_MS;
      pointerTarget = null;
      // A CLI do Console Admin (docs/modulos/cli.md) tem o foco desenhado por ela, também no campo que já abre com o cursor.
      if (byPointer || byKeyboard || target.closest('.ods-scope')) target.removeAttribute(ATTRIBUTE);
      else target.setAttribute(ATTRIBUTE, '');
    },
    true,
  );
  doc.addEventListener('focusout', (event) => (event.target as HTMLElement).removeAttribute(ATTRIBUTE), true);
}
