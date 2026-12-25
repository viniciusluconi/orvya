import type { Color } from './themed';

const HEX = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i;
const RGBA = /^rgba\((\d+, \d+, \d+), ([\d.]+)\)$/;

let count = 0;

/**
 * O Android não tem uma cor que troque sozinha com o tema. Aqui cada par vira um texto só dele: a cor clara, escrita com um
 * número em espaços no fim. O sistema a lê como a clara; quem desenha a tela (src/android/paint.ts) reconhece o par e põe a
 * versão do tema de agora.
 */
export function dynamicColor(light: string, _dark: string): Color {
  const hex = HEX.exec(light);
  const [base, opacity] = hex
    ? [
        hex
          .slice(1)
          .map((part) => Number.parseInt(part, 16))
          .join(', '),
        '1',
      ]
    : (RGBA.exec(light)?.slice(1) ?? []);
  if (!base) throw new Error(`Cor fora do formato do tema: ${light}`);
  const mark = (++count).toString(2).replaceAll('0', ' ').replaceAll('1', '\t');
  return `rgba(${base}, ${opacity}${mark})`;
}
