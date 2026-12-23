import { ITEM_LANGUAGE, parseItems } from './itemBlock';
import { parseBlocks, parseInline, plainText, type Block, type Inline } from './markdown';

// A resposta fora da conversa: texto corrido, para copiar e compartilhar, e HTML, para a minuta que vira documento.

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
