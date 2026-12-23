import { parseHtml, type HtmlNode, type HtmlTag } from '@/lib/html';

/** Leitura do texto de uma publicação: do conteúdo guardado ao que aparece na tela. As mesmas regras do web. */

/** Sem nenhuma destas tags o conteúdo é texto comum, e um "<" é só um sinal de menor. */
const MARKUP =
  /<\/?(?:p|div|span|br|hr|table|thead|tbody|td|th|tr|ul|ol|li|h[1-6]|script|style|a|b|i|u|s|em|strong|font|mark|blockquote)\b[^<>]*>/i;

/** Tags que terminam a linha. */
const LINE_ENDS = new Set<HtmlTag>([
  'br',
  'hr',
  'p',
  'div',
  'tr',
  'li',
  'h1',
  'h2',
  'h3',
  'h4',
  'pre',
  'blockquote',
]);

const plain = (nodes: HtmlNode[]): string =>
  nodes
    .map((node) => {
      if (node.type === 'text') return node.text;
      const text = plain(node.children);
      if (LINE_ENDS.has(node.tag)) return `${text}\n`;
      return node.tag === 'td' || node.tag === 'th' ? `${text} ` : text;
    })
    .join('');

/** Conteúdo em texto, sem tags nem linhas vazias acumuladas. */
export function publicationText(content: string): string {
  return plain(parseHtml(MARKUP.test(content) ? content : content.replace(/</g, '&lt;')))
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\u00a0]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const PREVIEW = 420;
/** Conteúdo de sobra para encher a prévia, sem converter dezenas de páginas a cada linha da lista. */
const PREVIEW_SOURCE = 6000;

/** Começo do texto em uma linha só, para as listas. */
export function publicationPreview(content: string): string {
  const read = (source: string) => publicationText(source).replace(/\s+/g, ' ');
  const start = read(content.slice(0, PREVIEW_SOURCE));
  const text = start.length < PREVIEW && content.length > PREVIEW_SOURCE ? read(content) : start;
  return text.length > PREVIEW ? `${text.slice(0, PREVIEW)}…` : text;
}

export type HighlightKind = 'match' | 'deadline' | 'date';
export interface TextSegment {
  text: string;
  kind?: HighlightKind;
}

// As expressões que o servidor lê para sugerir atividades (PublicationRules::suggestFromText): "prazo de 15 (quinze) dias
// úteis" e datas dd/mm/aaaa, com o horário quando vem logo depois. Também a data por extenso.
const DEADLINE =
  /prazo\s+(?:legal\s+|comum\s+|sucessivo\s+)?de\s+(?:\d{1,3}|[a-zà-ü]+)\s*(?:\([a-zà-ü\s]+\)\s*)?dias?(?:\s+(?:úteis|uteis|corridos))?/giu;
const DATE = /\b\d{2}\/\d{2}\/\d{4}(?:,?\s+(?:às|as)\s+\d{1,2}\s*(?:h|:)\s*\d{0,2}(?:min)?)?/giu;
const LONG_DATE =
  /\b\d{1,2}\s+de\s+(?:janeiro|fevereiro|março|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\s+de\s+\d{4}/giu;

/**
 * Trechos do texto com os destaques: o termo pesquisado na lista (`query`) e, com `rules`, os prazos e as datas. Quando
 * dois se sobrepõem, fica o que começa antes; no empate, o termo pesquisado.
 */
export function highlightSegments(
  text: string,
  { query = '', rules }: { query?: string; rules: boolean },
): TextSegment[] {
  const ranges: { start: number; end: number; kind: HighlightKind; rank: number }[] = [];
  const collect = (pattern: RegExp, kind: HighlightKind, rank: number) => {
    for (const { index, 0: found } of text.matchAll(pattern))
      if (found) ranges.push({ start: index, end: index + found.length, kind, rank });
  };
  const term = query.trim();
  if (term.length >= 2) collect(new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu'), 'match', 0);
  if (rules) {
    collect(DEADLINE, 'deadline', 1);
    collect(DATE, 'date', 2);
    collect(LONG_DATE, 'date', 2);
  }
  ranges.sort((a, b) => a.start - b.start || a.rank - b.rank || b.end - a.end);
  const segments: TextSegment[] = [];
  let at = 0;
  for (const { start, end, kind } of ranges) {
    if (start < at) continue;
    if (start > at) segments.push({ text: text.slice(at, start) });
    segments.push({ text: text.slice(start, end), kind });
    at = end;
  }
  if (at < text.length) segments.push({ text: text.slice(at) });
  return segments;
}

/** Uma linha do texto, ou um pedaço de uma linha longa demais, para desenhar num `Text` só. */
export interface TextBlock {
  /** O que há antes: o pedaço anterior da mesma linha, uma quebra ou uma linha em branco. */
  above: 'piece' | 'line' | 'blank';
  segments: TextSegment[];
}

/**
 * Tamanho máximo de um bloco. Muitos diários mandam páginas inteiras sem nenhuma quebra, e o iPhone não desenha um texto
 * mais alto que cerca de 5 mil pontos.
 */
const BLOCK = 1800;
const SENTENCE_END = /[.;:]\s+(?=[A-ZÀ-Ü0-9])/g;

/** Onde termina o pedaço que começa em `start`: no fim de uma frase ou, sem ela, entre duas palavras. */
function pieceEnd(line: string, start: number): number {
  if (line.length - start <= BLOCK) return line.length;
  const piece = line.slice(start, start + BLOCK);
  let sentence = 0;
  for (const { index, 0: found } of piece.matchAll(SENTENCE_END)) sentence = index + found.length;
  const end = sentence > BLOCK / 2 ? sentence : piece.lastIndexOf(' ') + 1;
  return start + (end || BLOCK);
}

/** Texto em blocos curtos, na ordem, com os destaques distribuídos entre eles. */
export function readingBlocks(segments: TextSegment[]): TextBlock[] {
  const blocks: TextBlock[] = [];
  let index = 0;
  let offset = 0;
  /** Retira os trechos dos próximos caracteres. */
  const take = (length: number): TextSegment[] => {
    const taken: TextSegment[] = [];
    while (length > 0 && index < segments.length) {
      const { text, kind } = segments[index];
      const part = text.slice(offset, offset + length);
      taken.push(kind ? { text: part, kind } : { text: part });
      length -= part.length;
      offset += part.length;
      if (offset >= text.length) {
        index++;
        offset = 0;
      }
    }
    return taken;
  };
  let above: TextBlock['above'] = 'line';
  for (const line of segments
    .map((segment) => segment.text)
    .join('')
    .split('\n')) {
    for (let start = 0; start < line.length;) {
      const end = pieceEnd(line, start);
      blocks.push({ above: start ? 'piece' : above, segments: take(end - start) });
      start = end;
    }
    above = line ? 'line' : 'blank';
    take(1);
  }
  return blocks;
}
