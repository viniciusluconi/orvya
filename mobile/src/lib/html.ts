/**
 * Texto formatado que vem do servidor (registros, andamentos, anotações) sem navegador embutido: leitura do HTML numa
 * árvore tipada, blocos prontos para desenhar, resumo em uma linha e a edição como texto simples.
 *
 * O servidor só guarda uma lista curta de tags e estilos (`backend/app/Core/Support/Sanitize.php`), mas aqui nada é
 * presumido: script, estilo e outros conteúdos que não são texto saem, tags desconhecidas somem e o texto delas fica, e
 * HTML quebrado ou malicioso nunca trava nem estoura a pilha (uma passada só, com profundidade limitada).
 */

export type HtmlAlign = 'left' | 'center' | 'right' | 'justify';

export type HtmlTag =
  | 'p'
  | 'div'
  | 'h1'
  | 'h2'
  | 'h3'
  | 'h4'
  | 'pre'
  | 'blockquote'
  | 'ul'
  | 'ol'
  | 'li'
  | 'table'
  | 'tr'
  | 'td'
  | 'th'
  | 'hr'
  | 'br'
  | 'strong'
  | 'em'
  | 'u'
  | 's'
  | 'code'
  | 'mark'
  | 'span'
  | 'a';

export interface HtmlText {
  type: 'text';
  text: string;
}

/**
 * Elemento da árvore. Garantias: `ul` e `ol` só têm `li`; `table` só tem `tr`; `tr` só tem `td` e `th`; `href` só existe
 * com http, https, mailto ou tel; as cores são sempre válidas no React Native.
 */
export interface HtmlElement {
  type: 'element';
  tag: HtmlTag;
  children: HtmlNode[];
  color?: string;
  background?: string;
  align?: HtmlAlign;
  href?: string;
  colSpan?: number;
  rowSpan?: number;
}

export type HtmlNode = HtmlText | HtmlElement;

type Html = string | null | undefined;

/** Tags que equivalem a outra. As demais desconhecidas somem e o conteúdo delas fica. */
const TAGS: Record<string, HtmlTag> = {
  ...Object.fromEntries(
    (
      'p div h1 h2 h3 h4 pre blockquote ul ol li table tr td th hr br strong em u s code mark span a'.split(
        ' ',
      ) as HtmlTag[]
    ).map((tag) => [tag, tag]),
  ),
  b: 'strong',
  i: 'em',
  ins: 'u',
  del: 's',
  strike: 's',
  h5: 'h4',
  h6: 'h4',
  menu: 'ul',
  // Blocos sem estilo próprio: sem isto, o texto de um grudaria no do outro.
  ...Object.fromEntries(
    'section article header footer main nav aside address center figure figcaption dl dt dd form fieldset'
      .split(' ')
      .map((tag) => [tag, 'div' as const]),
  ),
};

/** O conteúdo destas não é texto para leitura. */
const DROPPED = new Set(
  'script style textarea title noscript iframe template option select svg math object xmp noembed noframes'.split(
    ' ',
  ),
);

const BLOCKS = new Set<HtmlTag>([
  'p',
  'div',
  'h1',
  'h2',
  'h3',
  'h4',
  'pre',
  'blockquote',
  'ul',
  'ol',
  'li',
  'table',
  'hr',
]);
const HEADINGS = new Set<HtmlTag>(['h1', 'h2', 'h3', 'h4']);
const CELLS = new Set<HtmlTag>(['td', 'th']);
const CELL_LIMIT = new Set<HtmlTag>(['table', 'td', 'th']);
const ITEM_LIMIT = new Set<HtmlTag>(['ul', 'ol', 'table', 'td', 'th']);
const INLINE_LIMIT = new Set<HtmlTag>(['li', 'ul', 'ol', 'table', 'tr', 'td', 'th']);

/** Bem acima de qualquer texto real; protege as funções recursivas e o desenho de aninhamento sem fim. */
const MAX_DEPTH = 64;
const MAX_SPAN = 50;

