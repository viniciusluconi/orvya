import { ITEM_LANGUAGE, parseItems } from './itemBlock';
import { safeHref } from './links';

/**
 * Markdown das respostas do Assistente como uma árvore de blocos e trechos, que a tela desenha com componentes nativos. A
 * mesma árvore vira texto corrido (copiar e compartilhar) e HTML escapado (minuta salva nos documentos). Cobre o que o
 * Assistente escreve: títulos, parágrafos, listas com níveis, citação, código, linha, tabela, negrito, itálico, tachado,
 * destaques em cor e links. Nenhuma imagem é baixada, e HTML no meio do texto aparece como texto.
 */

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'strong' | 'em' | 'del' | 'danger' | 'success'; c: Inline[] }
  | { t: 'code'; v: string }
  | { t: 'link'; href: string; c: Inline[] }
  | { t: 'br' };

export type Align = 'left' | 'center' | 'right' | null;

export type Block =
  | { t: 'h'; level: number; c: Inline[] }
  | { t: 'p'; c: Inline[] }
  | { t: 'ul' | 'ol'; start: number; items: Block[][] }
  | { t: 'quote'; c: Block[] }
  | { t: 'code'; lang: string; v: string }
  | { t: 'hr' }
  | { t: 'table'; head: Inline[][]; align: Align[]; rows: Inline[][][] };

