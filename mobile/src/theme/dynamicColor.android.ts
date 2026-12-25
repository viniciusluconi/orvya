import { processColor } from 'react-native';
import type { Color } from './themed';

let count = 0;

/**
 * O Android não tem uma cor que troque sozinha com o tema. Aqui cada par vira um texto só dele: a cor clara, escrita com um
 * número em espaços no fim. O sistema a lê como a clara; quem desenha a tela (src/android/paint.ts) reconhece o par e põe a
 * versão do tema de agora.
 */
export function dynamicColor(light: string, _dark: string): Color {
  // Uma cor vinda de um texto colado pode estar em qualquer formato; a que nem o sistema entende não pinta nada.
  const packed = Number(processColor(light) ?? 0) >>> 0;
  const [a, r, g, b] = [24, 16, 8, 0].map((shift) => (packed >>> shift) & 255);
  const mark = (++count).toString(2).replaceAll('0', ' ').replaceAll('1', '\t');
  return `rgba(${r}, ${g}, ${b}, ${Number((a / 255).toFixed(3))}${mark})`;
}
