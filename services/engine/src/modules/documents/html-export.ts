import { AlignmentType, Document as DocxDocument, HeadingLevel, Packer, Paragraph, TextRun } from 'docx';
import PDFDocument from 'pdfkit';
import { brandFonts, FONT_NAME, fontPath, type BrandFaces } from '../../core/fonts';
import { tokenValues } from '../../core/tokens';

// Conversão do HTML (já sanitizado por cleanHtml) dos documentos padrão para PDF (pdfkit) e DOCX (docx), em Amazon Ember.
// Suporta o subconjunto produzido pelo RichTextEditor: parágrafos, títulos, negrito/itálico/sublinhado/tachado, listas,
// quebras de linha, alinhamento e tabelas simples (células separadas por " | ").

export interface Run {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  br?: boolean;
}
export interface Block {
  tag: 'p' | 'h1' | 'h2' | 'h3' | 'h4' | 'li' | 'hr' | 'blockquote';
  align?: 'left' | 'center' | 'right' | 'justify';
  runs: Run[];
  prefix?: string;
}

const ENTITIES: Record<string, string> = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", ordm: 'º', ordf: 'ª', sect: '§' };
export function decodeEntities(s: string): string {
  return s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

const BLOCK_TAGS = new Set(['p', 'div', 'h1', 'h2', 'h3', 'h4', 'li', 'blockquote', 'tr']);

/** Converte HTML simples em blocos com trechos formatados. */
export function htmlToBlocks(html: string): Block[] {
  const blocks: Block[] = [];
  let cur: Block | null = null;
  const fmt = { bold: 0, italic: 0, underline: 0, strike: 0 };
  const lists: { ordered: boolean; n: number }[] = [];
  let cellIndex = 0;
  const flush = () => {
    if (cur) {
      // remove espaços nas pontas
      while (cur.runs.length && !cur.runs[0].br && !cur.runs[0].text.trim()) cur.runs.shift();
      blocks.push(cur);
    }
    cur = null;
  };
  const ensure = () => {
    if (!cur) cur = { tag: 'p', runs: [] };
    return cur;
  };
  const re = /<(\/?)([a-zA-Z0-9]+)([^>]*)>|([^<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const [, closing, rawTag, attrs, text] = m;
    if (text !== undefined) {
      const t = decodeEntities(text.replace(/\s+/g, ' '));
      if (!t) continue;
      if (!cur && !t.trim()) continue;
      ensure().runs.push({ text: t, bold: fmt.bold > 0, italic: fmt.italic > 0, underline: fmt.underline > 0, strike: fmt.strike > 0 });
      continue;
    }
    const tag = rawTag.toLowerCase();
    const delta = closing ? -1 : 1;
    if (tag === 'strong' || tag === 'b') fmt.bold = Math.max(0, fmt.bold + delta);
    else if (tag === 'em' || tag === 'i') fmt.italic = Math.max(0, fmt.italic + delta);
    else if (tag === 'u') fmt.underline = Math.max(0, fmt.underline + delta);
    else if (tag === 's' || tag === 'strike' || tag === 'del') fmt.strike = Math.max(0, fmt.strike + delta);
    else if (tag === 'br') ensure().runs.push({ text: '', br: true });
    else if (tag === 'hr') {
      flush();
      blocks.push({ tag: 'hr', runs: [] });
    } else if (tag === 'ul' || tag === 'ol') {
      flush();
      if (closing) lists.pop();
      else lists.push({ ordered: tag === 'ol', n: 0 });
    } else if (tag === 'td' || tag === 'th') {
      if (!closing) {
        if (cellIndex > 0) ensure().runs.push({ text: '  |  ' });
        cellIndex++;
        if (tag === 'th') fmt.bold++;
      } else if (tag === 'th') fmt.bold = Math.max(0, fmt.bold - 1);
    } else if (BLOCK_TAGS.has(tag)) {
      if (closing) {
        flush();
        continue;
      }
      flush();
      if (tag === 'tr') cellIndex = 0;
      const align = /text-align:\s*(left|center|right|justify)/i.exec(attrs)?.[1]?.toLowerCase() as Block['align'];
      const bt: Block['tag'] = tag === 'div' || tag === 'tr' ? 'p' : (tag as Block['tag']);
      cur = { tag: bt, runs: [], align };
      if (tag === 'li') {
        const l = lists[lists.length - 1];
        if (l) l.n++;
        cur.prefix = l?.ordered ? `${l.n}. ` : '• ';
      }
    }
  }
  flush();
  return blocks;
}

const FONT_SIZE: Record<Block['tag'], number> = { h1: 18, h2: 15, h3: 13, h4: 12, p: 11, li: 11, blockquote: 11, hr: 11 };

/** Negrito na Amazon Ember Bold, o arquivo TrueType mais próximo do 600 de <strong> no editor do app. */
function pdfFont(F: BrandFaces, r: Run) {
  if (r.bold) return r.italic ? F.semiboldItalic : F.semibold;
  return r.italic ? F.italic : F.regular;
}

export function htmlToPdf(html: string, title: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 64, font: fontPath('regular'), info: { Title: title, Producer: 'Orvya' } });
    const F = brandFonts(doc);
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    const width = doc.page.width - 128;
    const blocks = htmlToBlocks(html);
    if (!blocks.length) doc.font(F.regular).fontSize(11).text(' ');
    for (const b of blocks) {
      if (b.tag === 'hr') {
        doc.moveDown(0.3).strokeColor(tokenValues['color-gray-300']).moveTo(64, doc.y).lineTo(64 + width, doc.y).stroke().moveDown(0.5);
        continue;
      }
      const heading = b.tag.startsWith('h');
      const size = FONT_SIZE[b.tag];
      const runs: Run[] = b.prefix ? [{ text: b.prefix }, ...b.runs] : b.runs;
      const parts = runs.map((r) => (r.br ? { ...r, text: '\n' } : r)).filter((r) => r.text);
      const opts = { align: b.align ?? (b.tag === 'p' ? 'justify' : 'left'), width, indent: b.tag === 'li' ? 12 : 0 } as const;
      doc.fillColor(tokenValues['color-text']);
      if (!parts.length) {
        doc.font(F.regular).fontSize(size).text(' ', { ...opts });
      } else {
        parts.forEach((r, i) => {
          doc.font(pdfFont(F, r)).fontSize(size).text(r.text, { ...opts, continued: i < parts.length - 1, underline: !!r.underline, strike: !!r.strike });
        });
      }
      doc.moveDown(heading ? 0.6 : 0.45);
    }
    doc.end();
  });
}

