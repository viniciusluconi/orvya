export { cn } from 'cn';

export const modalIconHoverColor = 'hover:text-[color-mix(in_oklch,currentColor,var(--background)_25%)]';

/**
 * Botão "X" (fechar) de modais, diálogos e painéis laterais: caixa de 38 px, como os demais botões de ícone, e ícone de
 * 20 px, sem fundo no hover; em hover o ícone clareia um pouco. Use só no botão de fechar, não nos demais ícones.
 */
export const closeButtonClass =
  `size-9.5 rounded-sm p-0 hover:bg-transparent dark:hover:bg-transparent ${modalIconHoverColor} active:not-aria-[haspopup]:translate-y-0`;