const LIST = /^(\s*)([-*+]|\d{1,3}[.)])\s+(.*)$/;
const FENCE = /^\s{0,3}(```+|~~~+)\s*([\w+#.-]*)\s*$/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const RULE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE = /^\s{0,3}>\s?/;
const TABLE_SEPARATOR = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;

const indentOf = (line: string) => line.length - line.trimStart().length;
const isTableStart = (lines: string[], i: number) =>
  lines[i].includes('|') &&
  i + 1 < lines.length &&
  lines[i + 1].includes('-') &&
  TABLE_SEPARATOR.test(lines[i + 1]);
const startsBlock = (lines: string[], i: number) =>
  [FENCE, HEADING, RULE, QUOTE, LIST].some((pattern) => pattern.test(lines[i])) || isTableStart(lines, i);

function splitRow(line: string): string[] {
  let row = line.trim();
  if (row.startsWith('|')) row = row.slice(1);
  if (row.endsWith('|') && !row.endsWith('\\|')) row = row.slice(0, -1);
  return row.split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, '|'));
}

const alignOf = (cell: string): Align => {
  if (cell.endsWith(':')) return cell.startsWith(':') ? 'center' : 'right';
  return cell.startsWith(':') ? 'left' : null;
};

/** Um bloco e o trecho do texto de onde ele saiu: durante a resposta, só o último muda. */
export interface SourceBlock {
  block: Block;
  source: string;
}

export function parseSourceBlocks(source: string): SourceBlock[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const out: SourceBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    if (!lines[i].trim()) {
      i++;
      continue;
    }
    const start = i;
    const [block, next] = parseBlock(lines, i);
    i = next;
    out.push({ block, source: lines.slice(start, next).join('\n') });
  }
  return out;
}

export const parseBlocks = (source: string): Block[] => parseSourceBlocks(source).map(({ block }) => block);

/** O bloco que começa na linha `i` e a linha seguinte a ele. */
function parseBlock(lines: string[], i: number): [Block, number] {
  const line = lines[i];

  const fence = FENCE.exec(line);
  if (fence) {
    const close = new RegExp(`^\\s{0,3}\\${fence[1][0]}{${fence[1].length},}\\s*$`);
    const body: string[] = [];
    i++;
    while (i < lines.length && !close.test(lines[i])) body.push(lines[i++]);
    return [{ t: 'code', lang: fence[2], v: body.join('\n') }, i + 1];
  }

  const heading = HEADING.exec(line);
  if (heading) return [{ t: 'h', level: heading[1].length, c: parseInline(heading[2]) }, i + 1];

  if (RULE.test(line)) return [{ t: 'hr' }, i + 1];

  if (isTableStart(lines, i)) {
    const head = splitRow(line);
    const align = splitRow(lines[i + 1]).map(alignOf);
    const rows: Inline[][][] = [];
    i += 2;
    while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
      const cells = splitRow(lines[i++]);
      rows.push(head.map((_, n) => parseInline(cells[n] ?? '')));
    }
    return [
      {
        t: 'table',
        head: head.map((cell) => parseInline(cell)),
        align: head.map((_, n) => align[n] ?? null),
        rows,
      },
      i,
    ];
  }

  if (QUOTE.test(line)) {
    const body: string[] = [];
    while (i < lines.length && lines[i].trim() && (QUOTE.test(lines[i]) || !startsBlock(lines, i)))
      body.push(lines[i++].replace(QUOTE, ''));
    return [{ t: 'quote', c: parseBlocks(body.join('\n')) }, i];
  }

  if (LIST.test(line)) return parseList(lines, i);

  const paragraph: string[] = [];
  while (i < lines.length && lines[i].trim() && (!paragraph.length || !startsBlock(lines, i)))
    paragraph.push(lines[i++].trim());
  return [{ t: 'p', c: parseInline(paragraph.join('\n')) }, i];
}

function parseList(lines: string[], start: number): [Block, number] {
  const [, margin, marker] = LIST.exec(lines[start]) as RegExpExecArray;
  const indent = margin.length;
  const ordered = /\d/.test(marker);
  /** A linha continua esta lista: mesmo recuo e mesmo tipo de marcador. */
  const isSibling = (item: RegExpExecArray) =>
    item[1].length >= indent && item[1].length < indent + 2 && /\d/.test(item[2]) === ordered;
  const items: string[][] = [];
  let offset = 0;
  let i = start;
  while (i < lines.length) {
    const line = lines[i];
    const item = LIST.exec(line);
    const current = items[items.length - 1];
    if (item && item[1].length < indent + 2) {
      if (!isSibling(item)) break;
      items.push([item[3]]);
      offset = item[1].length + item[2].length + 1;
    } else if (!line.trim()) {
      let next = i + 1;
      while (next < lines.length && !lines[next].trim()) next++;
      const after = lines[next];
      const sibling = after === undefined ? null : LIST.exec(after);
      if (after === undefined || !(indentOf(after) >= indent + 2 || (sibling && isSibling(sibling)))) break;
      current.push('');
    } else if (indentOf(line) >= indent + 2) {
      current.push(line.slice(Math.min(indentOf(line), offset)));
    } else if (lines[i - 1].trim() && !startsBlock(lines, i)) {
      // Linha sem recuo logo abaixo do item: continua o parágrafo dele.
      current.push(line.trim());
    } else break;
    i++;
  }
  return [
    {
      t: ordered ? 'ol' : 'ul',
      start: ordered ? Number.parseInt(marker, 10) : 1,
      items: items.map((body) => parseBlocks(body.join('\n').replace(/^\[([ xX])\]\s+/, checkbox))),
    },
    i,
  ];
}

/** "- [ ] item" das listas de conferência. */
const checkbox = (_: string, mark: string) => (mark === ' ' ? '☐ ' : '☑ ');

const ESCAPABLE = /[\\`*_~[\]()#+\-.!|>{}]/;
const WORD = /[\p{L}\p{N}]/u;
/** !!vermelho!! e ++verde++, com texto colado nas marcas: o "C++" de uma frase não vira destaque. */
const TONE = /^(!!|\+\+)(\S|\S.*?\S)\1/u;
const LINE_BREAK = /^<br\s*\/?>/i;
const BARE_URL = /^https?:\/\/[^\s<>()]*[^\s<>().,;:!?'"*_]/i;

/** Fim do colchete ou do parêntese que abre em `i`, contando os que vêm dentro dele; -1 se não fecha. */
function closingPair(source: string, i: number, [open, close]: '[]' | '()'): number {
  let depth = 0;
  for (let n = i; n < source.length; n++) {
    if (source[n] === '\\') n++;
    else if (source[n] === open) depth++;
    else if (source[n] === close && --depth === 0) return n;
  }
  return -1;
}

/** Fim do itálico que abre em `i`; -1 se ele não fecha na mesma linha. `_` no meio de uma palavra não é marca. */
function closingEmphasis(source: string, i: number): number {
  const mark = source[i];
  if (source[i + 1] === mark || (mark === '_' && i > 0 && WORD.test(source[i - 1]))) return -1;
  let end = source.indexOf(mark, i + 1);
  while (end >= 0 && source[end + 1] === mark) end = source.indexOf(mark, end + 2);
  const inner = source.slice(i + 1, end);
  if (end <= i + 1 || /^\s|\s$|\n/.test(inner)) return -1;
  return mark === '_' && WORD.test(source[end + 1] ?? '') ? -1 : end;
}

/** Trechos de um texto corrido. Marca sem par aparece como texto. */
export function parseInline(source: string): Inline[] {
  const out: Inline[] = [];
  let text = '';
  const push = (node: Inline) => {
    if (text) out.push({ t: 'text', v: text });
    text = '';
    out.push(node);
  };
  let i = 0;
  while (i < source.length) {
    const char = source[i];
    const rest = source.slice(i);
    if (char === '\\' && ESCAPABLE.test(source[i + 1] ?? '')) {
      text += source[i + 1];
      i += 2;
      continue;
    }
    if (char === '\n') {
      push({ t: 'br' });
      i++;
      continue;
    }
    if (char === '<' && LINE_BREAK.test(rest)) {
      push({ t: 'br' });
      i += (LINE_BREAK.exec(rest) as RegExpExecArray)[0].length;
      continue;
    }
    if (char === '`') {
      const end = source.indexOf('`', i + 1);
      if (end > i + 1) {
        push({ t: 'code', v: source.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }
    const pair = rest.slice(0, 2);
    if (pair === '**' || pair === '__' || pair === '~~') {
      const end = source.indexOf(pair, i + 2);
      const inner = end > i + 2 ? source.slice(i + 2, end) : '';
      const inWord =
        pair === '__' && ((i > 0 && WORD.test(source[i - 1])) || WORD.test(source[end + 2] ?? ''));
      if (inner && !/^\s|\s$/.test(inner) && !inWord) {
        push({ t: pair === '~~' ? 'del' : 'strong', c: parseInline(inner) });
        i = end + 2;
        continue;
      }
    }
    const tone = char === '!' || char === '+' ? TONE.exec(rest) : null;
    if (tone) {
      push({ t: tone[1] === '!!' ? 'danger' : 'success', c: parseInline(tone[2]) });
      i += tone[0].length;
      continue;
    }
    if (char === '*' || char === '_') {
      const end = closingEmphasis(source, i);
      if (end > 0) {
        push({ t: 'em', c: parseInline(source.slice(i + 1, end)) });
        i = end + 1;
        continue;
      }
    }
    const image = char === '!' && source[i + 1] === '[';
    if (char === '[' || image) {
      const open = image ? i + 1 : i;
      const close = closingPair(source, open, '[]');
      const end = close > 0 && source[close + 1] === '(' ? closingPair(source, close + 1, '()') : -1;
      const label = source.slice(open + 1, close);
      const href = end > 0 && !image ? safeHref(source.slice(close + 2, end).split(/\s+"/)[0]) : null;
      if (end > 0) {
        // Imagem nunca é baixada (levaria dados para fora) e destino recusado não vira link: fica só o nome.
        if (href) push({ t: 'link', href, c: parseInline(label) });
        else if (image) text += label ? `[${label}]` : '';
        else for (const node of parseInline(label)) push(node);
        i = end + 1;
        continue;
      }
    }
    const url =
      (char === 'h' || char === 'H') && (i === 0 || /[\s(]/.test(source[i - 1])) && BARE_URL.exec(rest);
    if (url) {
      push({ t: 'link', href: url[0], c: [{ t: 'text', v: url[0] }] });
      i += url[0].length;
      continue;
    }
    text += char;
    i++;
  }
  if (text) out.push({ t: 'text', v: text });
  return out;
}

const MARKS = ['**', '!!', '++', '~~', '`'];
/** Marcador sozinho no fim: ainda não dá para saber o que ele abre. */
const LONE_MARKER = /^\s*(?:#{1,6}|[-*+>]|\d{1,3}[.)]?|`{1,3}[\w+#.-]*)\s*$/;

/**
 * Texto ainda chegando: fecha no fim o destaque aberto e esconde o começo de link, de título ou de tabela, para a pessoa
 * nunca ver as marcas piscando.
 */
export function settleMarkdown(text: string): string {
  const cut = text.lastIndexOf('\n') + 1;
  const settled = LONE_MARKER.test(text.slice(cut)) ? text.slice(0, cut) : text;
  // Dentro de um bloco de código, tudo é texto.
  if ((settled.match(/^\s{0,3}(?:```|~~~)/gm)?.length ?? 0) % 2) return settled;
  const start = settled.lastIndexOf('\n\n') + 1;
  let tail = settled.slice(start);
  const lines = tail.trim().split('\n');
  if (lines[0].startsWith('|') && !TABLE_SEPARATOR.test(lines[1] ?? '')) return settled.slice(0, start);
  tail = tail.replace(/!?\[([^\]\n]*)\]\([^)\n]*$/, '$1').replace(/!?\[([^\]\n]*)\]?$/, '$1');
  if (/(?:^|[^*])\*$/.test(tail)) tail = tail.slice(0, -1);
  for (const mark of MARKS) {
    if (tail.split(mark).length % 2) continue;
    const open = tail.lastIndexOf(mark);
    const inner = tail.slice(open + mark.length).trimEnd();
    tail = inner && !/^\s/.test(inner) ? tail.trimEnd() + mark : tail.slice(0, open) + inner;
  }
  return settled.slice(0, start) + tail;
}

/** Os trechos sem marcação. */
export const plainText = (nodes: Inline[]): string =>
  nodes
    .map((node) => {
      if (node.t === 'br') return '\n';
      return node.t === 'text' || node.t === 'code' ? node.v : plainText(node.c);
    })
    .join('');

function itemsText(code: string): string {
  const plain = (value: string) => plainText(parseInline(value));
  return parseItems(code)
    .map(({ kind, title, rows }) =>
      [
        kind ? `${kind}: ${plain(title)}` : plain(title),
        ...rows.map((row) => (row.label ? `${row.label}: ${plain(row.value)}` : plain(row.value))),
      ].join('\n'),
    )
    .join('\n\n');
}

function blockText(block: Block, depth = 0): string {
  switch (block.t) {
    case 'h':
    case 'p':
      return plainText(block.c);
    case 'ul':
    case 'ol':
      return block.items
        .map((item, n) => {
          const marker = block.t === 'ol' ? `${block.start + n}.` : '•';
          return `${'  '.repeat(depth)}${marker} ${item.map((child) => blockText(child, depth + 1)).join('\n')}`;
        })
        .join('\n');
    case 'quote':
      return block.c.map((child) => blockText(child, depth)).join('\n\n');
    case 'code':
      return block.lang === ITEM_LANGUAGE ? itemsText(block.v) : block.v;
    case 'hr':
      return '———';
    case 'table':
      return tableText(block);
  }
}

export const tableText = ({ head, rows }: Extract<Block, { t: 'table' }>) =>
  [head, ...rows].map((row) => row.map(plainText).join(' | ')).join('\n');

/** Texto corrido, sem marcação, para copiar e compartilhar. */
export const markdownToText = (text: string): string =>
  parseBlocks(text)
    .map((block) => blockText(block))
    .join('\n\n');

const escape = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const element = (tag: string, inner: string, attributes = '') => `<${tag}${attributes}>${inner}</${tag}>`;

const inlineHtml = (nodes: Inline[]): string =>
  nodes
    .map((node) => {
      switch (node.t) {
        case 'text':
          return escape(node.v);
        case 'br':
          return '<br>';
        case 'code':
          return element('code', escape(node.v));
        case 'link':
          // Endereço de tela do Orvya não faz sentido num documento.
          return /^[/?]/.test(node.href)
            ? inlineHtml(node.c)
            : element('a', inlineHtml(node.c), ` href="${escape(node.href)}"`);
        case 'em':
          return element('em', inlineHtml(node.c));
        case 'del':
          return element('s', inlineHtml(node.c));
        default:
          return element('strong', inlineHtml(node.c));
      }
    })
    .join('');

function blockHtml(block: Block): string {
  switch (block.t) {
    case 'h':
      return element(`h${Math.min(block.level, 4)}`, inlineHtml(block.c));
    case 'p':
      return element('p', inlineHtml(block.c));
    case 'ul':
    case 'ol':
      return element(
        block.t,
        block.items.map((item) => element('li', item.map(blockHtml).join(''))).join(''),
        block.t === 'ol' && block.start !== 1 ? ` start="${block.start}"` : '',
      );
    case 'quote':
      return element('blockquote', block.c.map(blockHtml).join(''));
    case 'code':
      return element('pre', element('code', escape(block.v)));
    case 'hr':
      return '<hr>';
    case 'table': {
      const row = (cells: Inline[][], tag: 'th' | 'td') =>
        element('tr', cells.map((cell) => element(tag, inlineHtml(cell))).join(''));
      return element(
        'table',
        element('thead', row(block.head, 'th')) +
          element('tbody', block.rows.map((cells) => row(cells, 'td')).join('')),
      );
    }
  }
}

/** HTML escapado da minuta, para virar documento do Orvya. O servidor ainda o confere. */
export const markdownToHtml = (text: string): string => parseBlocks(text).map(blockHtml).join('');
