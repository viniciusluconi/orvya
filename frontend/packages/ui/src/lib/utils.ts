export { cn } from 'cn';

export const modalIconHoverColor = 'hover:text-[color-mix(in_oklch,currentColor,var(--background)_25%)]';

/**
 * Botão "X" (fechar) de modais, diálogos e painéis laterais: o mesmo botão só de ícone do app (redondo, no cinza dos
 * secundários, hover um pouco mais escuro; desde 17/12/2026, antes um ícone solto sem fundo). Nas telas de toque, a área
 * de toque cresce por uma camada invisível, sem mudar o desenho.
 */
export const closeButtonClass =
  'close-button relative pointer-coarse:before:absolute pointer-coarse:before:-inset-1.5';
