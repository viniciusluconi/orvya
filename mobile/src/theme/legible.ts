import { fade, shadesOf, themed, type Color } from './themed';

const HEX = /^#[\da-f]{6}$/i;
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

/** `#rrggbb` de uma cor de texto da web (`#rgb`, `rgb(...)`); com transparência ou fora do formato, nada. */
function solid(color: string): string | null {
  if (HEX.test(color)) return color;
  const short = /^#([\da-f])([\da-f])([\da-f])$/i.exec(color);
  if (short)
    return `#${short
      .slice(1)
      .map((digit) => digit + digit)
      .join('')}`;
  const rgb = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(color);
  return (
    rgb &&
    `#${rgb
      .slice(1)
      .map((part) => Number(part).toString(16).padStart(2, '0'))
      .join('')}`
  );
}

const isGray = (hex: string) => Math.max(...parts(hex)) - Math.min(...parts(hex)) < 24;

/** Clareia aos poucos, sem mudar de cor, até o texto ser lido sobre um bloco escuro. */
function lift(hex: string, over: string): string {
  let lifted = hex;
  for (let step = 1; step <= 10 && contrast(lifted, over) < READABLE; step++)
    lifted = `#${parts(hex)
      .map((part) =>
        Math.round(part + ((255 - part) * step) / 10)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')}`;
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
  const [front, back] = [color && solid(color), background && solid(background)];
  if (back && !(isGray(back) && luminance(back) > 0.8)) {
    const legible = contrast(text.light, back) >= contrast(text.dark, back) ? text.light : text.dark;
    const dark = front && contrast(front, back) >= READABLE ? front : legible;
    return { color: themed(color ?? text.light, dark), background };
  }
  const own = color && (front ? themed(color, isGray(front) ? text.dark : lift(front, theme.block)) : color);
  return {
    ...(own && { color: own }),
    ...(background && { background: back ? themed(background, fade(background, 0)) : background }),
  };
}