const BLANK = /^[ \t\n\f\r]*$/;
const TAG_NAME = /[^\s/>]+/y;
const ATTRIBUTE = /([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;

// Letras e sinais do Latin-1, de 160 a 255, na ordem dos códigos.
const LATIN =
  'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml'.split(
    ' ',
  );

const ENTITIES = new Map<string, string>([
  ...LATIN.map((name, index) => [name, String.fromCharCode(160 + index)] as const),
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
  ['ndash', '\u2013'],
  ['mdash', '\u2014'],
  ['lsquo', '\u2018'],
  ['rsquo', '\u2019'],
  ['sbquo', '\u201a'],
  ['ldquo', '\u201c'],
  ['rdquo', '\u201d'],
  ['bdquo', '\u201e'],
  ['bull', '\u2022'],
  ['hellip', '\u2026'],
  ['euro', '\u20ac'],
  ['trade', '\u2122'],
  ['rarr', '\u2192'],
  ['larr', '\u2190'],
  ['ensp', '\u2002'],
  ['emsp', '\u2003'],
  ['thinsp', '\u2009'],
  ['zwnj', '\u200c'],
  ['zwj', '\u200d'],
]);

// Códigos de 128 a 159 escritos por programas do Windows, que o navegador lê como aspas, travessões e afins.
const WINDOWS =
  '\u20ac\u0081\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u008d\u017d\u008f\u0090\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u009d\u017e\u0178';

function decodeEntities(text: string): string {
  if (!text.includes('&')) return text;
  return text.replace(
    /&(?:#x([\da-f]{1,8})|#(\d{1,10})|([a-z][a-z\d]{1,9}));/gi,
    (whole, hex, decimal, name) => {
      if (name) return ENTITIES.get(name) ?? ENTITIES.get(name.toLowerCase()) ?? whole;
      const code = hex ? Number.parseInt(hex, 16) : Number(decimal);
      if (code >= 128 && code < 160) return WINDOWS[code - 128];
      if (code === 0 || code > 0x10ffff || (code >= 0xd800 && code < 0xe000)) return '\ufffd';
      return String.fromCodePoint(code);
    },
  );
}

/** Só endereços que o app abre. Espaços e caracteres de controle saem, como no navegador ("java\nscript:"). */
function safeHref(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const href = value.replace(/[\u0000-\u0020\u007f-\u009f\u200b-\u200f\u2028\u2029\ufeff]+/g, '');
  const match = /^(https?:\/\/|mailto:|tel:)[^/]/i.exec(href);
  return match ? match[1].toLowerCase() + href.slice(match[1].length) : undefined;
}

function safeColor(value: string): string | undefined {
  if (/^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(value)) return value.toLowerCase();
  const rgb = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,\s*(\d?\.?\d+)\s*)?\)$/i.exec(
    value,
  );
  if (!rgb) return undefined;
  const [r, g, b] = rgb.slice(1, 4).map((part) => Math.min(255, Number(part)));
  return rgb[4] === undefined
    ? `rgb(${r}, ${g}, ${b})`
    : `rgba(${r}, ${g}, ${b}, ${Math.min(1, Number(rgb[4]))})`;
}

function readAttributes(source: string): Map<string, string> {
  const values = new Map<string, string>();
  for (const [, name, double, single, bare] of source.matchAll(ATTRIBUTE)) {
    const key = name.toLowerCase();
    if (!values.has(key)) values.set(key, decodeEntities(double ?? single ?? bare ?? ''));
  }
  return values;
}

function applyAttributes(node: HtmlElement, source: string) {
  if (BLANK.test(source)) return;
  const values = readAttributes(source);
  if (node.tag === 'a') node.href = safeHref(values.get('href'));
  if (CELLS.has(node.tag)) {
    const span = (name: string) =>
      Math.min(MAX_SPAN, Math.max(1, Number.parseInt(values.get(name) ?? '', 10) || 1));
    if (span('colspan') > 1) node.colSpan = span('colspan');
    if (span('rowspan') > 1) node.rowSpan = span('rowspan');
  }
  for (const declaration of (values.get('style') ?? '').split(';')) {
    const colon = declaration.indexOf(':');
    if (colon < 0) continue;
    const property = declaration.slice(0, colon).trim().toLowerCase();
    const value = declaration.slice(colon + 1).trim();
    if (property === 'color') node.color = safeColor(value) ?? node.color;
    else if (property === 'background-color') node.background = safeColor(value) ?? node.background;
    else if (property === 'text-align' && /^(left|center|right|justify)$/i.test(value))
      node.align = value.toLowerCase() as HtmlAlign;
  }
}

/** Fim da tag que começa em `from`. As aspas só protegem o `>` quando abrem o valor de um atributo. */
function endOfTag(html: string, from: number): number {
  let quote = '';
  let afterEqual = false;
  for (let i = from; i < html.length; i++) {
    const char = html[i];
    if (quote) {
      if (char === quote) quote = '';
    } else if (char === '>') return i;
    else if (afterEqual && (char === '"' || char === "'")) {
      quote = char;
      afterEqual = false;
    } else if (char === '=') afterEqual = true;
    else if (!BLANK.test(char)) afterEqual = false;
  }
  return -1;
}

/** Monta a árvore, fechando o que o navegador fecharia sozinho (parágrafos, itens, células). */
class TreeBuilder {
  readonly root: HtmlNode[] = [];
  private readonly open: HtmlElement[] = [];

  private get top(): HtmlElement | undefined {
    return this.open[this.open.length - 1];
  }

  private push(tag: HtmlTag): HtmlElement {
    const node: HtmlElement = { type: 'element', tag, children: [] };
    (this.top?.children ?? this.root).push(node);
    this.open.push(node);
    return node;
  }

  /** Fecha o elemento aberto mais próximo que serve, sem passar de `limit`. */
  private closeNearest(matches: (tag: HtmlTag) => boolean, limit?: Set<HtmlTag>) {
    for (let i = this.open.length - 1; i >= 0; i--) {
      const { tag } = this.open[i];
      if (matches(tag)) {
        this.open.length = i;
        return;
      }
      if (limit?.has(tag)) return;
    }
  }

  /** Conteúdo solto numa lista ou tabela vai para o item ou a célula que faltou. */
  private prepareParent(tag?: HtmlTag) {
    const parent = this.top;
    if (!parent) return;
    if ((parent.tag === 'ul' || parent.tag === 'ol') && tag !== 'li') {
      const last = parent.children[parent.children.length - 1] as HtmlElement | undefined;
      if (last) this.open.push(last);
      else this.push('li');
    } else if (parent.tag === 'table' && tag !== 'tr') {
      this.push('tr');
      this.prepareParent(tag);
    } else if (parent.tag === 'tr' && !(tag && CELLS.has(tag))) this.push('td');
  }

  text(text: string) {
    if (!text) return;
    const parent = this.top?.tag;
    if (BLANK.test(text) && parent && ['ul', 'ol', 'table', 'tr'].includes(parent)) return;
    this.prepareParent();
    const siblings = this.top?.children ?? this.root;
    const last = siblings[siblings.length - 1];
    if (last?.type === 'text') last.text += text;
    else siblings.push({ type: 'text', text });
  }

  start(name: HtmlTag, attributes: string) {
    let tag = name;
    if (tag === 'tr' || CELLS.has(tag)) {
      const table = this.open.findLastIndex(
        (node) => node.tag === 'table' || (tag !== 'tr' && node.tag === 'tr'),
      );
      if (table < 0) tag = 'div';
      else this.open.length = table + 1;
    }
    if (tag === 'li') this.closeNearest((open) => open === 'li', ITEM_LIMIT);
    if (tag === 'a') this.closeNearest((open) => open === 'a', INLINE_LIMIT);
    if (BLOCKS.has(tag)) this.closeNearest((open) => open === 'p', CELL_LIMIT);
    if (this.open.length >= MAX_DEPTH) return;
    this.prepareParent(tag);
    const node = this.push(tag);
    applyAttributes(node, attributes);
    if (tag === 'br' || tag === 'hr') this.open.pop();
  }

  end(tag: HtmlTag) {
    if (tag === 'br') this.start('br', '');
    else if (HEADINGS.has(tag)) this.closeNearest((open) => HEADINGS.has(open), CELL_LIMIT);
    else if (tag === 'table') this.closeNearest((open) => open === 'table');
    else if (tag === 'tr' || CELLS.has(tag)) this.closeNearest((open) => open === tag, new Set(['table']));
    else if (tag === 'li') this.closeNearest((open) => open === 'li', ITEM_LIMIT);
    else this.closeNearest((open) => open === tag, BLOCKS.has(tag) ? CELL_LIMIT : INLINE_LIMIT);
  }
}

/** Lê o HTML numa árvore só com o que o app sabe mostrar. Aceita qualquer texto, inclusive HTML quebrado. */
export function parseHtml(html: Html): HtmlNode[] {
  const source = html ?? '';
  const tree = new TreeBuilder();
  let position = 0;
  while (position < source.length) {
    const start = source.indexOf('<', position);
    if (start < 0) {
      tree.text(decodeEntities(source.slice(position)));
      break;
    }
    tree.text(decodeEntities(source.slice(position, start)));
    const next = source[start + 1] ?? '';
    if (next === '!' || next === '?') {
      const comment = source.startsWith('<!--', start);
      const end = comment ? source.indexOf('-->', start + 4) : source.indexOf('>', start + 2);
      if (end < 0) break;
      position = end + (comment ? 3 : 1);
      continue;
    }
    const closing = next === '/';
    const nameStart = start + (closing ? 2 : 1);
    if (!/[a-z]/i.test(source[nameStart] ?? '')) {
      // Um "<" do próprio texto ("prazo < 5 dias").
      tree.text('<');
      position = start + 1;
      continue;
    }
    TAG_NAME.lastIndex = nameStart;
    const name = (TAG_NAME.exec(source)?.[0] ?? '').toLowerCase();
    const nameEnd = nameStart + name.length;
    const end = endOfTag(source, nameEnd);
    // Tag cortada no fim do texto: não há mais nada legível depois dela.
    if (end < 0) break;
    position = end + 1;
    if (DROPPED.has(name)) {
      if (closing || (source[end - 1] === '/' && (name === 'svg' || name === 'math'))) continue;
      const finish = new RegExp(`</${name}(?=[\\s/>])`, 'gi');
      finish.lastIndex = position;
      const match = finish.exec(source);
      const close = match ? source.indexOf('>', match.index) : -1;
      if (close < 0) break;
      position = close + 1;
      continue;
    }
    const tag = Object.hasOwn(TAGS, name) ? TAGS[name] : undefined;
    if (!tag) continue;
    if (closing) tree.end(tag);
    else tree.start(tag, source.slice(nameEnd, end));
  }
  return tree.root;
}

// --- Blocos ---------------------------------------------------------------------------------------------------------

export interface TextStyleMarks {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  code?: boolean;
  /** Marca-texto; sem `background`, vale o amarelo padrão. */
  highlight?: boolean;
  color?: string;
  background?: string;
  href?: string;
}

/** Trecho com a mesma formatação. A quebra de linha é um "\n" no texto. */
export interface TextRun extends TextStyleMarks {
  text: string;
}

export interface TextBlock {
  kind: 'text';
  /** `div` também é o texto solto, sem margem. */
  tag: 'p' | 'div' | 'h1' | 'h2' | 'h3' | 'h4' | 'pre';
  align?: HtmlAlign;
  background?: string;
  runs: TextRun[];
}

export interface TableCell {
  header: boolean;
  /** Colunas que a célula ocupa. */
  span: number;
  blocks: HtmlBlock[];
}

export type HtmlBlock =
  | TextBlock
  | { kind: 'list'; ordered: boolean; items: HtmlBlock[][] }
  | { kind: 'quote'; blocks: HtmlBlock[] }
  | { kind: 'table'; columns: number; rows: TableCell[][] }
  | { kind: 'rule' };

interface Context {
  tag: TextBlock['tag'];
  align?: HtmlAlign;
  background?: string;
  marks: TextStyleMarks;
}

const MARK_KEYS = [
  'bold',
  'italic',
  'underline',
  'strike',
  'code',
  'highlight',
  'color',
  'background',
  'href',
] as const satisfies (keyof TextStyleMarks)[];

const sameMarks = (a: TextStyleMarks, b: TextStyleMarks) => MARK_KEYS.every((key) => a[key] === b[key]);

function inlineMarks(node: HtmlElement, marks: TextStyleMarks): TextStyleMarks {
  const next = { ...marks };
  if (node.tag === 'strong') next.bold = true;
  else if (node.tag === 'em') next.italic = true;
  else if (node.tag === 'u') next.underline = true;
  else if (node.tag === 's') next.strike = true;
  else if (node.tag === 'code') next.code = true;
  else if (node.tag === 'mark') {
    next.highlight = true;
    next.background = undefined;
  } else if (node.tag === 'a' && node.href) next.href = node.href;
  if (node.color) next.color = node.color;
  if (node.background) next.background = node.background;
  return next;
}

/** Junta um texto ao bloco com as regras de espaço do HTML: sequências viram um espaço, e as pontas da linha não têm. */
function addText(block: TextBlock, text: string, marks: TextStyleMarks) {
  const last = block.runs[block.runs.length - 1];
  let value: string;
  if (block.tag === 'pre') {
    value = text.replace(/\r\n?/g, '\n');
    if (!last) value = value.replace(/^\n/, '');
  } else {
    value = text.replace(/[ \t\n\f\r]+/g, ' ');
    if (value[0] === ' ' && (!last || last.text.endsWith(' ') || last.text.endsWith('\n')))
      value = value.slice(1);
  }
  if (value) block.runs.push({ ...marks, text: value });
}

function trimLineEnd(block: TextBlock) {
  if (block.tag === 'pre') return;
  const last = block.runs[block.runs.length - 1];
  if (!last?.text.endsWith(' ')) return;
  last.text = last.text.slice(0, -1);
  if (!last.text) block.runs.pop();
}

function addBreak(block: TextBlock, marks: TextStyleMarks) {
  trimLineEnd(block);
  block.runs.push({ ...marks, text: '\n' });
}

/** Une os trechos vizinhos de mesma formatação, de uma vez, para o custo não crescer com o quadrado do texto. */
function joinRuns(runs: TextRun[]): TextRun[] {
  const joined: TextRun[] = [];
  let parts: string[] = [];
  runs.forEach((run, index) => {
    parts.push(run.text);
    const next = runs[index + 1];
    if (next && sameMarks(run, next)) return;
    joined.push({ ...run, text: parts.join('') });
    parts = [];
  });
  return joined;
}

function tableRows(table: HtmlElement, context: Context): { columns: number; rows: TableCell[][] } {
  const rows: TableCell[][] = [];
  // Linhas que cada coluna ainda tem ocupadas por uma célula de cima (`rowspan`).
  const covered: number[] = [];
  for (const row of table.children as HtmlElement[]) {
    const cells: TableCell[] = [];
    let column = 0;
    const skipCovered = () => {
      let span = 0;
      while (covered[column] > 0) {
        covered[column++]--;
        span++;
      }
      if (span) cells.push({ header: false, span, blocks: [] });
    };
    for (const cell of row.children as HtmlElement[]) {
      skipCovered();
      const span = cell.colSpan ?? 1;
      for (let i = 0; i < span; i++) covered[column++] = (cell.rowSpan ?? 1) - 1;
      cells.push({
        header: cell.tag === 'th',
        span,
        blocks: collectBlocks(cell.children, { ...context, tag: 'div' }),
      });
    }
    skipCovered();
    for (; column < covered.length; column++) if (covered[column] > 0) covered[column]--;
    if (cells.length) rows.push(cells);
  }
  const width = (cells: TableCell[]) => cells.reduce((total, cell) => total + cell.span, 0);
  const columns = rows.reduce((most, cells) => Math.max(most, width(cells)), 0);
  for (const cells of rows) {
    const missing = columns - width(cells);
    if (missing > 0) cells.push({ header: false, span: missing, blocks: [] });
  }
  return { columns, rows };
}

function collectBlocks(nodes: HtmlNode[], context: Context): HtmlBlock[] {
  const blocks: HtmlBlock[] = [];
  let current: TextBlock | null = null;
  let looseItems: HtmlBlock | null = null;

  const open = ({ tag, align, background }: Context): TextBlock => ({
    kind: 'text',
    tag,
    // À esquerda é o padrão: só interessa quando desfaz o alinhamento de fora, e aí já o substituiu.
    ...(align && align !== 'left' && { align }),
    ...(background && { background }),
    runs: [],
  });
  const close = () => {
    if (!current) return;
    trimLineEnd(current);
    current.runs = joinRuns(current.runs);
    if (current.runs.length || current.tag === 'p') blocks.push(current);
    current = null;
  };

  const visit = (children: HtmlNode[], inside: Context) => {
    for (const node of children) {
      if (node.type === 'text') {
        current ??= open(inside);
        addText(current, node.text, inside.marks);
        continue;
      }
      const { tag } = node;
      if (tag === 'br') {
        current ??= open(inside);
        addBreak(current, inside.marks);
        continue;
      }
      if (!BLOCKS.has(tag)) {
        visit(node.children, { ...inside, marks: inlineMarks(node, inside.marks) });
        continue;
      }
      close();
      const within: Context = {
        ...inside,
        align: node.align ?? inside.align,
        background: node.background ?? inside.background,
        marks: node.color ? { ...inside.marks, color: node.color } : inside.marks,
      };
      if (tag === 'hr') blocks.push({ kind: 'rule' });
      else if (tag === 'ul' || tag === 'ol') {
        const items = (node.children as HtmlElement[]).map((item) =>
          collectBlocks(item.children, { ...within, tag: 'div' }),
        );
        if (items.length) blocks.push({ kind: 'list', ordered: tag === 'ol', items });
      } else if (tag === 'li') {
        // Item fora de lista: o navegador mostra com marcador do mesmo jeito.
        const item = collectBlocks(node.children, { ...within, tag: 'div' });
        const last = blocks[blocks.length - 1];
        if (last && last === looseItems && last.kind === 'list') last.items.push(item);
        else blocks.push((looseItems = { kind: 'list', ordered: false, items: [item] }));
      } else if (tag === 'blockquote') {
        const quoted = collectBlocks(node.children, { ...within, tag: 'div' });
        if (quoted.length) blocks.push({ kind: 'quote', blocks: quoted });
      } else if (tag === 'table') {
        const table = tableRows(node, within);
        if (table.rows.length) blocks.push({ kind: 'table', ...table });
      } else {
        const block: Context = { ...within, tag: tag as TextBlock['tag'] };
        current = open(block);
        visit(node.children, block);
        close();
      }
    }
  };
  visit(nodes, context);
  close();
  return blocks;
}

/** O HTML em blocos na ordem de leitura, com a formatação já resolvida em cada trecho. */
export function htmlToBlocks(html: Html): HtmlBlock[] {
  return blocksOf(parseHtml(html));
}

const blocksOf = (nodes: HtmlNode[]) => collectBlocks(nodes, { tag: 'div', marks: {} });

// --- Texto puro -----------------------------------------------------------------------------------------------------

function blockLines(block: HtmlBlock): string[] {
  switch (block.kind) {
    case 'text':
      return block.runs
        .map((run) => run.text)
        .join('')
        .split('\n');
    case 'list':
      return block.items.flatMap((item) => item.flatMap(blockLines));
    case 'quote':
      return block.blocks.flatMap(blockLines);
    case 'table':
      return block.rows.map((cells) => cells.map(cellText).filter(Boolean).join(' '));
    case 'rule':
      return [];
  }
}

const cellText = (cell: TableCell) => cell.blocks.flatMap(blockLines).join(' ').trim();

/** Linhas de texto, sem as vazias: uma por parágrafo, item, linha de tabela e quebra de linha. */
export function htmlToLines(html: Html): string[] {
  return htmlToBlocks(html)
    .flatMap(blockLines)
    .map((line) => line.trim())
    .filter(Boolean);
}

/** Texto corrido em uma linha, para resumos e buscas. */
export function htmlToText(html: Html): string {
  return htmlToLines(html).join(' ').replace(/\s+/g, ' ');
}

/** Sem nenhum texto legível: o mesmo que o servidor recusa com "Obrigatório". */
export function isEmptyHtml(html: Html): boolean {
  return htmlToLines(html).length === 0;
}

// --- Edição como texto simples --------------------------------------------------------------------------------------

/**
 * Regras de ida e volta entre o HTML e o campo de texto do celular:
 *
 * 1. Cada linha é um parágrafo, como a tecla Enter no editor do web; linha vazia é um parágrafo vazio (`<p></p>`).
 * 2. Linha iniciada por "- " (ou "* ", "• ") é item de lista. "1. " (ou "1) ") começa uma lista numerada, que só segue
 *    com o número seguinte na linha de baixo: em "3. Dos pedidos" o número continua sendo texto, porque o servidor não
 *    guarda o número inicial e a lista voltaria a contar do 1.
 * 3. O que não aparece no campo fica em `marks`, uma anotação por caractere que acompanha as alterações: negrito, itálico
 *    e sublinhado; quebras que eram `<br>`; e parágrafos que já começavam com "- " ou "1. " sem ser lista. O texto novo
 *    só ganha a formatação quando entra no meio de um trecho formatado ou no lugar de um.
 * 4. A saída é byte a byte o que o servidor grava para o mesmo texto do editor do web (`<br />`, itens com `<p>`), então
 *    um texto que não mudou volta igual. Sem nenhum texto, a saída é vazia, como no web.
 * 5. O resto (cores, títulos, alinhamento, links, listas dentro de listas, tabelas...) não cabe aqui: `lossy` avisa.
 */
export interface EditableText {
  text: string;
  /** Um número por posição de `text`, com as marcas abaixo somadas. */
  marks: Uint8Array;
}

const BOLD = 1;
const ITALIC = 2;
const UNDERLINE = 4;
const FORMAT = BOLD | ITALIC | UNDERLINE;
/** "\n" que é uma quebra dentro do mesmo parágrafo; sem ela, a "\n" separa parágrafos. */
const BREAK = 8;
/** Começo de parágrafo que parece marcador de lista, mas é texto. */
const LITERAL = 16;

const MARKER = /^(?:[-*•]|(\d{1,3})[.)])[ \t\u00a0]/;
const MARKER_LENGTH = 5;

