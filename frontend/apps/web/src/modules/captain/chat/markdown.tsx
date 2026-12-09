import { Fragment, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { CopyButton } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@orvya/ui/shadcn/table';

/**
 * Markdown das respostas do Captain, sem HTML cru: o texto vira uma árvore (blocos e trechos) que é desenhada em React
 * (nada de dangerouslySetInnerHTML) ou convertida em HTML escapado para salvar a minuta nos documentos (o servidor ainda
 * sanitiza). Cobre o que os modelos escrevem: títulos, parágrafos, listas (com níveis), citação, código, linha, tabela,
 * negrito, itálico, tachado, código em linha e links (http, https, mailto e páginas do app em /app/). Tolerante a texto
 * pela metade, que chega em trechos durante a resposta: marcação sem fechamento aparece como texto.
 */

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'strong' | 'em' | 'del'; c: Inline[] }
  | { t: 'code'; v: string }
  | { t: 'link'; href: string; c: Inline[] }
  | { t: 'br' };

type Align = 'left' | 'center' | 'right' | null;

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
const startsBlock = (lines: string[], i: number) => {
  const line = lines[i];
  return (
    FENCE.test(line) ||
    HEADING.test(line) ||
    RULE.test(line) ||
    QUOTE.test(line) ||
    LIST.test(line) ||
    isTableStart(lines, i)
  );
};

function splitRow(line: string): string[] {
  let row = line.trim();
  if (row.startsWith('|')) row = row.slice(1);
  if (row.endsWith('|') && !row.endsWith('\\|')) row = row.slice(0, -1);
  return row.split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, '|'));
}

/** Blocos do texto. */
export function parseBlocks(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const out: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }

    const fence = line.match(FENCE);
    if (fence) {
      const body: string[] = [];
      const close = new RegExp(`^\\s{0,3}${fence[1][0] === '`' ? '`' : '~'}{${fence[1].length},}\\s*$`);
      i++;
      while (i < lines.length && !close.test(lines[i])) body.push(lines[i++]);
      i++;
      out.push({ t: 'code', lang: fence[2], v: body.join('\n') });
      continue;
    }

    const heading = line.match(HEADING);
    if (heading) {
      out.push({ t: 'h', level: heading[1].length, c: parseInline(heading[2]) });
      i++;
      continue;
    }

    if (RULE.test(line)) {
      out.push({ t: 'hr' });
      i++;
      continue;
    }

    if (isTableStart(lines, i)) {
      const head = splitRow(line);
      const align = splitRow(lines[i + 1]).map((cell): Align =>
        cell.startsWith(':') && cell.endsWith(':')
          ? 'center'
          : cell.endsWith(':')
            ? 'right'
            : cell.startsWith(':')
              ? 'left'
              : null,
      );
      i += 2;
      const rows: Inline[][][] = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        const cells = splitRow(lines[i++]);
        rows.push(head.map((_, n) => parseInline(cells[n] ?? '')));
      }
      out.push({
        t: 'table',
        head: head.map((cell) => parseInline(cell)),
        align: head.map((_, n) => align[n] ?? null),
        rows,
      });
      continue;
    }

    if (QUOTE.test(line)) {
      const body: string[] = [];
      while (i < lines.length && lines[i].trim() && (QUOTE.test(lines[i]) || !startsBlock(lines, i)))
        body.push(lines[i++].replace(QUOTE, ''));
      out.push({ t: 'quote', c: parseBlocks(body.join('\n')) });
      continue;
    }

    const item = line.match(LIST);
    if (item) {
      const [block, next] = parseList(lines, i);
      out.push(block);
      i = next;
      continue;
    }

    const paragraph: string[] = [];
    while (i < lines.length && lines[i].trim() && (paragraph.length === 0 || !startsBlock(lines, i)))
      paragraph.push(lines[i++].trim());
    out.push({ t: 'p', c: parseInline(paragraph.join('\n')) });
  }
  return out;
}

