import type { Area } from '@/lib/refresh';

/** Áreas do app que mudam quando uma alteração autorizada é gravada, pelo nome da ferramenta. */
export function areasOf(tool: string): Area[] {
  if (tool.endsWith('_atividade')) return ['activities'];
  if (tool.endsWith('_processo')) return ['matters'];
  if (tool.endsWith('_contato')) return ['contacts'];
  if (/cobranca|nota_fiscal/.test(tool)) return ['billing', 'financial'];
  return tool.includes('envelope') ? ['odsign'] : [];
}

export interface Piece {
  text: string;
  changed: boolean;
}

/** Acima disto (palavras de um texto vezes as do outro), a comparação pesaria no celular: tudo sai como novo. */
const TOO_LONG = 200_000;

/**
 * O valor novo em trechos, com o que mudou em relação ao antigo marcado: comparação palavra a palavra (maior subsequência
 * comum). O espaço entre duas palavras alteradas entra no destaque.
 */
export function changedPieces(before: string, after: string): Piece[] {
  const words = (text: string) => text.split(/(\s+)/).filter(Boolean);
  const old = words(before);
  const now = words(after);
  if (!old.length || old.length * now.length > TOO_LONG) return [{ text: after, changed: true }];
  const common = Array.from({ length: old.length + 1 }, () => new Uint16Array(now.length + 1));
  for (let i = old.length - 1; i >= 0; i--)
    for (let j = now.length - 1; j >= 0; j--)
      common[i][j] =
        old[i] === now[j] ? common[i + 1][j + 1] + 1 : Math.max(common[i + 1][j], common[i][j + 1]);
  const changed: boolean[] = [];
  for (let i = 0, j = 0; j < now.length;) {
    if (i < old.length && old[i] === now[j]) {
      changed.push(false);
      i++;
      j++;
    } else if (i < old.length && common[i + 1][j] >= common[i][j + 1]) i++;
    else {
      changed.push(true);
      j++;
    }
  }
  const pieces: Piece[] = [];
  now.forEach((text, k) => {
    const mark = /^\s+$/.test(text)
      ? !text.includes('\n') && !!changed[k - 1] && !!changed[k + 1]
      : changed[k];
    const last = pieces.at(-1);
    if (last?.changed === mark) last.text += text;
    else pieces.push({ text, changed: mark });
  });
  return pieces;
}

/** Os trechos divididos nas linhas do texto. */
function toLines(pieces: Piece[]): Piece[][] {
  const lines: Piece[][] = [[]];
  for (const { text, changed } of pieces)
    text.split('\n').forEach((part, n) => {
      if (n > 0) lines.push([]);
      if (part) lines[lines.length - 1].push({ text: part, changed });
    });
  return lines;
}

const isEmpty = (value: string | null) => !value || value === '—';

/** Linhas do valor novo; em textos longos, só as alteradas, com `null` no lugar das que ficaram de fora. */
export function changedLines(before: string, after: string): (Piece[] | null)[] {
  const lines = toLines(changedPieces(isEmpty(before) ? '' : before, after));
  const touched = lines.map((line) => line.some((piece) => piece.changed));
  if (lines.length <= 3 || !touched.some(Boolean)) return lines;
  return lines.flatMap((line, n) => {
    if (touched[n]) return [line];
    return n === 0 || touched[n - 1] ? [null] : [];
  });
}

/** O campo ficou sem valor. */
export const isCleared = isEmpty;