const SIMPLE_TAGS = new Set<HtmlTag>(['p', 'div', 'br', 'strong', 'em', 'u', 'span', 'ul', 'ol', 'li']);

const isSimple = (node: HtmlNode): boolean =>
  node.type === 'text' ||
  (SIMPLE_TAGS.has(node.tag) &&
    !node.color &&
    !node.background &&
    (!node.align || node.align === 'left') &&
    node.children.every(isSimple));

/** Texto para o campo. `lossy` quando o HTML tem formatação que se perde ao editar. */
export function htmlToEditable(html: Html): EditableText & { lossy: boolean } {
  let text = '';
  const marks: number[] = [];
  const nodes = parseHtml(html);
  let started = false;
  let lossy = !nodes.every(isSimple);

  const append = (part: string, mark: number) => {
    text += part;
    for (const unit of part.split('')) marks.push(unit === '\n' ? mark | BREAK : mark);
  };
  const line = (runs: TextRun[], marker = '') => {
    if (started) {
      text += '\n';
      marks.push(0);
    }
    started = true;
    append(marker, 0);
    const start = marks.length;
    for (const run of runs)
      append(run.text, (run.bold ? BOLD : 0) | (run.italic ? ITALIC : 0) | (run.underline ? UNDERLINE : 0));
    if (marker) return;
    const literal = MARKER.exec(text.slice(start, start + MARKER_LENGTH));
    if (literal) for (let i = 0; i < literal[0].length; i++) marks[start + i] |= LITERAL;
  };
  const write = (block: HtmlBlock) => {
    if (block.kind === 'text') line(block.runs);
    else if (block.kind === 'list')
      block.items.forEach((item, index) => {
        const marker = block.ordered ? `${index + 1}. ` : '- ';
        const [first, ...others] = item;
        if (!first || first.kind === 'text') line(first?.runs ?? [], marker);
        else others.unshift(first);
        if (others.length) lossy = true;
        others.forEach(write);
      });
    else if (block.kind === 'quote') block.blocks.forEach(write);
    else if (block.kind === 'table')
      for (const cells of block.rows) line([{ text: cells.map(cellText).filter(Boolean).join(' | ') }]);
  };
  blocksOf(nodes).forEach(write);
  return { text, marks: Uint8Array.from(marks), lossy };
}

