import type { ITheme } from '@xterm/xterm';

/**
 * As cores do terminal: o fundo, o texto e as 16 cores que os programas pedem pelo número. São cores escritas à mão, fora de
 * packages/tokens: o terminal não lê variáveis do CSS, e a paleta do Orvya não tem ciano nem magenta. As do
 * Orvya saem dela; as outras são as publicadas pelos temas de mesmo nome. A moldura da CLI usa os papéis de cor do app, no
 * escuro ou no claro conforme o tema.
 */
export interface Scheme {
  key: string;
  label: string;
  dark: boolean;
  background: string;
  foreground: string;
  cursor: string;
  selection: string;
  /** Preto, vermelho, verde, amarelo, azul, magenta, ciano e branco; depois, os claros. */
  ansi: string;
}

export const SCHEMES: Scheme[] = [
  {
    key: 'orvya',
    label: 'Orvya escuro',
    dark: true,
    background: '#101416',
    foreground: '#e0e3e6',
    cursor: '#a1c9fd',
    selection: '#1b4975',
    ansi: '#363a3c #ff8a80 #7fd6a4 #ffc765 #7fb2ff #e6a5e0 #74d3e6 #c0c7cd #71787e #ffb4ab #aaf2cb #ffddb2 #a1c9fd #f6c9f1 #a8e8f5 #ffffff',
  },
  {
    key: 'orvya-claro',
    label: 'Orvya claro',
    dark: false,
    background: '#ffffff',
    foreground: '#181c1f',
    cursor: '#2f4be3',
    selection: '#d2e4ff',
    ansi: '#181c1f #ba1a1a #236a4c #825500 #2f4be3 #8e3d8a #00687a #71787e #41484d #d93a32 #098356 #9a6700 #0b61a4 #a9539f #007f95 #8b9297',
  },
  {
    key: 'alto-contraste',
    label: 'Alto contraste',
    dark: true,
    background: '#000000',
    foreground: '#ffffff',
    cursor: '#ffff00',
    selection: '#1b4975',
    ansi: '#4d4d4d #ff6b6b #5fff5f #ffff5f #8fb8ff #ff8fff #5fffff #ffffff #a6a6a6 #ff9c9c #9cff9c #ffffa8 #bcd4ff #ffbcff #a8ffff #ffffff',
  },
  {
    key: 'catppuccin',
    label: 'Catppuccin Mocha',
    dark: true,
    background: '#1e1e2e',
    foreground: '#cdd6f4',
    cursor: '#f5e0dc',
    selection: '#585b70',
    ansi: '#45475a #f38ba8 #a6e3a1 #f9e2af #89b4fa #f5c2e7 #94e2d5 #bac2de #585b70 #f38ba8 #a6e3a1 #f9e2af #89b4fa #f5c2e7 #94e2d5 #a6adc8',
  },
  {
    key: 'dracula',
    label: 'Dracula',
    dark: true,
    background: '#282a36',
    foreground: '#f8f8f2',
    cursor: '#f8f8f2',
    selection: '#44475a',
    ansi: '#21222c #ff5555 #50fa7b #f1fa8c #bd93f9 #ff79c6 #8be9fd #f8f8f2 #6272a4 #ff6e6e #69ff94 #ffffa5 #d6acff #ff92df #a4ffff #ffffff',
  },
  {
    key: 'github-claro',
    label: 'GitHub claro',
    dark: false,
    background: '#ffffff',
    foreground: '#1f2328',
    cursor: '#0969da',
    selection: '#b6e3ff',
    ansi: '#24292f #cf222e #116329 #4d2d00 #0969da #8250df #1b7c83 #6e7781 #57606a #a40e26 #1a7f37 #633c01 #218bff #a475f9 #3192aa #8c959f',
  },
  {
    key: 'gruvbox',
    label: 'Gruvbox escuro',
    dark: true,
    background: '#282828',
    foreground: '#ebdbb2',
    cursor: '#ebdbb2',
    selection: '#504945',
    ansi: '#3c3836 #cc241d #98971a #d79921 #458588 #b16286 #689d6a #a89984 #928374 #fb4934 #b8bb26 #fabd2f #83a598 #d3869b #8ec07c #ebdbb2',
  },
  {
    key: 'monokai',
    label: 'Monokai',
    dark: true,
    background: '#272822',
    foreground: '#f8f8f2',
    cursor: '#f8f8f0',
    selection: '#49483e',
    ansi: '#49483e #f92672 #a6e22e #f4bf75 #66d9ef #ae81ff #a1efe4 #f8f8f2 #75715e #f92672 #a6e22e #f4bf75 #66d9ef #ae81ff #a1efe4 #f9f8f5',
  },
  {
    key: 'nord',
    label: 'Nord',
    dark: true,
    background: '#2e3440',
    foreground: '#d8dee9',
    cursor: '#d8dee9',
    selection: '#434c5e',
    ansi: '#3b4252 #bf616a #a3be8c #ebcb8b #81a1c1 #b48ead #88c0d0 #e5e9f0 #4c566a #bf616a #a3be8c #ebcb8b #81a1c1 #b48ead #8fbcbb #eceff4',
  },
  {
    key: 'one-dark',
    label: 'One Dark',
    dark: true,
    background: '#282c34',
    foreground: '#abb2bf',
    cursor: '#528bff',
    selection: '#3e4451',
    ansi: '#3f4451 #e06c75 #98c379 #e5c07b #61afef #c678dd #56b6c2 #abb2bf #5c6370 #e06c75 #98c379 #e5c07b #61afef #c678dd #56b6c2 #ffffff',
  },
  {
    key: 'solarized',
    label: 'Solarized escuro',
    dark: true,
    background: '#002b36',
    foreground: '#839496',
    cursor: '#93a1a1',
    selection: '#073642',
    ansi: '#073642 #dc322f #859900 #b58900 #268bd2 #d33682 #2aa198 #eee8d5 #586e75 #cb4b16 #859900 #b58900 #839496 #6c71c4 #93a1a1 #fdf6e3',
  },
  {
    key: 'solarized-claro',
    label: 'Solarized claro',
    dark: false,
    background: '#fdf6e3',
    foreground: '#657b83',
    cursor: '#586e75',
    selection: '#eee8d5',
    ansi: '#073642 #dc322f #859900 #b58900 #268bd2 #d33682 #2aa198 #93a1a1 #586e75 #cb4b16 #859900 #b58900 #839496 #6c71c4 #2aa198 #93a1a1',
  },
  {
    key: 'tokyo-night',
    label: 'Tokyo Night',
    dark: true,
    background: '#1a1b26',
    foreground: '#c0caf5',
    cursor: '#c0caf5',
    selection: '#33467c',
    ansi: '#414868 #f7768e #9ece6a #e0af68 #7aa2f7 #bb9af7 #7dcfff #a9b1d6 #565f89 #f7768e #9ece6a #e0af68 #7aa2f7 #bb9af7 #7dcfff #c0caf5',
  },
];

