import type { ITheme } from '@xterm/xterm';
import { getAppTheme, themeColor } from '@/lib/theme';

export const CLI_FONT_SIZE = 11;

/** Usa os mesmos tokens do painel, convertidos para sRGB para o canvas do xterm. */
export function cliTerminalTheme(): ITheme {
  const color = themeColor;
  const dark = getAppTheme() === 'dark';
  return {
    background: color('--background'), foreground: color('--foreground'),
    // O cursor também precisa aparecer sobre fundos claros/escuros enviados pelo CLI.
    cursor: color('--color-neutral-500'), cursorAccent: color('--color-white'),
    selectionBackground: color('--selection'), selectionForeground: color('--selection-foreground'),
    // Preto e branco ANSI também são usados como fundos; não podem virar a mesma cor.
    black: color('--color-neutral-950'), brightBlack: color('--muted-foreground'),
    red: color('--destructive'), brightRed: color('--destructive'),
    green: color('--success'), brightGreen: color('--success'),
    yellow: color('--warning'), brightYellow: color('--warning'),
    blue: color('--primary-text'), brightBlue: color('--primary-text-hover'),
    magenta: color(dark ? '--color-purple-400' : '--color-purple-700'), brightMagenta: color(dark ? '--color-purple-300' : '--color-purple-600'),
    cyan: color(dark ? '--color-cyan-400' : '--color-cyan-700'), brightCyan: color(dark ? '--color-cyan-300' : '--color-cyan-600'),
    white: color('--color-neutral-200'), brightWhite: color('--color-white'),
  };
}