const isHighSurrogate = (code: number) => code >= 0xd800 && code < 0xdc00;
const isLowSurrogate = (code: number) => code >= 0xdc00 && code < 0xe000;

/** Aplica o texto que a pessoa deixou no campo, levando junto as marcas do que não mudou. */
export function updateEditable(current: EditableText, text: string): EditableText {
  const before = current.text;
  const shortest = Math.min(before.length, text.length);
  let start = 0;
  while (start < shortest && before[start] === text[start]) start++;
  // Emojis ocupam duas posições: a troca nunca começa nem termina no meio de um.
  if (start > 0 && isHighSurrogate(text.charCodeAt(start - 1))) start--;
  let tail = 0;
  while (tail < shortest - start && before[before.length - 1 - tail] === text[text.length - 1 - tail]) tail++;
  if (tail > 0 && isLowSurrogate(text.charCodeAt(text.length - tail))) tail--;

  const end = before.length - tail;
  let format = FORMAT;
  if (end > start) for (let i = start; i < end; i++) format &= current.marks[i];
  else format &= (current.marks[start - 1] ?? 0) & (current.marks[start] ?? 0);

  const marks = new Uint8Array(text.length);
  marks.set(current.marks.subarray(0, start));
  marks.fill(format, start, text.length - tail);
  marks.set(current.marks.subarray(end), text.length - tail);
  return { text, marks };
}

