import type { ColorValue } from 'react-native';
import { dynamicColor } from './dynamicColor';

/** Cor pronta para um estilo: um texto ou a cor do sistema, que troca com o tema. */
export type Color = Exclude<ColorValue, number | null>;

export type Scheme = 'light' | 'dark';

/** A mesma cor no tema claro e no escuro. */
export type Shades = Record<Scheme, string>;

// Uma cor por par: a mesma mistura, pedida a cada desenho de uma tela, devolve sempre o mesmo valor.
const colors = new Map<string, Color>();
const shades = new Map<Color, Shades>();

/** Cor que o próprio sistema troca quando o aparelho passa do claro para o escuro, sem a tela ser desenhada de novo. */
export function themed(light: string, dark: string): Color {
  const key = `${light} ${dark}`;
  const known = colors.get(key);
  if (known !== undefined) return known;
  const color = dynamicColor(light, dark);
  colors.set(key, color);
  shades.set(color, { light, dark });
  return color;
}

/** As duas versões de uma cor do tema. Uma cor solta, como a que vem de um texto, vale a mesma nos dois. */
export const shadesOf = (color: Color): Shades =>
  shades.get(color) ?? { light: color as string, dark: color as string };

/** As duas versões, só quando o valor é uma cor do tema. */
export const pairOf = (value: string): Shades | undefined => shades.get(value);

/** Muda as duas versões de uma cor do mesmo jeito. */
export function eachShade(color: Color, change: (shade: string) => string): Color {
  const { light, dark } = shadesOf(color);
  return themed(change(light), change(dark));
}

const HEX = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i;
const RGBA = /^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/;

/** Vermelho, verde, azul e opacidade de uma cor do tema; sem cor, tudo zero. */
function channels(color: string): number[] {
  const hex = HEX.exec(color);
  if (hex) return [...hex.slice(1).map((part) => Number.parseInt(part, 16)), 1];
  return RGBA.exec(color)?.slice(1).map(Number) ?? [0, 0, 0, 0];
}

/** Cor com transparência. */
export function fade(color: string, opacity: number): string {
  const [r, g, b, own] = channels(color);
  return `rgba(${r}, ${g}, ${b}, ${Number((own * opacity).toFixed(3))})`;
}

/** O mesmo, com uma cor do tema: vale para as duas versões dela. */
export const alpha = (color: Color, opacity: number) => eachShade(color, (shade) => fade(shade, opacity));

/** Tom opaco: uma parte da cor sobre um fundo. A linha que cobre as ações de arrastar não pode ser transparente. */
export function mix(color: string, part: number, over: string): string {
  const [front, back] = [channels(color), channels(over)];
  const parts = [0, 1, 2].map((i) => Math.round(front[i] * part + back[i] * (1 - part)));
  return `#${parts.map((value) => value.toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}
