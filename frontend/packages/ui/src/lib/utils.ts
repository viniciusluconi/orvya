export { cn } from 'cn';

export const modalIconHoverColor = 'hover:text-[color-mix(in_oklch,currentColor,var(--background)_25%)]';

/**
 * Botão "X" (fechar) de modais, diálogos e painéis laterais: caixa de 28 px e ícone de
 * 20 px. Ao passar o ponteiro, o ícone clareia e o fundo continua transparente. O lembrete de atividade segue este estilo.
 * Nas telas de toque, a área de toque cresce para 40 px por uma camada invisível, sem mudar o desenho.
 */
export const closeButtonClass =
  `relative size-7 rounded-sm p-0 hover:bg-transparent dark:hover:bg-transparent ${modalIconHoverColor} active:not-aria-[haspopup]:translate-y-0 pointer-coarse:before:absolute pointer-coarse:before:-inset-1.5`;