export const schemeOf = (key: string): Scheme => SCHEMES.find((s) => s.key === key) ?? SCHEMES[0];

const NAMES = [
  'black',
  'red',
  'green',
  'yellow',
  'blue',
  'magenta',
  'cyan',
  'white',
  'brightBlack',
  'brightRed',
  'brightGreen',
  'brightYellow',
  'brightBlue',
  'brightMagenta',
  'brightCyan',
  'brightWhite',
] as const;

/** Uma cor da lista do tema, pelo número. */
export const ansi = (scheme: Scheme, index: number): string => scheme.ansi.split(' ')[index];

export function themeOf(scheme: Scheme): ITheme {
  return {
    background: scheme.background,
    foreground: scheme.foreground,
    cursor: scheme.cursor,
    cursorAccent: scheme.background,
    selectionBackground: scheme.selection,
    selectionInactiveBackground: scheme.selection,
    scrollbarSliderBackground: `${scheme.foreground}33`,
    scrollbarSliderHoverBackground: `${scheme.foreground}59`,
    scrollbarSliderActiveBackground: `${scheme.foreground}80`,
    overviewRulerBorder: scheme.background,
    ...Object.fromEntries(NAMES.map((name, i) => [name, ansi(scheme, i)])),
  };
}

/** A cor `a` com uma parte da `b` (0 a 1): o destaque da busca precisa de uma cor cheia, sem transparência. */
export function mix(a: string, b: string, part: number): string {
  const channel = (color: string, i: number) => parseInt(color.slice(1 + i * 2, 3 + i * 2), 16);
  return `#${[0, 1, 2]
    .map((i) =>
      Math.round(channel(a, i) * (1 - part) + channel(b, i) * part)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}
