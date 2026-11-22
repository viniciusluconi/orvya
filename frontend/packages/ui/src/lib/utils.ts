export { cn } from 'cn';

export const modalIconHoverColor = 'hover:text-[color-mix(in_oklch,currentColor,var(--background)_25%)]';

/**
 * Botão "X" (fechar) de modais, diálogos e painéis laterais: caixa de 28 px e ícone de
 * 20 px. Ao passar o ponteiro, o ícone clareia e o fundo continua transparente. O lembrete de atividade segue este estilo.
 */
export const closeButtonClass =
  `size-7 rounded-sm p-0 hover:bg-transparent dark:hover:bg-transparent ${modalIconHoverColor} active:not-aria-[haspopup]:translate-y-0`;
