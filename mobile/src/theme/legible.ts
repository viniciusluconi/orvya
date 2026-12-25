import { fade, shadesOf, themed, type Color } from './themed';

/** Contraste mínimo de texto comum nas regras de acessibilidade. */
export const READABLE = 4.5;

const parts = (hex: string) => [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16));

function luminance(hex: string) {
  const [r, g, b] = parts(hex).map((part) => {
    const value = part / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Contraste entre duas cores `#rrggbb`, de 1 (iguais) a 21 (preto no branco). */
export function contrast(first: string, second: string): number {
  const [light, dark] = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

const toHex = (values: number[]) =>
  `#${values.map((value) => Math.round(value).toString(16).padStart(2, '0')).join('')}`;

/** Cor de um texto da web (`#rgb`, `#rrggbbaa`, `rgba(...)`) separada da opacidade dela; fora do formato, nada. */
function parse(color: string): { hex: string; opacity: number } | null {
  const digits = /^#([\da-f]{3,8})$/i.exec(color)?.[1];
  if (digits) {
    const long = digits.length > 4 ? digits : digits.replace(/./g, '$&$&');
    if (long.length !== 6 && long.length !== 8) return null;
    return {
      hex: `#${long.slice(0, 6)}`,
      opacity: long.length === 8 ? Number.parseInt(long.slice(6), 16) / 255 : 1,
    };
  }
  const values = /^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/.exec(color)?.slice(1);
  return values ? { hex: toHex(values.slice(0, 3).map(Number)), opacity: Number(values[3] ?? 1) } : null;
}

/** O que se vê de uma cor com transparência sobre um fundo. */
const over = ({ hex, opacity }: { hex: string; opacity: number }, paper: string) =>
  toHex(parts(hex).map((part, i) => part * opacity + parts(paper)[i] * (1 - opacity)));

const isGray = (hex: string) => Math.max(...parts(hex)) - Math.min(...parts(hex)) < 24;

/** Clareia aos poucos, sem mudar de cor, até o texto ser lido sobre um bloco escuro. */
function lift(hex: string, over: string): string {
  let lifted = hex;
  for (let step = 1; step <= 10 && contrast(lifted, over) < READABLE; step++)
    lifted = toHex(parts(hex).map((part) => part + ((255 - part) * step) / 10));
  return lifted;
}

export interface Paint {
  color?: Color;
  background?: Color;
}

/**
 * Cores de um texto formatado, escolhidas para o papel branco. No claro, ficam como vieram. No escuro, o preto e os cinzas
 * viram o texto do app, as outras clareiam até serem lidas, o fundo branco some e, sobre um fundo claro, o texto é escuro.
 */
export function paintOf(
  { color, background }: { color?: string; background?: string },
  theme: { text: Color; block: string },
): Paint {
  const text = shadesOf(theme.text);
  const front = color ? parse(color) : null;
  const back = background ? parse(background) : null;
  const paper = back && isGray(back.hex) && luminance(back.hex) > 0.8;
  if (back?.opacity && !paper) {
    const seen = over(back, theme.block);
    const legible = contrast(text.light, seen) >= contrast(text.dark, seen) ? text.light : text.dark;
    const dark = front && contrast(front.hex, seen) >= READABLE ? front.hex : legible;
    return { color: themed(color ?? text.light, dark), background };
  }
  const own =
    front?.opacity && color
      ? themed(color, isGray(front.hex) ? text.dark : lift(front.hex, theme.block))
      : color;
  return {
    ...(own && { color: own }),
    ...(background && { background: paper ? themed(background, fade(back.hex, 0)) : background }),
  };
}
