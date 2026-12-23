/** Quem pediu a página parada (janela, painel, gaveta do menu): só volta a rolar quando o último soltar. */
let holders = 0;

/** Para a página atrás do que abriu por cima dela e devolve como soltar. */
export function lockScroll(): () => void {
  const root = document.documentElement;
  if (!holders++) {
    // O lugar da barra de rolagem fica guardado: sem ela, o conteúdo andaria para o lado.
    if (window.innerWidth > root.clientWidth) root.style.scrollbarGutter = 'stable';
    root.classList.add('overflow-hidden');
  }
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    if (--holders) return;
    root.classList.remove('overflow-hidden');
    root.style.scrollbarGutter = '';
  };
}