function parseList(lines: string[], start: number): [Block, number] {
  const first = lines[start].match(LIST)!;
  const indent = first[1].length;
  const ordered = /\d/.test(first[2]);
  const items: string[][] = [];
  let offset = 0;
  let i = start;
  while (i < lines.length) {
    const line = lines[i];
    const m = line.match(LIST);
    if (m && m[1].length < indent + 2) {
      if (m[1].length < indent || /\d/.test(m[2]) !== ordered) break;
      items.push([m[3]]);
      offset = m[1].length + m[2].length + 1;
      i++;
      continue;
    }
    if (!line.trim()) {
      let next = i + 1;
      while (next < lines.length && !lines[next].trim()) next++;
      const after = lines[next];
      const sameList = after !== undefined && after.match(LIST);
      if (
        after === undefined ||
        !(
          indentOf(after) >= indent + 2 ||
          (sameList &&
            sameList[1].length < indent + 2 &&
            sameList[1].length >= indent &&
            /\d/.test(sameList[2]) === ordered)
        )
      )
        break;
      items[items.length - 1].push('');
      i++;
      continue;
    }
    if (indentOf(line) >= indent + 2) {
      items[items.length - 1].push(line.slice(Math.min(indentOf(line), offset)));
      i++;
      continue;
    }
    // Continuação preguiçosa do parágrafo do item (linha sem recuo logo abaixo, que não abre outro bloco).
    if (lines[i - 1]?.trim() && !startsBlock(lines, i)) {
      items[items.length - 1].push(line.trim());
      i++;
      continue;
    }
    break;
  }
  const number = ordered ? parseInt(first[2], 10) : 1;
  return [
    {
      t: ordered ? 'ol' : 'ul',
      start: Number.isFinite(number) ? number : 1,
      items: items.map((body) => parseBlocks(body.join('\n'))),
    },
    i,
  ];
}