const DOCX_ALIGN = { left: AlignmentType.LEFT, center: AlignmentType.CENTER, right: AlignmentType.RIGHT, justify: AlignmentType.JUSTIFIED } as const;
const DOCX_HEADING = { h1: HeadingLevel.HEADING_1, h2: HeadingLevel.HEADING_2, h3: HeadingLevel.HEADING_3, h4: HeadingLevel.HEADING_4 } as const;

export async function htmlToDocx(html: string, title: string): Promise<Buffer> {
  const paragraphs = htmlToBlocks(html).map((b) => {
    if (b.tag === 'hr') return new Paragraph({ thematicBreak: true, children: [] });
    const runs: Run[] = b.prefix ? [{ text: b.prefix }, ...b.runs] : b.runs;
    const heading = b.tag in DOCX_HEADING ? DOCX_HEADING[b.tag as keyof typeof DOCX_HEADING] : undefined;
    // Os estilos de título do Word podem aplicar negrito aos trechos sem um peso explícito.
    const defaultBold = heading ? false : undefined;
    return new Paragraph({
      heading,
      alignment: b.align ? DOCX_ALIGN[b.align] : undefined,
      indent: b.tag === 'li' ? { left: 360 } : undefined,
      spacing: { after: 160 },
      children: runs.map((r) =>
        r.br
          ? new TextRun({ text: '', break: 1 })
          : new TextRun({ text: r.text, bold: r.bold || defaultBold, italics: r.italic || undefined, underline: r.underline ? {} : undefined, strike: r.strike || undefined, size: 22 }),
      ),
    });
  });
  const doc = new DocxDocument({
    creator: 'Orvya',
    title,
    styles: { default: { document: { run: { font: FONT_NAME } } } },
    sections: [{ children: paragraphs.length ? paragraphs : [new Paragraph({ children: [] })] }],
  });
  return Buffer.from(await Packer.toBuffer(doc));
}