export const sameEditable = (a: EditableText, b: EditableText) =>
  a.text === b.text && a.marks.every((mark, index) => mark === b.marks[index]);

/** Há negrito, itálico ou sublinhado, que o campo de texto não mostra. */
export const hasFormat = ({ marks }: EditableText) => marks.some((mark) => (mark & FORMAT) !== 0);

const escapeText = (text: string) =>
  text
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

/** Na ordem em que o editor do web aninha as tags. */
const FORMAT_TAGS = [
  [BOLD, 'strong'],
  [ITALIC, 'em'],
  [UNDERLINE, 'u'],
] as const;

function inlineHtml({ text, marks }: EditableText, start: number, end: number): string {
  let html = '';
  let open: string[] = [];
  const reopen = (tags: string[]) => {
    let shared = 0;
    while (shared < open.length && open[shared] === tags[shared]) shared++;
    for (let i = open.length - 1; i >= shared; i--) html += `</${open[i]}>`;
    for (let i = shared; i < tags.length; i++) html += `<${tags[i]}>`;
    open = tags;
  };
  for (let from = start; from < end;) {
    const format = marks[from] & FORMAT;
    let to = from + 1;
    while (to < end && (marks[to] & FORMAT) === format) to++;
    reopen(FORMAT_TAGS.flatMap(([bit, tag]) => (format & bit ? [tag] : [])));
    html += escapeText(text.slice(from, to)).replace(/\n/g, '<br />');
    from = to;
  }
  reopen([]);
  return html;
}