const ESCAPABLE = /[\\`*_~[\]()#+\-.!|>{}]/;

/** Destino aceito no link: web, e-mail ou página do app; o resto vira texto. */
export function safeHref(raw: string): string | null {
  const href = raw.trim().replace(/^<|>$/g, '');
  if (/^https?:\/\/[^\s]+$/i.test(href) || /^mailto:[^\s]+$/i.test(href)) return href;
  if (/^\/app(?:\/[^\s]*)?$/.test(href) && !href.startsWith('//')) return href;
  return null;
}

/** Trechos de uma linha (negrito, itálico, código, links…). */
export function parseInline(source: string): Inline[] {
  const out: Inline[] = [];
  let text = '';
  const flush = () => {
    if (text) out.push({ t: 'text', v: text });
    text = '';
  };
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (ch === '\\' && i + 1 < source.length && ESCAPABLE.test(source[i + 1])) {
      text += source[i + 1];
      i += 2;
      continue;
    }
    if (ch === '\n') {
      flush();
      out.push({ t: 'br' });
      i++;
      continue;
    }
    if (ch === '`') {
      const end = source.indexOf('`', i + 1);
      if (end > i + 1) {
        flush();
        out.push({ t: 'code', v: source.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }
    const pair = source.slice(i, i + 2);
    if (pair === '**' || pair === '__' || pair === '~~') {
      const end = source.indexOf(pair, i + 2);
      const inner = end > i + 2 ? source.slice(i + 2, end) : '';
      const wordy =
        pair !== '__' ||
        ((i === 0 || !/[\p{L}\p{N}]/u.test(source[i - 1])) && !/[\p{L}\p{N}]/u.test(source[end + 2] ?? ''));
      if (inner && !/^\s|\s$/.test(inner) && wordy) {
        flush();
        out.push({ t: pair === '~~' ? 'del' : 'strong', c: parseInline(inner) });
        i = end + 2;
        continue;
      }
    }
    if ((ch === '*' || ch === '_') && source[i + 1] !== ch) {
      // `_` só abre itálico no começo de palavra (nomes_com_sublinhado ficam como estão).
      const opens = ch === '*' || i === 0 || !/[\p{L}\p{N}]/u.test(source[i - 1]);
      let end = i + 1;
      while (opens && end < source.length) {
        end = source.indexOf(ch, end);
        if (end < 0) break;
        if (source[end + 1] === ch) {
          end += 2;
          continue;
        }
        break;
      }
      const inner = opens && end > i + 1 ? source.slice(i + 1, end) : '';
      const closes = ch === '*' || !/[\p{L}\p{N}]/u.test(source[end + 1] ?? '');
      if (inner && !/^\s|\s$/.test(inner) && !inner.includes('\n') && closes) {
        flush();
        out.push({ t: 'em', c: parseInline(inner) });
        i = end + 1;
        continue;
      }
    }
    if (ch === '[') {
      let depth = 0;
      let close = -1;
      for (let n = i; n < source.length; n++) {
        if (source[n] === '\\') {
          n++;
          continue;
        }
        if (source[n] === '[') depth++;
        else if (source[n] === ']' && --depth === 0) {
          close = n;
          break;
        }
      }
      if (close > i && source[close + 1] === '(') {
        const end = source.indexOf(')', close + 2);
        const href = end > close ? safeHref(source.slice(close + 2, end).split(/\s+"/)[0]) : null;
        if (href) {
          flush();
          out.push({ t: 'link', href, c: parseInline(source.slice(i + 1, close)) });
          i = end + 1;
          continue;
        }
      }
    }
    if (
      (ch === 'h' || ch === 'H') &&
      /^https?:\/\//i.test(source.slice(i, i + 8)) &&
      (i === 0 || /[\s(]/.test(source[i - 1]))
    ) {
      const match = source.slice(i).match(/^https?:\/\/[^\s<>()]*[^\s<>().,;:!?'"*_]/i);
      if (match) {
        flush();
        out.push({ t: 'link', href: match[0], c: [{ t: 'text', v: match[0] }] });
        i += match[0].length;
        continue;
      }
    }
    text += ch;
    i++;
  }
  flush();
  return out;
}

// ---------- React ----------

const HEADING_CLASS: Record<number, string> = {
  1: 'mt-4 mb-1.5 text-[15px] font-semibold first:mt-0',
  2: 'mt-4 mb-1.5 text-sm font-semibold first:mt-0',
  3: 'mt-3 mb-1 text-[13px] font-semibold first:mt-0',
};

function InlineView({ nodes }: { nodes: Inline[] }) {
  return (
    <>
      {nodes.map((node, n) => {
        switch (node.t) {
          case 'text':
            return <Fragment key={n}>{node.v}</Fragment>;
          case 'br':
            return <br key={n} />;
          case 'strong':
            return (
              <strong key={n} className="font-semibold">
                <InlineView nodes={node.c} />
              </strong>
            );
          case 'em':
            return (
              <em key={n}>
                <InlineView nodes={node.c} />
              </em>
            );
          case 'del':
            return (
              <del key={n}>
                <InlineView nodes={node.c} />
              </del>
            );
          case 'code':
            return (
              <code
                key={n}
                className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em] [overflow-wrap:anywhere]"
              >
                {node.v}
              </code>
            );
          case 'link':
            return node.href.startsWith('/app') ? (
              <Link key={n} to={node.href} className="text-primary-text underline underline-offset-2">
                <InlineView nodes={node.c} />
              </Link>
            ) : (
              <a
                key={n}
                href={node.href}
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary-text underline underline-offset-2 [overflow-wrap:anywhere]"
              >
                <InlineView nodes={node.c} />
              </a>
            );
        }
      })}
    </>
  );
}

const CELL = 'border border-border px-2 py-1 text-xs whitespace-normal first:pl-2 last:pr-2';
const ALIGN = { left: 'text-left', center: 'text-center', right: 'text-right' } as const;

function BlockView({ block, tight }: { block: Block; tight?: boolean }): ReactNode {
  switch (block.t) {
    case 'h': {
      const Tag = `h${Math.min(block.level + 1, 6)}` as 'h2';
      return (
        <Tag className={HEADING_CLASS[block.level] ?? 'mt-3 mb-1 text-[13px] font-semibold first:mt-0'}>
          <InlineView nodes={block.c} />
        </Tag>
      );
    }
    case 'p':
      return (
        <p className={tight ? 'm-0' : 'my-2 first:mt-0 last:mb-0'}>
          <InlineView nodes={block.c} />
        </p>
      );
    case 'ul':
    case 'ol': {
      const Tag = block.t;
      const tightItems = block.items.every((item) => item.filter((b) => b.t === 'p').length <= 1);
      return (
        <Tag
          start={block.t === 'ol' && block.start !== 1 ? block.start : undefined}
          className={cn(
            'my-2 flex flex-col gap-0.5 pl-5 first:mt-0 last:mb-0',
            block.t === 'ul' ? 'list-disc' : 'list-decimal',
            '[&_:is(ul,ol)]:my-0.5',
          )}
        >
          {block.items.map((item, n) => (
            <li key={n} className="pl-0.5 marker:text-muted-foreground">
              {item.map((child, k) => (
                <BlockView key={k} block={child} tight={tightItems} />
              ))}
            </li>
          ))}
        </Tag>
      );
    }
    case 'quote':
      return (
        <blockquote className="my-2 border-l-2 border-border pl-3 text-muted-foreground first:mt-0 last:mb-0">
          {block.c.map((child, n) => (
            <BlockView key={n} block={child} />
          ))}
        </blockquote>
      );
    case 'code':
      return (
        <div className="group/code relative my-2.5 first:mt-0 last:mb-0">
          <pre className="m-0 overflow-x-auto rounded-md border border-border bg-muted p-2.5 pr-10 font-mono text-xs leading-relaxed">
            <code>{block.v}</code>
          </pre>
          <span className="absolute top-1.5 right-1.5 opacity-70 transition-opacity group-hover/code:opacity-100">
            <CopyButton text={block.v} iconOnly label="Copiar código" size="icon-xs" variant="ghost" />
          </span>
        </div>
      );
    case 'hr':
      return <hr className="my-3 border-border" />;
    case 'table':
      return (
        <div className="my-2.5 first:mt-0 last:mb-0">
          <Table className="border-collapse">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                {block.head.map((cell, n) => (
                  <TableHead
                    key={n}
                    scope="col"
                    className={cn(
                      CELL,
                      ALIGN[block.align[n] ?? 'left'],
                      'h-auto bg-muted text-xs font-semibold text-foreground normal-case',
                    )}
                  >
                    <InlineView nodes={cell} />
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {block.rows.map((row, r) => (
                <TableRow key={r} className="hover:bg-transparent">
                  {row.map((cell, n) => (
                    <TableCell key={n} className={cn(CELL, ALIGN[block.align[n] ?? 'left'], 'align-top')}>
                      <InlineView nodes={cell} />
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      );
  }
}

export function Markdown({ text, className }: { text: string; className?: string }) {
  const blocks = parseBlocks(text);
  return (
    <div className={cn('text-[13px] leading-[1.6] [overflow-wrap:anywhere]', className)}>
      {blocks.map((block, n) => (
        <BlockView key={n} block={block} />
      ))}
    </div>
  );
}

// ---------- HTML (minuta salva nos documentos) ----------

const escape = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** Elemento HTML com o conteúdo já escapado. */
const el = (tag: string, inner: string, attrs = '') => `<${tag}${attrs}>${inner}</${tag}>`;

function inlineHtml(nodes: Inline[]): string {
  return nodes
    .map((node) => {
      switch (node.t) {
        case 'text':
          return escape(node.v);
        case 'br':
          return '<br>';
        case 'strong':
          return el('strong', inlineHtml(node.c));
        case 'em':
          return el('em', inlineHtml(node.c));
        case 'del':
          return el('s', inlineHtml(node.c));
        case 'code':
          return el('code', escape(node.v));
        case 'link':
          return node.href.startsWith('/app')
            ? inlineHtml(node.c)
            : el('a', inlineHtml(node.c), ` href="${escape(node.href)}"`);
      }
    })
    .join('');
}

function blockHtml(block: Block): string {
  switch (block.t) {
    case 'h':
      return el(`h${Math.min(block.level, 4)}`, inlineHtml(block.c));
    case 'p':
      return el('p', inlineHtml(block.c));
    case 'ul':
    case 'ol':
      return el(
        block.t,
        block.items.map((item) => el('li', item.map(blockHtml).join(''))).join(''),
        block.t === 'ol' && block.start !== 1 ? ` start="${block.start}"` : '',
      );
    case 'quote':
      return el('blockquote', block.c.map(blockHtml).join(''));
    case 'code':
      return el('pre', el('code', escape(block.v)));
    case 'hr':
      return '<hr>';
    case 'table': {
      const row = (cells: Inline[][], tag: 'th' | 'td') =>
        el('tr', cells.map((cell) => el(tag, inlineHtml(cell))).join(''));
      return el(
        'table',
        el('thead', row(block.head, 'th')) +
          el('tbody', block.rows.map((cells) => row(cells, 'td')).join('')),
      );
    }
  }
}

/** HTML escapado da minuta, para criar o documento do Orvya (o servidor ainda passa pelo sanitizador). */
export function markdownToHtml(text: string): string {
  return parseBlocks(text).map(blockHtml).join('');
}

/** Texto corrido, sem marcação (copiar a minuta para o WhatsApp ou e-mail). */
export function markdownToText(text: string): string {
  const inline = (nodes: Inline[]): string =>
    nodes
      .map((node) =>
        node.t === 'text' || node.t === 'code' ? node.v : node.t === 'br' ? '\n' : inline(node.c),
      )
      .join('');
  const block = (b: Block, depth = 0): string => {
    switch (b.t) {
      case 'h':
      case 'p':
        return inline(b.c);
      case 'ul':
      case 'ol':
        return b.items
          .map(
            (item, n) =>
              `${'  '.repeat(depth)}${b.t === 'ol' ? `${b.start + n}.` : '•'} ${item.map((child) => block(child, depth + 1)).join('\n')}`,
          )
          .join('\n');
      case 'quote':
        return b.c.map((child) => block(child, depth)).join('\n\n');
      case 'code':
        return b.v;
      case 'hr':
        return '———';
      case 'table':
        return [b.head, ...b.rows].map((row) => row.map(inline).join(' | ')).join('\n');
    }
  };
  return parseBlocks(text)
    .map((b) => block(b))
    .join('\n\n');
}