/** O HTML a gravar. Ver as regras em `EditableText`. */
export function editableToHtml(editable: EditableText): string {
  const { text, marks } = editable;
  let html = '';
  let list: 'ul' | 'ol' | null = null;
  let count = 0;
  let empty = true;
  const switchTo = (next: typeof list) => {
    if (list) html += `</${list}>`;
    if (next) html += `<${next}>`;
    list = next;
    count = 0;
  };
  for (let start = 0; start <= text.length;) {
    let end = start;
    while (end < text.length && (text[end] !== '\n' || marks[end] & BREAK)) end++;
    const marker = MARKER.exec(text.slice(start, Math.min(end, start + MARKER_LENGTH)));
    let content = start;
    if (marker && !marks.subarray(start, start + marker[0].length).some((mark) => mark & LITERAL)) {
      const number = marker[1] === undefined ? null : Number(marker[1]);
      const continues = number === null ? list === 'ul' : list === 'ol' && number === count + 1;
      if (continues || number === null || number === 1) {
        if (!continues) switchTo(number === null ? 'ul' : 'ol');
        content += marker[0].length;
        count++;
      }
    }
    if (text.slice(content, end).trim()) empty = false;
    const paragraph = `<p>${inlineHtml(editable, content, end)}</p>`;
    if (content > start) html += `<li>${paragraph}</li>`;
    else {
      if (list) switchTo(null);
      html += paragraph;
    }
    start = end + 1;
  }
  switchTo(null);
  return empty ? '' : html;
}

/** Texto digitado em HTML, com os mesmos parágrafos e listas que o editor do web gravaria. */
export function textToHtml(text: string): string {
  const plain = text.replace(/\r\n?|[\u2028\u2029]/g, '\n');
  return editableToHtml({ text: plain, marks: new Uint8Array(plain.length) });
}
